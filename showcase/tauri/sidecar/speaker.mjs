// Speaks replies with Fish Audio, Gemini, VoiceStudio or Lemonade (the user's pick) and hands the audio to the overlay
// ({ kind: 'speech' } messages).
// - VoiceStudio is the VoiceStudio app on this computer (voicestudio.mjs): no key, its selected engine, the user's saved
//   VoiceStudio voice. Lemonade is Lemonade Server (lemonade.mjs): no key, OpenMOSS-TTS cloning a reference WAV.
//   A reply that fails there is reported and stays text; it never falls back to a paid service.
//   Beats aren't made in either (each one would hold up the GPU for seconds), so their replies have none.
// - Fish Audio: the model is the one the user picked (Drama 3 or S2.1 Pro) while the account has credit, the free tier
//   otherwise (checked when the key is set, at start and after a failure). If a reply's voice fails before any
//   audio, it's retried on the next model down from the pick, never a pricier one (Drama 3 → S2.1 Pro → free;
//   S2.1 Pro → free) with everything said so far, and one that works is kept from then on; if it fails after
//   audio, the rest stays text only.
// - Each reply has its own id, so audio from one that was stopped can never play over the next.
// - Beats: when something slow starts (a web search, a page, the screen) and the model hasn't said anything,
//   a short line ("One sec.", "On it." and 32 more, picked at random) plays so it's never silent. They're made once
//   in the voice and kept, so they play instantly.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_VOICE, FISH_MODELS, FREE_MODEL, FishVoice, RATE, fishAccount } from './fish.mjs';
import { StudioVoice, studioStatus } from './voicestudio.mjs';
import { LemonadeVoice, lemonadeStatus } from './lemonade.mjs';
import { cueFeel } from './speech.mjs';
import { GEMINI_DEFAULT_VOICE, GEMINI_MODEL, GEMINI_MODELS, GEMINI_PITCH, GEMINI_RATE, GeminiVoice, geminiAccount } from './gemini.mjs';

// The services that can speak. models: priciest first, the pick and the ones after it are tried in turn; pick:
// the one used until the user picks (else the first); freeModel: the one for an account with no credit; rate:
// the PCM's sample rate; warmDelay: how long a key, voice or model must stay put before its beats are made
// (Gemini has 30 voices to try out, and making 34 beats for each one passed over would waste the allowance).
export const PROVIDERS = {
  fish: { id: 'fish', name: 'Fish Audio', Voice: FishVoice, account: fishAccount, models: FISH_MODELS, freeModel: FREE_MODEL, rate: RATE, defaultVoice: DEFAULT_VOICE },
  gemini: { id: 'gemini', name: 'Gemini', Voice: GeminiVoice, account: geminiAccount, models: GEMINI_MODELS, pick: GEMINI_MODEL, freeModel: null, rate: GEMINI_RATE, play: Math.round(GEMINI_RATE * GEMINI_PITCH), defaultVoice: GEMINI_DEFAULT_VOICE, warmDelay: 15_000 },
};

// Silence trimmed from both ends (a little kept), so a beat starts the moment it plays.
export function trimSilence(pcm, rate) {
  const s = new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.byteLength & ~1))), loud = 500, pad = Math.round(rate * 0.04);
  let a = 0, b = s.length - 1;
  while (a < s.length && Math.abs(s[a]) < loud) a++;
  if (a === s.length) return Buffer.from(s.buffer); // nothing loud in it: left as it is
  while (b > a && Math.abs(s[b]) < loud) b--;
  return Buffer.from(s.slice(Math.max(0, a - pad), Math.min(s.length, b + 1 + pad)).buffer);
}

// One or two words each, so a beat never sounds canned; any of them must fit before a search, a page, the screen or a drawing.
export const BEATS = [
  'One sec.', 'On it.', 'Hang on.', 'Hold on.', 'Got it.', 'Okay.', 'Sure.', 'Right.', 'Alright.', 'Gotcha.',
  'Checking.', "Let's see.", 'Sure thing.', 'Coming up.', 'Sec.', 'One moment.', 'Bear with.', 'Hmm, okay.', 'Got you.', 'Right, sec.',
  'Sure, sec.', 'Okay, sec.', 'Roger.', 'Yep.', 'Yep, sec.', 'Two secs.', 'Hold tight.', 'Mm-hmm.', 'Will do.', 'Righto.',
  'Moment.', 'Okay, checking.', 'Sure, checking.', 'Okie-dokie.',
];
const RECENT = 8; // a beat isn't picked again until this many others have played
const PREWARM_MS = 20_000; // a socket opened ahead of a reply that nothing takes is closed after this
// VoiceStudio: how much of a reply is spoken, in characters (its text is always all shown). 0: no cap.
export const STUDIO_CAPS = { short: 160, medium: 320, full: 0 };
// VoiceStudio reaps its engine after ~5 minutes idle, so after a real reply a throwaway word goes out every 4 minutes,
// until 30 minutes pass with no real reply. Prewarm (talking or typing) pings only when the last request is older than 60 s.
const KEEP_WARM_MS = 4 * 60_000, KEEP_WARM_IDLE_MS = 30 * 60_000, STUDIO_QUIET_MS = 60_000;
const STUDIO_PING = 'Hm.';

