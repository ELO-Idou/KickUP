// Picking a cloned voice from what the user said: the verbs that mean a voice change, and the names, in English and German.
import assert from 'node:assert/strict';
import { pickVoice, VOICE_NAMES } from '../voicepick.mjs';

assert.deepEqual(VOICE_NAMES, ['elias', 'noah', 'toni']);
const cases = [
  ['use Toni', 'toni'],
  ['switch to Noah please', 'noah'],
  ['speak as Elias', 'elias'],
  ["in Toni's voice", 'toni'],
  ['the Noah voice', 'noah'],
  ['voice: Toni', 'toni'],
  ['nimm Toni', 'toni'],
  ['benutze Noah', 'noah'],
  ['wechsle zu Elias', 'elias'],
  ['sprich als Toni', 'toni'],
  ['mit Toni sprechen', 'toni'],
  ['Toni, please', 'toni'],
  ['Toni', 'toni'],
  // Not a request to change the voice.
  ["tell me about Noah's ark", null],
  ['use the weather app', null],
  ['what does Toni think?', null],
  ['no voice change', null],
  ['switch voices', null],
];
for (const [text, want] of cases) assert.equal(pickVoice(text), want, text);
assert.equal(pickVoice('use Toni', 'toni'), 'toni', 'the caller decides whether it is a change');
console.log('voice pick tests: passed');
