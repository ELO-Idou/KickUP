// Spoken replies through Lemonade Server on this computer: its OpenAI-compatible /v1/audio/speech endpoint, with
// OpenMOSS-TTS cloning a reference WAV (the user's own voice). No key, nothing leaves the computer.
// - One request per reply, streamed (stream: true): the server sends raw 16-bit mono PCM as it generates, so a long
//   answer keeps playing while it renders instead of waiting for the whole WAV. The sentences are joined at end():
//   a request has a fixed ~2.5 s cost before its first audio, so one request per sentence would leave holes between
//   them. OpenMOSS reports its rate in X-MOSS-Sample-Rate (24 kHz mono) and its layout in X-MOSS-Channels.
// - It never falls back to anything else: a failure is reported (onError, with a reason) and the reply stays text.
// Loopback calls need no key. The address: KICK_LEMONADE_URL (loopback only), else 127.0.0.1:13305.

import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export const LEMONADE_DEFAULT_URL = 'http://127.0.0.1:13305';
export const LEMONADE_MODEL = 'OpenMOSS-TTS';
export const LEMONADE_RATE = 24000;
export const FIRST_AUDIO_TIMEOUT = 120_000;

/** Lemonade Server's base URL; anything that isn't a loopback http URL falls back to the default. */
export function lemonadeUrl(env = process.env) {
  const raw = env.KICK_LEMONADE_URL;
  if (!raw) return LEMONADE_DEFAULT_URL;
  try {
    const u = new URL(raw);
    if (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return u.origin;
  } catch { /* not a URL */ }
  return LEMONADE_DEFAULT_URL;
}

// What the user reads when it isn't working, by reason.
export const LEMONADE_MESSAGES = {
  offline: 'Run Lemonade Server first.',
  starting: 'Lemonade Server is still starting up. Give it a moment, then press Check again.',
  model: `The ${LEMONADE_MODEL} model isn't downloaded in Lemonade Server yet.`,
  voice: 'The cloned voice WAV is missing. Put it back, or pick another one.',
  timeout: 'Lemonade Server took too long to answer.',
  closed: 'Lemonade Server closed the connection.',
  error: 'Lemonade Server ran into a problem',
};

/**
 * Is Lemonade Server up, is the TTS model downloaded, and is the reference WAV there?
 * Never throws. { ok, reason, message, engine, voice }
 */
export async function lemonadeStatus({ fetchImpl = fetch, base = lemonadeUrl(), voice = null, model = LEMONADE_MODEL, timeout = 3000 } = {}) {
  let r;
  try { r = await fetchImpl(`${base}/v1/health`, { signal: AbortSignal.timeout(timeout) }); }
  catch { return { ok: false, reason: 'offline', message: LEMONADE_MESSAGES.offline }; }
  if (!r.ok) return { ok: false, reason: 'error', message: `${LEMONADE_MESSAGES.error} (HTTP ${r.status}).` };
  const health = await r.json().catch(() => null);
  if (!health || health.status !== 'ok') return { ok: false, reason: 'starting', message: LEMONADE_MESSAGES.starting };
  let models;
  try { models = await (await fetchImpl(`${base}/v1/models`, { signal: AbortSignal.timeout(timeout) })).json(); }
  catch { models = null; }
  const found = (Array.isArray(models?.data) ? models.data : []).find((m) => m?.id === model);
  if (models && (!found || found.downloaded === false)) return { ok: false, reason: 'model', message: LEMONADE_MESSAGES.model, engine: model };
  if (voice && !existsSync(voice)) return { ok: false, reason: 'voice', message: LEMONADE_MESSAGES.voice, engine: model };
  return { ok: true, reason: null, message: null, engine: model, model, voice: voice ? path.basename(voice) : null };
}

// Voice cues ([warm], [laughing]) are for Fish Audio; a TTS engine would read them out.
export const plain = (text) => String(text ?? '').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();

// The language a reply is in, for the TTS tag. Scripts are unambiguous; Latin-script languages are counted by their
// common short words, with the profile's own language as the fallback when a sentence is too short to tell.
const SCRIPT_LANGUAGES = [
  [/[\u0600-\u06FF\u0750-\u077F]/, 'ar'],
  [/[\u0590-\u05FF]/, 'he'],
  [/[\u0400-\u04FF]/, 'ru'],
  [/[\u0370-\u03FF]/, 'el'],
  [/[\u0900-\u097F]/, 'hi'],
  [/[\u0980-\u09FF]/, 'bn'],
  [/[\u0E00-\u0E7F]/, 'th'],
  [/[\u3040-\u30FF]/, 'ja'],
  [/[\uAC00-\uD7AF]/, 'ko'],
  [/[\u4E00-\u9FFF]/, 'zh'],
];
const LATIN_WORDS = {
  de: new Set('der die das und ich nicht ein eine ist du wir ihr mit auf für von zu den dem des sich auch aber wenn dann noch nur sehr habe hat haben wird werden kann können muss müssen ja nein danke bitte hallo guten'.split(' ')),
  en: new Set('the and i you not a is we they with for of to in on it this that have has are was were be been can will would should yes no thanks please hello good'.split(' ')),
  fr: new Set('le la les et je tu il elle nous vous ils elles est pas une un des du avec pour dans sur ce cette qui que bonjour merci oui non'.split(' ')),
};
export function detectLanguage(text) {
  const t = String(text ?? '');
  for (const [re, lang] of SCRIPT_LANGUAGES) if (re.test(t)) return lang;
  if (/[äöüß]/i.test(t)) return 'de';
  if (/[éèêëàâçîïôûù]/i.test(t)) return 'fr';
  const words = t.toLowerCase().match(/\p{L}+/gu) ?? [];
  const score = { de: 0, en: 0, fr: 0 };
  for (const w of words) for (const k of Object.keys(score)) if (LATIN_WORDS[k].has(w)) score[k]++;
  const best = Math.max(...Object.values(score));
  if (!best) return null;
  if (Object.values(score).filter((n) => n === best).length > 1) return null; // a tie is no signal
  return Object.keys(score).find((k) => score[k] === best) ?? null;
}

const fail = (reason, detail, heard) => {
  const msg = LEMONADE_MESSAGES[reason] ?? LEMONADE_MESSAGES.error;
  const withDetail = detail && (reason === 'error' || reason === 'voice');
  const e = new Error(withDetail ? `${msg}: ${String(detail).slice(0, 200)}` : /[.!?]$/.test(msg) ? msg : `${msg}.`);
  e.reason = reason; e.heard = heard;
  return e;
};

// The reference WAV, base64, kept until the file changes: a sentence's body would otherwise encode 400 KB again.
let cached = { file: '', at: 0, size: 0, b64: '' };
function reference(file) {
  const st = statSync(file);
  if (cached.file !== file || cached.at !== st.mtimeMs || cached.size !== st.size) {
    const bytes = readFileSync(file);
    if (bytes.length < 44 || bytes.toString('ascii', 0, 4) !== 'RIFF') throw new Error('not a WAV file');
    cached = { file, at: st.mtimeMs, size: st.size, b64: bytes.toString('base64') };
  }
  return cached.b64;
}

/**
 * One reply's voice, the same shape as StudioVoice: say() as many times as needed, then end(); abort() stops at once.
 * onAudio(Uint8Array, rate) gets whole 16-bit samples; onEnd() after the last audio; onError(err) instead, with
 * err.reason ('offline' | 'starting' | 'model' | 'voice' | 'timeout' | 'closed' | 'error') and err.heard.
 */
export class LemonadeVoice {
  constructor({ voice = null, base = lemonadeUrl(), model = LEMONADE_MODEL, language = null, onAudio, onEnd, onError, fetchImpl = fetch, firstAudioTimeout = FIRST_AUDIO_TIMEOUT }) {
    Object.assign(this, { voice, base, model, language, onAudio, onEnd, onError, fetchImpl, firstAudioTimeout });
    this.queue = [];
    this.done = false;
    this.ending = false;
    this.busy = false;
    this.heard = false;
    this.rate = LEMONADE_RATE;
    this.ctrl = null;
    this.timer = null;
  }

  open() { return this; }

  say(text) {
    if (this.done || this.ending) return;
    const t = plain(text);
    if (t) this.queue.push(t); // held until end(): one request for the whole reply
  }

  end() {
    if (this.done || this.ending) return;
    this.ending = true;
    this.pump();
  }

  abort() {
    if (this.done) return;
    this.done = true;
    this.clearTimer();
    try { this.ctrl?.abort(); } catch { /* already gone */ }
  }

  pump() {
    if (this.busy || this.done || !this.ending) return;
    const text = this.queue.join(' ').trim();
    this.queue = [];
    if (!text) { this.finish(); return; }
    this.busy = true;
    this.speak(text).finally(() => {
      this.busy = false;
      if (this.done) return;
      if (this.ending) this.finish();
    });
  }

  async speak(text) {
    if (!this.voice) { this.fail('voice', 'no reference WAV'); return; }
    let b64;
    try { b64 = reference(this.voice); }
    catch (e) { this.fail('voice', e.message); return; }
    const language = detectLanguage(text) ?? this.language;
    const body = JSON.stringify({ model: this.model, input: text, reference_wav_b64: b64, stream: true, response_format: 'pcm', ...(language ? { language } : {}) });
    const ctrl = this.ctrl = new AbortController();
    this.arm();
    let r;
    try {
      r = await this.fetchImpl(`${this.base}/v1/audio/speech`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: ctrl.signal });
    } catch (e) {
      if (!this.done) this.fail('offline', e.message);
      return;
    }
    if (!r.ok) {
      let detail = '';
      try { detail = (await r.text()).slice(0, 200); } catch { /* no body */ }
      this.fail('error', `HTTP ${r.status}${detail ? `: ${detail}` : ''}`);
      return;
    }
    const rate = Number(r.headers.get('x-moss-sample-rate')) || LEMONADE_RATE;
    const channels = Number(r.headers.get('x-moss-channels')) || 1;
    this.rate = rate;
    const reader = r.body?.getReader ? r.body.getReader() : null;
    if (!reader) { this.fail('error', 'the response has no audio stream'); return; }
    let odd = null, heard = false;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done || this.done) break;
        let b = value instanceof Uint8Array ? value : new Uint8Array(value);
        if (channels === 2) b = downmix(b);
        if (odd != null) { const c = new Uint8Array(b.length + 1); c[0] = odd; c.set(b, 1); b = c; odd = null; }
        if (b.length % 2) { odd = b[b.length - 1]; b = b.subarray(0, b.length - 1); }
        if (!b.length) continue;
        if (!heard) { heard = true; this.heard = true; this.clearTimer(); }
        this.onAudio?.(b, rate);
      }
    } catch (e) {
      if (!this.done) this.fail('closed', e.message);
      return;
    }
    if (!heard) this.fail('error', 'no audio came back');
  }

  arm() {
    this.clearTimer();
    this.timer = setTimeout(() => this.fail('timeout'), this.firstAudioTimeout);
    this.timer.unref?.();
  }

  clearTimer() { if (this.timer) { clearTimeout(this.timer); this.timer = null; } }

  finish() {
    if (this.done) return;
    this.done = true;
    this.clearTimer();
    this.onEnd?.();
  }

  fail(reason, detail) {
    if (this.done) return;
    const heard = this.heard;
    this.abort();
    this.onError?.(fail(reason, detail, heard));
  }
}

// 24 kHz stereo (MOSS-TTS-Local) down to mono; OpenMOSS-TTS is already mono.
function downmix(bytes) {
  const n = bytes.length & ~3, dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Each output sample is two bytes at o; o < i always, so writing in place never reaches a sample not read yet.
  for (let i = 0, o = 0; i < n; i += 4, o += 2) {
    dv.setInt16(o, Math.round((dv.getInt16(i, true) + dv.getInt16(i + 2, true)) / 2), true);
  }
  return new Uint8Array(dv.buffer, dv.byteOffset, n / 2);
}