// The beats shipped with the app (beats/make.mjs), next to this file or the bundle: (voice, model) → Map of phrase →
// { rate, pcm } (base64), or null for a voice or model not recorded. The free tier uses the S2.1 Pro takes.
export function bundledBeats(dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'beats')) {
  let index = null;
  try { index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')); } catch { return () => null; }
  const sets = new Map();
  return (voice, model) => {
    const k = `${voice}:${model === FREE_MODEL ? 's2.1-pro' : model}`, set = index.sets?.[k];
    if (!set) return null;
    if (!sets.has(k)) {
      let all = null;
      try { all = fs.readFileSync(path.join(dir, set.file)); } catch {}
      sets.set(k, all && new Map(Object.entries(set.beats).map(([phrase, [at, n]]) => [phrase, { rate: index.rate, pcm: all.subarray(at, at + n).toString('base64') }])));
    }
    return sets.get(k);
  };
}

// A voice-over's text as the lines a voice is fed: one sentence each (a local voice makes one request per line).
export function voiceLines(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?…])\s+(?=\S)/).map((s) => s.trim()).filter(Boolean);
}
/** 16-bit mono PCM → a WAV file's bytes. */
export function wavFile(pcm, rate) {
  const h = Buffer.alloc(44), n = pcm.length & ~1;
  h.write('RIFF', 0); h.writeUInt32LE(36 + n, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(n, 40);
  return Buffer.concat([h, pcm.subarray(0, n)]);
}

/** The spoken stretches of 16-bit mono PCM: [{start, end}] in seconds, split wherever it stays quiet (below about -38 dB)
 *  for minGap seconds or more. Clicks shorter than 40 ms don't count as speech. */
export function speechSpans(pcm, rate, { minGap = 0.12, floor = 0.0126, win = 0.01 } = {}) {
  const n = Math.floor(pcm.length / 2), step = Math.max(1, Math.round(rate * win)), dt = step / rate, spans = [];
  let cur = null, quiet = 0;
  for (let i = 0; i < n; i += step) {
    let peak = 0;
    for (let j = i, e = Math.min(n, i + step); j < e; j++) { const v = Math.abs(pcm.readInt16LE(j * 2)); if (v > peak) peak = v; }
    const t = i / rate;
    if (peak / 32768 > floor) { if (cur) cur.end = t + dt; else cur = { start: t, end: t + dt }; quiet = 0; }
    else if (cur && (quiet += dt) >= minGap - 1e-9) { spans.push(cur); cur = null; quiet = 0; }
  }
  if (cur) spans.push(cur);
  const r = (x) => Math.round(x * 1000) / 1000;
  return spans.filter((s) => s.end - s.start >= 0.04).map((s) => ({ start: r(s.start), end: r(Math.min(s.end, n / rate)) }));
}

/** Word times for a voice-over: the text's words spread over the measured spoken stretches. Each pause is matched to the
 *  word gap whose share of the letters best fits its share of the speaking time, preferring gaps after punctuation; inside a
 *  stretch, words share its time by length. → { phrases: [{text, start, end}], words: [{w, start, end}] } */
export function timeWords(text, spans) {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean), r = (x) => Math.round(x * 1000) / 1000;
  if (!words.length || !spans.length) return { phrases: [], words: [] };
  let sp = spans.map((s) => ({ ...s }));
  // More pauses than word gaps: close the shortest pauses first.
  while (sp.length > words.length) {
    let k = 0;
    for (let i = 1; i < sp.length - 1; i++) if (sp[i + 1].start - sp[i].end < sp[k + 1].start - sp[k].end) k = i;
    sp.splice(k, 2, { start: sp[k].start, end: sp[k + 1].end });
  }
  // Speaking time per word: its letters plus a beat; little words (the, and, of) are said quicker than their letters suggest.
  const LIGHT = /^(a|an|the|and|or|of|to|in|on|at|is|it|i|as|by|for|but|so)$/i;
  const weight = words.map((w) => { const c = w.replace(/[^\p{L}\p{N}]/gu, ''); return LIGHT.test(c) ? 0.6 * (c.length + 1) : c.length + 1; }), total = weight.reduce((a, b) => a + b, 0);
  const g = []; let acc = 0;
  for (let j = 0; j < words.length - 1; j++) { acc += weight[j]; g.push(acc / total); } // after word j
  const punct = words.map((w) => /[,.;:!?…—–)"”]$/.test(w) || /^[—–-]+$/.test(w));
  const talk = sp.reduce((a, s) => a + (s.end - s.start), 0), f = []; let said = 0;
  for (let k = 0; k < sp.length - 1; k++) { said += sp[k].end - sp[k].start; f.push(said / talk); }
  // Match pause k to word gap cut[k], strictly increasing, least total misfit (a small dynamic program).
  const K = f.length, J = g.length, cost = (k, j) => Math.abs(g[j] - f[k]) + (punct[j] ? 0 : 0.15);
  const best = Array.from({ length: K }, () => new Array(J).fill(Infinity)), from = Array.from({ length: K }, () => new Array(J).fill(-1));
  for (let k = 0; k < K; k++) {
    let run = Infinity, at = -1;
    for (let j = k; j < J; j++) {
      if (k > 0 && j - 1 >= 0 && best[k - 1][j - 1] < run) { run = best[k - 1][j - 1]; at = j - 1; }
      best[k][j] = cost(k, j) + (k ? run : 0); from[k][j] = at;
    }
  }
  const cut = new Array(K);
  if (K) { let j = best[K - 1].indexOf(Math.min(...best[K - 1])); for (let k = K - 1; k >= 0; k--) { cut[k] = j; j = from[k][j]; } }
  const phrases = [], out = [];
  let w0 = 0;
  sp.forEach((s, k) => {
    const w1 = k < K ? cut[k] + 1 : words.length, part = words.slice(w0, w1), wt = weight.slice(w0, w1), sum = wt.reduce((a, b) => a + b, 0);
    let t = s.start;
    part.forEach((w, i) => { const d = (s.end - s.start) * wt[i] / sum; out.push({ w, start: r(t), end: r(t + d) }); t += d; });
    phrases.push({ text: part.join(' '), start: r(s.start), end: r(s.end) });
    w0 = w1;
  });
  return { phrases, words: out };
}

/** Exact word times for a voice-over: the words the speech model heard in the recording (`heard`: [{w, start, end}], from
 *  `kick-voice --transcribe <wav> --words`), lined up with the script's own words, so captions keep the script's spelling.
 *  A script word the model heard differently takes that word's time; one it missed shares the gap between its neighbours.
 *  Phrases end at punctuation. → { phrases, words, matched } (matched: the share of script words heard as written), or
 *  null when nothing was heard. */
export function alignWords(text, heard) {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean), r = (x) => Math.round(x * 1000) / 1000;
  const norm = (w) => String(w).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const h = (heard ?? []).filter((x) => norm(x.w) && Number.isFinite(+x.start) && Number.isFinite(+x.end));
  if (!words.length || !h.length) return null;
  const a = words.map(norm), b = h.map((x) => norm(x.w)), n = a.length, m = b.length;
  // Edit-distance alignment: same word 0, a near spelling (one starts the other: "loop"/"loops") 0.4, another word 1, skip 1.
  const sub = (x, y) => (x === y ? 0 : x && y && (x.startsWith(y) || y.startsWith(x)) ? 0.4 : 1);
  const D = Array.from({ length: n + 1 }, (_, i) => Float64Array.from({ length: m + 1 }, (_, j) => i + j));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) D[i][j] = Math.min(D[i - 1][j - 1] + sub(a[i - 1], b[j - 1]), D[i - 1][j] + 1, D[i][j - 1] + 1);
  const at = new Array(n).fill(-1);
  let matched = 0;
  for (let i = n, j = m; i > 0 && j >= 0;) {
    if (j > 0 && D[i][j] === D[i - 1][j - 1] + sub(a[i - 1], b[j - 1])) { at[i - 1] = j - 1; if (a[i - 1] === b[j - 1]) matched++; i--; j--; }
    else if (D[i][j] === D[i - 1][j] + 1) i--;
    else j--;
  }
  const out = words.map((w, i) => (at[i] >= 0 ? { w, start: +h[at[i]].start, end: +h[at[i]].end } : { w, start: NaN, end: NaN }));
  // Words the model missed: spread over the time between the heard words around them.
  for (let i = 0; i < n;) {
    if (Number.isFinite(out[i].start)) { i++; continue; }
    let k = i; while (k < n && !Number.isFinite(out[k].start)) k++;
    const t0 = i ? out[i - 1].end : 0, t1 = k < n ? out[k].start : Math.max(t0, +h[h.length - 1].end), d = (t1 - t0) / (k - i);
    for (let q = i; q < k; q++) Object.assign(out[q], { start: t0 + d * (q - i), end: t0 + d * (q - i + 1) });
    i = k;
  }
  out.forEach((o) => { o.start = r(o.start); o.end = r(Math.max(o.start, o.end)); });
  const phrases = [];
  let p0 = 0;
  out.forEach((o, i) => {
    if (i === n - 1 || /[,.;:!?…—–)"”]$/.test(o.w) || /^[—–-]+$/.test(o.w)) {
      phrases.push({ text: words.slice(p0, i + 1).join(' '), start: out[p0].start, end: o.end });
      p0 = i + 1;
    }
  });
  return { phrases, words: out, matched: r(matched / n) };
}

