// Deep explain mode: a deep drawing is marked for the overlay, which stages it (the card being explained enlarged in
// the middle, the earlier ones down a rail in order: kick/stage.js), and every slide stays up.
import assert from 'node:assert/strict';
import { createTools } from '../tools.mjs';
import { DrawArgs } from '../draw.mjs';

assert.equal(DrawArgs.safeParse({ beats: [{ say: 'Hi', marks: [] }], deep: true }).success, true, 'deep is an option');
const events = [];
const noop = async () => {};
const made = createTools({ allowActions: () => false, ui: (m) => { if (m.kind === 'agent' && m.e?.type === 'draw') { events.push(m.e); setTimeout(() => made.ink.started(m.e.id, m.e.seg), 5); } }, ask: async () => false, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: 'Test' });
const draw = made.tools.find((t) => t.name === 'draw');
assert.match(draw.description, /deep: true/, 'the model is told when to use it');
const card = (title, items) => ({ kind: 'list', title, items });
const beats = [
  { say: 'The big picture.', marks: [card('overview', ['DNA to mRNA'])] },
  { say: 'First, initiation.', marks: [card('initiation', ['RNA polymerase binds the promoter'])] },
  { say: 'Then elongation.', marks: [card('elongation', ['mRNA is built 5 to 3'])] },
];
const result = await draw.execute({ beats, deep: true }, { toolCallId: 'deep1' });
assert.ok(events.length >= 1 && events.every((e) => e.deep === true), 'every segment says deep');
assert.match(String(result), /p3/, 'all three cards drawn');
assert.equal(made.ink.describe().split(',').filter((s) => /list/.test(s)).length, 3, 'the earlier slides stay up beside the new one');
assert.match(draw.description, /enlarged in the middle/, 'the model is told how the stage is laid out');
assert.match(draw.description, /rails on the left and the right/, 'that both sides of the screen are used');
assert.match(draw.description, /the last two cards stay side by side in the middle/, 'and how it ends');
assert.ok(events.every((e) => e.cards === 3), 'the overlay is told how many cards are coming, to share them between its rails');
assert.match(draw.description, /On this stage card_size says how big the middle card gets/, 'and that card_size still counts there');
// Two or more cards are staged even when the model forgot deep; one card alone is an ordinary drawing.
events.length = 0;
const auto = await draw.execute({ beats: beats.slice(0, 2) }, { toolCallId: 'auto1' });
assert.ok(events.every((e) => e.deep === true), 'two cards are staged without deep');
assert.match(String(auto), /Staged as slides/, 'and the model is told so');
events.length = 0;
made.ink.clear?.();
await draw.execute({ beats: beats.slice(0, 1) }, { toolCallId: 'plain1' });
assert.ok(events.length >= 1 && events.every((e) => !('deep' in e)), 'one card alone is an ordinary drawing');
console.log('deep explain tests: passed');
process.exit(0);
