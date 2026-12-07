// Lemonade (local TTS): its status check, its streamed PCM (chunks can split a sample), and a failure that stays text.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LemonadeVoice, lemonadeStatus, plain, detectLanguage } from '../lemonade.mjs';

const dir = mkdtempSync(path.join(os.tmpdir(), 'kick-lemonade-'));
const wav = path.join(dir, 'reference.wav');
const h = Buffer.alloc(44);
h.write('RIFF', 0); h.writeUInt32LE(36, 4); h.write('WAVE', 8); h.write('fmt ', 12);
h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(24000, 24);
h.writeUInt32LE(48000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(0, 40);
writeFileSync(wav, h);

{ // Status: up, model downloaded, reference present; then a missing reference.
  const fetchImpl = async (url) => {
    if (url.endsWith('/v1/health')) return { ok: true, json: async () => ({ status: 'ok' }) };
    if (url.endsWith('/v1/models')) return { ok: true, json: async () => ({ data: [{ id: 'OpenMOSS-TTS', downloaded: true }] }) };
    throw new Error(`unexpected ${url}`);
  };
  const ok = await lemonadeStatus({ fetchImpl, voice: wav });
  assert.equal(ok.ok, true); assert.equal(ok.engine, 'OpenMOSS-TTS'); assert.equal(ok.voice, 'reference.wav');
  const gone = await lemonadeStatus({ fetchImpl, voice: path.join(dir, 'gone.wav') });
  assert.equal(gone.ok, false); assert.equal(gone.reason, 'voice');
  const offline = await lemonadeStatus({ fetchImpl: async () => { throw new Error('no'); }, voice: wav });
  assert.equal(offline.reason, 'offline');
  console.log('lemonade status tests: passed');
}

{ // The voice: one request at end(), raw PCM out, and a chunk split mid-sample is carried over.
  const chunks = [Uint8Array.from([1, 0, 2]), Uint8Array.from([0, 3, 0])];
  let i = 0, sent = null;
  const fetchImpl = async (_url, o) => {
    sent = JSON.parse(o.body);
    return {
      ok: true,
      headers: new Headers({ 'x-moss-sample-rate': '24000', 'x-moss-channels': '1' }),
      body: { getReader: () => ({ read: async () => (i < chunks.length ? { value: chunks[i++], done: false } : { value: undefined, done: true }) }) },
    };
  };
  const got = [];
  await new Promise((resolve, reject) => {
    const v = new LemonadeVoice({ voice: wav, fetchImpl, onAudio: (b, r) => got.push([Buffer.from(b), r]), onEnd: resolve, onError: reject });
    v.say('[warm] Hello'); v.say('there.');
    v.end();
  });
  assert.equal(sent.model, 'OpenMOSS-TTS'); assert.equal(sent.stream, true); assert.equal(sent.response_format, 'pcm');
  assert.equal(sent.language, 'en', 'the reply language is detected and sent');
  assert.equal(sent.input, 'Hello there.', 'the cues are left out and the sentences are joined once');
  assert.deepEqual(got.map(([b]) => [...b]).flat(), [1, 0, 2, 0, 3, 0]);
  assert.equal(got[0][1], 24000);
  console.log('lemonade voice tests: passed');
}

{ // A refusal: reported with its reason and detail, and nothing is emitted.
  await new Promise((resolve, reject) => {
    const v = new LemonadeVoice({ voice: wav, fetchImpl: async () => ({ ok: false, status: 500, text: async () => 'boom' }), onAudio: () => reject(new Error('no audio')), onEnd: () => reject(new Error('no end')), onError: (e) => {
      try { assert.equal(e.reason, 'error'); assert.match(e.message, /HTTP 500: boom/); console.log('lemonade error tests: passed'); resolve(); }
      catch (x) { reject(x); }
    } });
    v.say('Hi.'); v.end();
  });
}

{ // The TTS language tag: scripts first, then short Latin words; too short is no signal (the profile's fallback applies).
  assert.equal(detectLanguage('Hallo, ich bin Kick. Wie geht es dir?'), 'de');
  assert.equal(detectLanguage('Hello, I am Kick. How are you?'), 'en');
  assert.equal(detectLanguage('Bonjour, je suis Kick. Comment allez-vous?'), 'fr');
  assert.equal(detectLanguage('مرحبا أنا أحمد'), 'ar');
  assert.equal(detectLanguage('こんにちは'), 'ja');
  assert.equal(detectLanguage('你好'), 'zh');
  assert.equal(detectLanguage('Okay.'), null);
  console.log('lemonade language tests: passed');
}

assert.equal(plain(' [sad] Hi. '), 'Hi.', 'a cue is dropped and the text is trimmed');
rmSync(dir, { recursive: true, force: true });
