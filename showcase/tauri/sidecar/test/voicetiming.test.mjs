import assert from 'node:assert/strict';
import { alignWords, speechSpans, timeWords } from '../speaker.mjs';

// PCM made of tone bursts (speech) and silences: [[seconds, loud?], ...] at 24 kHz.
const RATE = 24000;
const pcm = (parts) => {
  const n = parts.reduce((a, [s]) => a + Math.round(s * RATE), 0), b = Buffer.alloc(n * 2);
  let i = 0;
  for (const [s, loud] of parts) for (let k = 0; k < Math.round(s * RATE); k++, i++) b.writeInt16LE(loud ? Math.round(9000 * Math.sin(k / 6)) : 0, i * 2);
  return b;
};

// Pauses of 0.12 s or more split the speech; a shorter dip (a "t" or "p") does not; a click is not speech.
{
  const spans = speechSpans(pcm([[0.1, 0], [1.0, 1], [0.4, 0], [0.5, 1], [0.05, 0], [0.5, 1], [0.3, 0], [0.02, 1], [0.3, 0]]), RATE);
  assert.equal(spans.length, 2, JSON.stringify(spans));
  assert.ok(Math.abs(spans[0].start - 0.1) < 0.015 && Math.abs(spans[0].end - 1.1) < 0.015);
  assert.ok(Math.abs(spans[1].start - 1.5) < 0.015 && Math.abs(spans[1].end - 2.55) < 0.015);
}

// Each pause lands on the word gap after punctuation that fits it, and words take their stretch's time.
{
  const spans = [{ start: 0, end: 1.2 }, { start: 1.7, end: 2.4 }, { start: 2.9, end: 4.6 }];
  const t = timeWords('A login test fails. Green. Instead of digging in, I hand it over.', spans);
  assert.deepEqual(t.phrases.map((p) => p.text), ['A login test fails.', 'Green.', 'Instead of digging in, I hand it over.']);
  assert.deepEqual(t.phrases.map((p) => [p.start, p.end]), [[0, 1.2], [1.7, 2.4], [2.9, 4.6]]);
  assert.equal(t.words.length, 13);
  assert.equal(t.words[4].w, 'Green.');
  assert.equal(t.words[4].start, 1.7, 'a word after a pause starts when the voice does, not at its letter share');
  assert.equal(t.words.at(-1).end, 4.6);
  for (let i = 1; i < t.words.length; i++) assert.ok(t.words[i].start >= t.words[i - 1].end - 1e-9, 'words in order');
}

// A pause with no punctuation still splits (the best fitting gap); more pauses than gaps merge; no speech, no times.
{
  const t = timeWords('the loop between a model and your machine', [{ start: 0, end: 1 }, { start: 1.5, end: 3 }]);
  assert.equal(t.phrases.length, 2);
  assert.equal(t.phrases.map((p) => p.text).join(' '), 'the loop between a model and your machine');
  assert.equal(timeWords('Hi.', [{ start: 0, end: 0.3 }, { start: 0.6, end: 0.9 }]).phrases.length, 1);
  assert.deepEqual(timeWords('Hello there.', []), { phrases: [], words: [] });
}
// The speech model's own word times, lined up with the script: its punctuation tokens are dropped, a word it heard a
// little differently ("loop" for "loops") keeps its time, a word it missed fills the gap, and phrases end at punctuation.
{
  const heard = [['The', 0, 0.16], ['harness', 0.16, 0.56], ['runs', 0.72, 1.04], ['it', 1.04, 1.2], [',', 1.2, 1.44], ['appends', 1.44, 2.08],
    ['the', 2.08, 2.16], ['result', 2.16, 2.48], ['session', 2.72, 3.2], ['log', 3.2, 3.44], [',', 3.6, 3.76], ['and', 3.76, 4.08], ['loop', 4.08, 4.72]]
    .map(([w, start, end]) => ({ w, start, end }));
  const t = alignWords('The harness runs it, appends the result to the session log, and loops.', heard);
  assert.deepEqual(t.phrases.map((p) => [p.text, p.start, p.end]), [
    ['The harness runs it,', 0, 1.2], ['appends the result to the session log,', 1.44, 3.44], ['and loops.', 3.76, 4.72]]);
  const w = Object.fromEntries(t.words.map((x) => [x.w, x]));
  assert.ok(w.to.start >= 2.48 && w.to.end <= 2.72, 'a missed word sits between its neighbours: ' + JSON.stringify(w.to));
  assert.equal(t.words.find((x) => x.w === 'loops.').start, 4.08);
  assert.ok(t.matched > 0.7 && t.matched < 1, String(t.matched));
  assert.equal(alignWords('Hello.', []), null);
}
console.log('voice timing tests: passed');