// What the overlay says when a reply's voice fails (onProblem's argument): the service's own reason when there is one.
export const voiceWhy = (message) => String(message ?? '').replace(/^(Gemini|Fish Audio):\s*/, '').replace(/[.\s]+$/, '');
export function voiceProblemText(what, name) {
  if (what === 'key') return `My ${name} key isn't working, so replies are text for now.`;
  const why = typeof what === 'string' ? voiceWhy(what) : '';
  return why ? `My voice isn't working right now: ${why}. Replies are text for now.` : "My voice isn't working right now, so replies are text for now.";
}

// beatStore: { read(name), write(name, data) }, where beats made here are kept between runs (none: made again each run).
export function createSpeaker({ emit, onProblem = () => {}, log = () => {}, FishVoiceImpl = FishVoice, account = fishAccount, providers = {}, beatPhrases = BEATS, bundled = bundledBeats(), beatStore = null, LocalVoiceImpl = StudioVoice, localStatus = studioStatus, LemonadeVoiceImpl = LemonadeVoice, lemonadeStatusImpl = lemonadeStatus, prewarmMs = PREWARM_MS,
  keepWarmMs = KEEP_WARM_MS, keepWarmIdleMs = KEEP_WARM_IDLE_MS, studioQuietMs = STUDIO_QUIET_MS, now = () => Date.now(), setTimer = (f, ms) => setTimeout(f, ms), clearTimer = (h) => clearTimeout(h) }) {
  const all = { ...PROVIDERS, fish: { ...PROVIDERS.fish, Voice: FishVoiceImpl, account }, ...providers };
  // The local services (no key): each has its own voice class and status check; VoiceStudio also keeps warm.
  const LOCAL = {
    voicestudio: { id: 'voicestudio', Voice: LocalVoiceImpl, status: localStatus },
    lemonade: { id: 'lemonade', Voice: LemonadeVoiceImpl, status: lemonadeStatusImpl },
  };
  let P = all.fish; // the service in use
  let key = null, voice = P.defaultVoice, pref = P.pick ?? P.models[0], model = pref, seq = 0, current = null, checking = null;
  // The pick and the cheaper ones after it (models run from priciest to free).
  const chain = () => P.models.slice(Math.max(0, P.models.indexOf(pref)));
  let beats = new Map(), recent = [], warming = null; // phrase → [base64 PCM], for the current key, voice and model
  let prewarmed = null; // Fish's socket opened ahead of a reply (prewarm), for the key, voice and model it was opened with
  // A random beat, not one of the last few: one that's already made if there is one, so it plays instantly.
  const shipped = () => bundled(voice, model);
  const ready = (p) => beats.has(p) || !!shipped()?.has(p);
  const pickBeat = () => {
    const fresh = beatPhrases.filter((p) => !recent.includes(p));
    const pool = [fresh.filter(ready), beatPhrases.filter(ready), fresh, beatPhrases].find((x) => x.length);
    const phrase = pool?.[Math.floor(Math.random() * pool.length)] ?? BEATS[0];
    recent = [...recent, phrase].slice(-Math.min(RECENT, Math.max(0, beatPhrases.length - 1)));
    return phrase;
  };

  // Make the beats once, one at a time (well under the services' concurrency limits), and keep them for next time.
  // Failures just leave a gap: that beat is then spoken live instead. Three in a row and it stops for now (no
  // credit, or too many requests): the next account check starts it again.
  function warm() {
    if (warming) return warming;
    const k = key, vo = voice, mo = model, p = P;
    const same = () => key === k && voice === vo && model === mo && P === p;
    const name = `${p.id}.${vo}.${mo}`.replace(/[^\w.-]/g, '_');
    const mine = warming = (async () => {
      if (p.warmDelay) await new Promise((r) => { setTimeout(r, p.warmDelay).unref?.(); });
      if (!same()) return;
      const kept = await Promise.resolve().then(() => beatStore?.read(name)).catch(() => null);
      if (!same()) return;
      for (const [phrase, pcm] of Object.entries(kept?.beats ?? {})) if (beatPhrases.includes(phrase) && typeof pcm === 'string' && !beats.has(phrase)) beats.set(phrase, [pcm]);
      let made = 0, failed = 0;
      for (const phrase of beatPhrases) {
        if (!same() || failed >= 3) break;
        if (beats.has(phrase) || bundled(vo, mo)?.has(phrase)) continue; // kept, or shipped with the app
        const chunks = await new Promise((done) => {
          const got = [];
          const v = new p.Voice({ key: k, voice: vo, model: mo, onAudio: (pcm) => got.push(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)), onEnd: () => done(got), onError: () => done(null) }).open();
          v.say(phrase); v.end();
        });
        if (!chunks?.length) { failed++; continue; }
        failed = 0;
        if (same()) { beats.set(phrase, [trimSilence(Buffer.concat(chunks), p.rate).toString('base64')]); made++; }
      }
      if (made && same()) await Promise.resolve().then(() => beatStore?.write(name, { rate: p.rate, beats: Object.fromEntries([...beats].map(([phrase, c]) => [phrase, c.join('')])) })).catch(() => {});
    })().finally(() => {
      if (warming !== mine) return; // the service was changed: its own key starts this again
      warming = null;
      if (key && !same()) warm(); // the key, voice or model changed meanwhile: make the new one's
    });
    return mine;
  }

  // Returns the account check: { ok, credit } or { ok: false, reason: 'key' | 'network' }.
  async function check() {
    if (!key) return { ok: false, reason: 'key' };
    if (checking) return checking;
    const p = P;
    const mine = checking = p.account(key).then((a) => {
      if (P !== p) return a; // the service was changed while this was out: its answer is about the old one
      // No credit: the free tier. Credit again: back to the best model, else keep the paid one that worked.
      if (a.ok) model = a.credit != null && a.credit <= 0.01 && p.freeModel ? p.freeModel : model === p.freeModel ? pref : model;
      log(`${p.id}_account`, { ok: a.ok, reason: a.reason, model });
      if (a.ok) warm();
      return a;
    }).finally(() => { if (checking === mine) checking = null; });
    return mine;
  }

  function stopAll() {
    if (current) { current.abort(); current = null; }
    emit({ kind: 'speech', stop: true });
  }

  // A local service: on while picked (it needs no key); local is its last check ({ ok, reason, message, engine, voices, … }).
  let localOn = false, localSvc = null, localVoice = null, lemonadeVoice = null, lemonadeLanguage = 'de', local = null, studioMode = 'short';
  let lastReq = -Infinity, lastReply = -Infinity; // VoiceStudio: when its last request went out, and its last real reply
  let warmTimer = null, pinging = null; // the keep-warm schedule (null: off); the throwaway request in flight
  // Is the local service up and usable? Never throws; the answer is kept for the panel.
  async function checkLocal() {
    if (!localSvc) return local ?? { ok: false, reason: 'offline', message: 'No local voice is selected.' };
    const svc = localSvc;
    const s = await (svc.id === 'lemonade' ? svc.status({ voice: lemonadeVoice }) : svc.status()).catch((e) => ({ ok: false, reason: 'offline', message: e.message }));
    local = s;
    log(`${svc.id}_status`, { ok: s.ok, reason: s.reason, engine: s.engine });
    return s;
  }
  // One throwaway request: a short word whose audio is thrown away and nothing is emitted. Best effort: it never
  // throws or logs, and it's skipped while a reply runs or another throwaway is still out.
  function ping() {
    if (localSvc?.id !== 'voicestudio' || pinging || current) return false;
    lastReq = now();
    let v = null;
    const done = () => { if (pinging === v) pinging = null; };
    try {
      v = new LocalVoiceImpl({ voice: localVoice, onAudio() {}, onEnd: done, onError: done });
      pinging = v;
      v.open?.(); v.say(STUDIO_PING); v.end();
    } catch { done(); }
    return true;
  }
  // Keep-warm: a real reply starts the schedule (never before the first one); each tick pings while there's no reply in
  // flight, and the schedule ends once 30 minutes have passed since the last real reply.
  function keepWarm() {
    if (!localOn || localSvc?.id !== 'voicestudio') return;
    lastReply = now();
    if (warmTimer === null) armWarm();
  }
  function armWarm() {
    warmTimer = setTimer(warmTick, keepWarmMs);
    warmTimer?.unref?.();
  }
  function warmTick() {
    warmTimer = null;
    if (!localOn || localSvc?.id !== 'voicestudio' || now() - lastReply >= keepWarmIdleMs) return;
    if (!current) ping();
    armWarm();
  }
  // Ends the keep-warm schedule (the provider changed, or voice replies were turned off).
  function stopWarm() {
    if (warmTimer !== null) clearTimer(warmTimer);
    warmTimer = null;
  }
  // A reply in a local service: its voice opens now, one request per sentence, played as each streams in.
  function startLocal() {
    const svc = localSvc ?? LOCAL.voicestudio, voiceNow = svc.id === 'lemonade' ? lemonadeVoice : localVoice;
    stopAll();
    lastReq = now(); keepWarm();
    const id = `s${++seq}`, said = [], t0 = Date.now();
    let heard = false, done = false, v = null;
    const finish = (whole = false) => {
      if (done) return;
      done = true;
      const chars = whole && heard ? said.join(' ').replace(/\[[^\]]*\]\s*/g, '').length : 0;
      emit({ kind: 'speech', id, end: true, ...(chars ? { chars } : {}) });
      if (current === me) current = null;
    };
    const me = {
      id,
      say(s) { if (done) return; said.push(s); v.say(s); },
      beat() { return false; },
      end() { if (!done) v.end(); },
      abort() { if (done) return; done = true; v?.abort(); if (current === me) current = null; },
    };
    v = new svc.Voice({
      voice: voiceNow,
      language: svc.id === 'lemonade' ? lemonadeLanguage : undefined,
      onAudio: (pcm, rate) => {
        if (done) return;
        if (!heard) { heard = true; log('speech_first_audio', { id, provider: svc.id, ms: Date.now() - t0 }); if (local && !local.ok) checkLocal(); } // working again: refresh the panel's status
        emit({ kind: 'speech', id, rate, pcm: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64') });
      },
      onEnd: () => finish(true),
      onError: (err) => {
        if (done) return;
        log('speech_error', { id, provider: svc.id, heard: !!err.heard, reason: err.reason, message: err.message });
        if (err.reason) local = { ...(local ?? {}), ok: false, reason: err.reason, message: err.message };
        if (!heard) onProblem({ provider: svc.id, reason: err.reason ?? 'error', message: err.message });
        finish();
      },
    });
    log('speech_start', { id, provider: svc.id, voice: voiceNow });
    v.open?.(); // opening costs a moment: do it while the model thinks
    current = me;
    return me;
  }

  // Fish only: open the socket now, while the user is still talking, so the reply's first sentence doesn't wait for
  // the connection (0.4-1.4 s). The socket has placeholder callbacks until start() takes it; one nothing takes is
  // closed after prewarmMs.
  function prewarm() {
    // VoiceStudio: its engine is woken with a throwaway word when the last request is old enough (and no reply runs).
    if (localOn) { if (localSvc?.id === 'voicestudio' && !current && now() - lastReq > studioQuietMs) ping(); return; }
    if (!key || P.id !== 'fish') return;
    const w = prewarmed;
    if (w && w.key === key && w.voice === voice && w.model === model && w.p === P && w.v.state !== 'done') return;
    dropPrewarm();
    try {
      const v = new P.Voice({ key, voice, model, onAudio() {}, onEnd() {}, onError() {} }).open();
      const timer = setTimeout(dropPrewarm, prewarmMs);
      timer.unref?.();
      prewarmed = { key, voice, model, p: P, v, timer };
    } catch (e) { log('speech_prewarm_error', { message: e.message }); }
  }
  function dropPrewarm() {
    const w = prewarmed;
    if (!w) return;
    prewarmed = null;
    clearTimeout(w.timer);
    w.v.abort?.();
  }
  // The warm socket for a reply on model m, if it still matches the key, voice and model; otherwise it's closed.
  function takePrewarm(m) {
    const w = prewarmed;
    if (!w) return null;
    prewarmed = null;
    clearTimeout(w.timer);
    if (w.key !== key || w.voice !== voice || w.model !== m || w.p !== P || w.v.state === 'done') { w.v.abort?.(); return null; }
    return w.v;
  }

  /** A new reply's voice, its socket opening now. say(sentence) as they come, then end(). */
  function start() {
    if (localOn) return startLocal();
    if (!key) return null;
    stopAll();
    const id = `s${++seq}`, said = [];
    let ended = false, tries = 0, v = null, heard = false, done = false, beat = false, t0 = Date.now();
    // The face follows the voice: a sentence whose feeling differs from the last one's (speech.mjs cueFeel) is marked
    // with where it starts, in characters spoken so far (cues left out); the overlay times it by the audio played.
    let spoken = 0, feel = null;
    const mark = (s) => {
      const f = cueFeel(s);
      if (f !== feel) { feel = f; emit({ kind: 'speech', id, feel: f, at: spoken }); }
      spoken += s.replace(/\[[^\]]*\]\s*/g, '').length + 1;
    };
    const me = {
      id,
      say(s) { if (done) return; mark(s); said.push(s); v.say(s); },
      /** Something slow is starting: a short beat, unless it's already said something. */
      beat() {
        if (done || beat || said.length || heard) return false;
        beat = true;
        const phrase = pickBeat(), shippedBeat = shipped()?.get(phrase), chunks = beats.get(phrase);
        if (!shippedBeat && !chunks) { me.say(phrase); return true; }
        log('speech_beat', { id, ms: Date.now() - t0 });
        spoken += phrase.length + 1; // played ahead of the reply, so the feelings after it start later
        if (shippedBeat) emit({ kind: 'speech', id, rate: shippedBeat.rate, pcm: shippedBeat.pcm });
        else for (const pcm of chunks) emit({ kind: 'speech', id, rate: P.play ?? P.rate, pcm });
        return true;
      },
      end() { if (done || ended) return; ended = true; v.end(); },
      abort() { if (done) return; done = true; v?.abort(); if (current === me) current = null; },
    };
    // A reply that played to its end also says how much it said (without the voice cues), so the overlay can learn
    // how fast the voice talks and pace drawings to it.
    const finish = (whole = false) => {
      if (done) return;
      done = true;
      const chars = whole && heard ? said.join(' ').replace(/\[[^\]]*\]\s*/g, '').length : 0;
      emit({ kind: 'speech', id, end: true, ...(chars ? { chars } : {}) });
      if (current === me) current = null;
    };
    const connect = (m) => {
      tries++;
      const cbs = {
        onAudio: (pcm) => {
          if (done) return;
          if (!heard) { heard = true; if (m !== model) model = m; log('speech_first_audio', { id, model: m, ms: Date.now() - t0 }); }
          emit({ kind: 'speech', id, rate: P.play ?? P.rate, pcm: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64') });
        },
        onEnd: () => finish(true),
        onError: async (err) => {
          if (done) return;
          log('speech_error', { id, model: m, heard: err.heard, message: err.message });
          if (!err.heard && !heard) {
            // Is it the key? Asked whether or not there's another model to try (Gemini has just the one).
            const a = await check();
            if (done) return;
            if (!a.ok && a.reason === 'key') { onProblem('key'); return finish(); }
            if (tries < chain().length) {
              // Retry: the free tier when there's no credit, else the next model down (the free one again once at the bottom).
              const c = chain();
              const next = a.ok && P.freeModel && model === P.freeModel ? P.freeModel : c[Math.min(c.indexOf(m) + 1, c.length - 1)];
              connect(next);
              for (const s of said) v.say(s);
              if (ended) v.end();
              return;
            }
            onProblem(err.message);
          }
          finish();
        },
      };
      // The first try takes the socket opened ahead of the reply, if it's still the one this reply needs.
      const warm = tries === 1 ? takePrewarm(m) : null;
      if (warm?.rebind(cbs)) v = warm;
      else { warm?.abort?.(); v = new P.Voice({ key, voice, model: m, ...cbs }).open(); }
    };
    log('speech_start', { id, model });
    connect(model);
    current = me;
    return me;
  }

  return {
    /** A voice-over for a video (an agent's voiceover tool): all of `text` in the voice now set, as { rate, pcm }
     *  (16-bit mono PCM, at the rate it should play), nothing sent to the overlay and the reply being said left alone.
     *  Rejects in words when there's no voice to record with or the service fails. */
    synth(text, { timeout = 600_000 } = {}) {
      const svc = localOn ? (localSvc ?? LOCAL.voicestudio) : null;
      if (!svc && !key) return Promise.reject(new Error('No voice is set up (no voice service or key), so there is nothing to record with.'));
      const lines = voiceLines(text);
      if (!lines.length) return Promise.reject(new Error('There is nothing to say.'));
      return new Promise((resolve, reject) => {
        const parts = [];
        let rate = svc ? null : P.play ?? P.rate, over = false, v = null;
        const end = (err) => {
          if (over) return;
          over = true; clearTimeout(timer);
          if (err) reject(err);
          else if (!parts.length) reject(new Error('The voice service sent no audio.'));
          else resolve({ rate: rate ?? 24000, pcm: Buffer.concat(parts) });
        };
        const timer = setTimeout(() => { v?.abort?.(); end(new Error('The voice took too long to record it.')); }, timeout);
        const cbs = {
          onAudio: (pcm, r) => { if (svc && r) rate = r; parts.push(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)); },
          onEnd: () => end(),
          onError: (e) => end(new Error(`The voice failed: ${voiceWhy(e?.message) || 'no reason given'}.`)),
        };
        try {
          v = svc ? new svc.Voice({ voice: svc.id === 'lemonade' ? lemonadeVoice : localVoice, language: svc.id === 'lemonade' ? lemonadeLanguage : undefined, ...cbs })
            : new P.Voice({ key, voice, model, ...cbs });
          v.open?.();
          log('voiceover_start', { provider: svc?.id ?? P.id, chars: lines.join(' ').length });
          for (const s of lines) v.say(s);
          v.end();
        } catch (e) { end(e); }
      });
    },
    setKey(k) { if (localOn) return; if ((k || null) !== key) { beats = new Map(); dropPrewarm(); if (!k) stopAll(); } key = k || null; if (key) check(); },
    // The user's pick. Beats are remade in it; with no credit it stays on the free tier until there is some.
    setModel(m) {
      if (!P.models.includes(m) || m === P.freeModel || m === pref) return;
      pref = m; beats = new Map();
      if (model !== P.freeModel) model = m;
      if (key) warm();
    },
    get pick() { return pref; },
    // One short line spoken with the key, voice and model now set, its audio thrown away: the account check only says
    // the key is real, not that the service will speak with it (Gemini refuses some regions; free allowances run out).
    // { ok: true } or { ok: false, status, message }.
    probe(text = 'Hi.') {
      if (localOn || !key) return Promise.resolve(localOn ? { ok: true } : { ok: false, status: null, message: 'no key' });
      return new Promise((done) => {
        const v = new P.Voice({ key, voice, model, onAudio: () => { v.abort(); done({ ok: true }); }, onEnd: () => done({ ok: true }), onError: (e) => done({ ok: false, status: e.status ?? null, message: e.message }) }).open();
        v.say(text); v.end();
      });
    },
    setVoice(v) { if ((v || P.defaultVoice) !== voice) beats = new Map(); voice = v || P.defaultVoice; if (key) warm(); },
    // Fish Audio, Gemini, VoiceStudio or Lemonade. Starts clean: the key, voice and model are the old service's, so set them again after.
    setProvider(id) {
      const p = all[id], lp = LOCAL[id];
      dropPrewarm(); // a socket opened for the old service is never used for the new one
      if (lp) {
        if (localOn && localSvc === lp) return;
        if (key || localOn) stopAll();
        stopWarm();
        localOn = true; localSvc = lp; key = null; checking = null; warming = null; local = null; beats = new Map();
        checkLocal();
        return;
      }
      if (!p || (p === P && !localOn)) return;
      stopWarm();
      if (key || localOn) stopAll(); // nothing can be playing without a key or a local service (and nothing is sent when the app is just starting)
      localOn = false; localSvc = null; P = p; key = null; checking = null; warming = null; beats = new Map();
      voice = p.defaultVoice; pref = p.pick ?? p.models[0]; model = pref;
    },
    get provider() { return localOn ? localSvc?.id ?? 'voicestudio' : P.id; },
    // How the reply is cut for the SpeechText: a local voice's first chunk is short and its spoken part is capped; others as before.
    localOpts() { return localOn ? { early: true, cap: STUDIO_CAPS[studioMode] ?? 0 } : { early: false, cap: 0 }; },
    // How much a local voice speaks of a reply: 'short', 'medium' or 'full' (anything else is ignored).
    setStudioSpeak(m) { if (Object.hasOwn(STUDIO_CAPS, m)) studioMode = m; },
    get studioSpeak() { return studioMode; },
    stopWarm,
    // The VoiceStudio voice (a saved profile id; null: the engine's default voice).
    setLocalVoice(v) { localVoice = typeof v === 'string' && v ? v : null; },
    get localVoice() { return localVoice; },
    // The reference WAV Lemonade clones (a path; null: none, so its check says the file is missing).
    setLemonadeVoice(v) { lemonadeVoice = typeof v === 'string' && v ? v : null; },
    get lemonadeVoice() { return lemonadeVoice; },
    // The language to fall back to when a reply is too short to detect (the cloned profiles are German narrators).
    setLemonadeLanguage(v) { lemonadeLanguage = typeof v === 'string' && v ? v : 'de'; },
    get lemonadeLanguage() { return lemonadeLanguage; },
    get local() { return local; },
    checkLocal,
    get ready() { return beats.size + beatPhrases.filter((p) => !beats.has(p) && shipped()?.has(p)).length; },
    get model() { return model; },
    get on() { return localOn || !!key; },
    check,
    start,
    prewarm,
    stop: stopAll,
  };
}
