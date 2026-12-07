// A maker agent making a video runs the HyperFrames CLI through its own hyperframes tool (agentrun.mjs), checked by
// safety.mjs checkHyperframes: only commands that build, check and render on this computer, nothing that spends
// credits, uploads, opens windows or changes the install, and paths only inside the agent's own folder. Also the
// voice-over pieces (speaker.mjs): the WAV it writes and the lines a voice is fed.
import assert from 'node:assert/strict';
import path from 'node:path';
import { BLOCK, SAFE, checkHyperframes } from '../safety.mjs';
import { voiceLines, wavFile } from '../speaker.mjs';

const own = path.resolve('/home/u/Kick/Agents/a1'), home = path.resolve('/home/u');
const lv = (args) => checkHyperframes(args, { own, home }).level;
const cases = [
  [['check', '--json'], SAFE], [['render', '--output', 'renders/x.mp4'], SAFE], [['render', '--output=renders/x.mp4'], SAFE],
  [['transcribe', 'assets/voiceover.wav'], SAFE], [['init', 'video', '--skip-skills', '--skill=hyperframes'], SAFE],
  [['snapshot', '--review'], SAFE], [['add', 'caption-karaoke'], SAFE], [['doctor'], SAFE], [['browser', 'ensure'], SAFE],
  [['media-use', 'resolve', '--type', 'sfx', '--intent', 'whoosh', '--local-only'], SAFE],
  [[path.join(own, 'video', 'index.html')], BLOCK], // not a command
  [['render', '--output', path.join(own, 'video', 'renders', 'x.mp4')], SAFE], // an absolute path inside its folder
  // Spending, uploading, windows, the install.
  [['cloud', 'render'], BLOCK], [['lambda', 'deploy'], BLOCK], [['cloudrun'], BLOCK], [['share'], BLOCK], [['publish'], BLOCK],
  [['preview'], BLOCK], [['play'], BLOCK], [['present'], BLOCK], [['open'], BLOCK], [['events', '--skill=hyperframes'], BLOCK],
  [['skills', 'update'], BLOCK], [['upgrade'], BLOCK], [['update'], BLOCK], [['browser', 'install-everything'], BLOCK],
  [['media-use', 'generate', '--type', 'voice'], BLOCK], [['media-use', 'resolve', '--type', 'voiceover'], BLOCK], [['media-use', 'voices'], BLOCK],
  [['render', '--cli-version', 'latest'], BLOCK], [['check', '--script', 'x.mjs'], BLOCK], [['check', '--script=x.mjs'], BLOCK],
  // Outside its folder, or shell characters.
  [['render', '--output', '../../x.mp4'], BLOCK], [['render', '--output=../x.mp4'], BLOCK], [['transcribe', '~/secret.wav'], BLOCK],
  [['transcribe', path.resolve('/etc/passwd')], BLOCK], [['check', 'a;rm -rf x'], BLOCK], [['check', '$(whoami)'], BLOCK], [['check', 'a & calc'], BLOCK],
  [[], BLOCK],
];
const failures = cases.filter(([a, want]) => lv(a) !== want).map(([a, want]) => `hyperframes ${a.join(' ')}: wanted ${want}, got ${lv(a)}`);
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
assert.match(checkHyperframes(['cloud'], { own, home }).reason, /spends credits/, 'says why');

// The voice-over: sentences, and a WAV a player reads.
assert.deepEqual(voiceLines('  Hello there.  How are you?\nFine! '), ['Hello there.', 'How are you?', 'Fine!']);
assert.deepEqual(voiceLines(''), []);
const pcm = Buffer.alloc(48000 * 2), w = wavFile(pcm, 24000);
assert.equal(w.length, 44 + pcm.length);
assert.equal(w.toString('ascii', 0, 4), 'RIFF'); assert.equal(w.toString('ascii', 8, 12), 'WAVE');
assert.equal(w.readUInt32LE(24), 24000, 'its rate'); assert.equal(w.readUInt16LE(22), 1, 'mono'); assert.equal(w.readUInt16LE(34), 16, '16-bit');
assert.equal(w.readUInt32LE(40), pcm.length, 'its data length');
console.log('hyperframes tests: passed');
