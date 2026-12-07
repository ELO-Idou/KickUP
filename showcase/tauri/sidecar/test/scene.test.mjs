// The slow explainer stage: a scene card (heading, up to 5 lines, a diagram whose nodes, links, groups and lines are
// dim or lit) that is held in the middle while the assistant talks, changed in place by its next draw call (update),
// and moved to the side only when a new card is started. The overlay draws it (kick/ink.js); this checks the format
// and the draw tool's rules.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createTools } from '../tools.mjs';
import { DrawArgs, checkDraw, createParts, CARDS } from '../draw.mjs';

const scene = (o = {}) => ({
  kind: 'scene', title: 'one voice turn', heading: 'Your words become my reply',
  items: ['You talk', 'Whisper hears it', 'The model decides'],
  nodes: [{ id: 'you', text: 'You talk', col: 0, marker: 'dot' }, { id: 'stt', text: 'Whisper', col: 1 }, { id: 'llm', text: 'Model', col: 2, marker: '3' }],
  links: [{ from: 'you', to: 'stt', label: 'audio' }, { from: 'stt', to: 'llm' }],
  groups: [{ id: 'ears', label: 'hearing', nodes: ['you', 'stt'] }],
  lit: ['you', 'you>stt', 'l1'], tone: 'sky', ...o,
});
const parse = (args) => DrawArgs.safeParse(args);

// The format.
assert.ok(CARDS.includes('scene'), 'scene is a card');
assert.equal(parse({ beats: [{ say: 'Here it is.', marks: [scene()] }], hold: true }).success, true, 'a scene and hold parse');
assert.deepEqual(checkDraw(parse({ beats: [{ say: 'x', marks: [scene()] }] }).data), [], 'a good scene has no problems');
const problems = (o) => checkDraw(parse({ beats: [{ say: 'x', marks: [scene(o)] }] }).data).join(' | ');
assert.match(problems({ links: [{ from: 'you', to: 'nobody' }] }), /no node has the id "nobody"/, 'links name real nodes');
assert.match(problems({ lit: ['ghost'] }), /lit: nothing is called "ghost"/, 'lit names real pieces');
assert.match(problems({ items: ['1', '2', '3', '4', '5', '6'] }), /up to 5 lines/, 'five lines at most');
assert.match(problems({ groups: [{ id: 'g', nodes: ['you', 'zzz'] }] }), /group "g": no node has the id "zzz"/, 'groups hold real nodes');
assert.match(problems({ heading: undefined, items: undefined, nodes: undefined, links: undefined, groups: undefined, lit: undefined }), /needs a heading, lines \(items\) or nodes/, 'an empty scene is refused');
assert.match(checkDraw(parse({ beats: [{ say: 'x', marks: [{ kind: 'note', text: 'hi', update: 'p1' }] }] }).data).join(' '), /update works on scene cards/, 'only scenes update in place');
assert.equal(parse({ beats: [{ say: 'x', marks: [scene({ nodes: [{ id: 'a', text: 'A', marker: 'banana' }] })] }] }).success, false, 'markers are a fixed set');

// Parts: an update keeps the card's id instead of making a new one.
const parts = createParts();
const first = [{ say: '', marks: [scene()] }];
assert.deepEqual(parts.assign(first), ['p1']);
const again = [{ say: '', marks: [scene({ update: 'p1', lit: ['stt'] })] }];
assert.deepEqual(parts.assign(again), ['p1'], 'the update is p1 again');
assert.equal(again[0].marks[0].part, 'p1');
assert.equal(parts.ids.length, 1, 'still one card');

// The draw tool: hold keeps the stage for the next call, update changes the card in place, a new card continues it.
const events = [];
const made = createTools({ allowActions: () => false, ui: (m) => { if (m.kind === 'agent') { events.push(m.e); if (m.e?.type === 'draw') setTimeout(() => made.ink.started(m.e.id, m.e.seg), 5); } }, ask: async () => false, openUrl: async () => {}, onCommitments: async () => {}, showList: async () => {}, fmtWhen: String, commitmentsText: () => '', userName: 'Test' });
const draw = made.tools.find((t) => t.name === 'draw');
for (const words of [/scene \(/, /hold: true/, /update: the id/, /lit/]) assert.match(draw.description, words, `the model is told about ${words}`);

made.nextTurn();
let r = String(await draw.execute({ beats: [{ say: 'This is one voice turn.', marks: [scene()] }], hold: true }, { toolCallId: 's1' }));
let drawn = events.filter((e) => e.type === 'draw');
assert.ok(drawn.length && drawn.every((e) => e.deep && e.hold), 'a held scene is staged and marked held');
assert.match(r, /Holding p1/, 'the model is told it holds');

// Next call, next turn (they asked a question in between): nothing is cleared, p1 changes in place.
made.nextTurn(); events.length = 0;
r = String(await draw.execute({ beats: [{ say: 'Whisper turns it into text.', marks: [scene({ update: 'p1', lit: ['stt', 'you>stt'] })] }], hold: true }, { toolCallId: 's2' }));
assert.ok(!events.some((e) => e.type === 'ink_clear'), 'a held stage is not cleared by the next call');
assert.equal(events.find((e) => e.type === 'draw').beats[0].marks[0].part, 'p1', 'the overlay is told to change p1');
assert.match(r, /Changed p1 in place/);
assert.equal(made.ink.describe().split(',').length, 1, 'still one card on screen');

// Same turn, a new card: the held one stays (it steps to the side on the overlay), and without hold the stage closes.
events.length = 0;
r = String(await draw.execute({ beats: [{ say: 'Then the model decides.', marks: [scene({ title: 'the model', lit: ['llm'] })] }] }, { toolCallId: 's3' }));
assert.ok(!events.some((e) => e.type === 'ink_clear'), 'a new card continues a held stage instead of replacing it');
assert.equal(made.ink.describe().split(',').length, 2, 'both cards are up');
assert.ok(events.filter((e) => e.type === 'draw').every((e) => e.deep && !e.hold && e.cards === 0), 'staged, not held, card count unknown');

// The stage was closed (no hold): the next drawing in a later turn replaces it as before.
made.nextTurn(); events.length = 0;
await draw.execute({ beats: [{ say: 'Something else.', marks: [{ kind: 'note', text: 'new topic' }] }] }, { toolCallId: 's4' });
assert.ok(events.some((e) => e.type === 'ink_clear'), 'after the stage closes, a new drawing clears it as before');

// An update of a card that isn't there says so.
await assert.rejects(draw.execute({ beats: [{ say: 'x', marks: [scene({ update: 'p99' })] }] }, { toolCallId: 's5' }), /no p99 on screen/);

// The overlay has the scene card, its in-place change, and holds without a closing frame.
const ink = fs.readFileSync(new URL('../../../kick/ink.js', import.meta.url), 'utf8');
assert.match(ink, /async scene\(m\)/, 'the overlay draws scenes');
assert.match(ink, /e\.last && e\.deep && !e\.hold/, 'a held stage gets no closing frame');
console.log('scene stage tests: passed');
process.exit(0);
