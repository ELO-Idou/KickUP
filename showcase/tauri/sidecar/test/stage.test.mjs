// A staged explanation's layout (kick/stage.js): the card being explained opens large in the free middle, and the
// earlier ones line up down a rail in story order, still big enough to read. Regression: every card stayed at its
// own small size on one strip through the middle (a 340 px card on a 1920 px screen, about 5 % of it), the earlier
// ones shrank to half size, and the oldest spilled to the far side in reverse, so the story's order was lost.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const win = { Kick: {} };
vm.runInNewContext(readFileSync(new URL('../../../kick/stage.js', import.meta.url), 'utf8'), { window: win });
const { plan, planPair } = win.Kick.stage;

// Sizes the overlay really gives these cards (measured on the page): a card of four points, a flow, a table, maths.
const CARD = { w: 340, h: 300 }, FLOW = { w: 300, h: 470 }, TABLE = { w: 560, h: 210 }, MATH = { w: 395, h: 190 };
const HD = [4, 4, 1916, 1076];
const area = (r) => r.w * r.h;
const rectOf = (c, slot) => ({ x: slot.x, y: slot.y, w: c.w * slot.k, h: c.h * slot.k });
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const inside = (r, S, bottom = S[3]) => r.x >= S[0] - 0.5 && r.y >= S[1] - 0.5 && r.x + r.w <= S[2] + 0.5 && r.y + r.h <= bottom + 0.5;

// The first card of an explanation: large, not its own small size.
{
  const p = plan(HD, CARD, []);
  const hero = rectOf(CARD, p.hero);
  assert.ok(p.hero.k >= 1.8, `the card being explained is enlarged (k ${p.hero.k.toFixed(2)})`);
  assert.ok(area(hero) / (1912 * 1072) >= 0.15, `it takes a real share of the screen (${(100 * area(hero) / (1912 * 1072)).toFixed(1)} %)`);
  assert.ok(inside(hero, HD, HD[3] - 80), 'on screen, clear of the caption');
}

// Four cards before it: one rail, top to bottom in story order, readable, nothing on anything else.
{
  const before = [CARD, FLOW, TABLE, MATH], p = plan(HD, CARD, before);
  const hero = rectOf(CARD, p.hero), slots = before.map((c, i) => rectOf(c, p.slots[i]));
  assert.equal(p.rails, 1, 'four earlier cards fit one rail');
  for (let i = 1; i < slots.length; i++) assert.ok(slots[i].y >= slots[i - 1].y + slots[i - 1].h, `card ${i + 1} is below card ${i}: the rail reads top to bottom in order`);
  assert.ok(slots.every((s) => Math.abs(s.x - slots[0].x) < 0.5), 'the rail is one straight column');
  assert.ok(Math.min(...p.slots.map((s) => s.k * 13)) >= 6.5 && p.slots.filter((s, i) => before[i].w <= 400).every((s) => s.k >= 0.6), 'ordinary cards stay readable on the rail (0.6 or more)');
  for (const s of slots) { assert.ok(inside(s, HD, HD[3] - 80), 'every rail card is on screen'); assert.equal(overlap(s, hero), 0, 'no rail card under the big card'); }
  for (let i = 0; i < slots.length; i++) for (let j = i + 1; j < slots.length; j++) assert.equal(overlap(slots[i], slots[j]), 0, 'rail cards never overlap');
  assert.ok(p.hero.k >= 1.8, 'the big card stays large with a rail beside it');
  // The same card lands in the same place whether or not the rail has cards yet: it doesn't jump as the story goes.
  const first = plan(HD, CARD, []);
  assert.ok(Math.abs(first.hero.x - p.hero.x) < 0.5 && Math.abs(first.hero.y - p.hero.y) < 0.5, 'the middle is the same from the first card on');
}

// One more than the left rail holds: it starts the right rail, and nothing already on the left moves across.
{
  const before = [CARD, FLOW, TABLE, MATH, CARD], p4 = plan(HD, CARD, before.slice(0, 4)), p5 = plan(HD, CARD, before);
  assert.equal(p5.rails, 2, 'the fifth earlier card starts the right rail');
  for (let i = 0; i < 4; i++) assert.ok(Math.abs(p5.slots[i].x - p4.slots[i].x) < 0.5, `card ${i + 1} stays on the left rail`);
  assert.ok(p5.slots[4].x > p5.hero.x + CARD.w * p5.hero.k, 'the newest earlier card is right of the big card');
  assert.ok(Math.abs(p5.hero.x - p4.hero.x) < 0.5, 'the big card stays in line with the caption when the second rail starts');
}

// A long explanation (the most a drawing holds, twelve): a second rail, still in order (left top to bottom, then right).
{
  const kinds = [CARD, FLOW, TABLE, TABLE, CARD, TABLE, CARD, MATH, FLOW, TABLE, CARD], p = plan(HD, CARD, kinds);
  const hero = rectOf(CARD, p.hero), slots = kinds.map((c, i) => rectOf(c, p.slots[i]));
  assert.equal(p.rails, 2, 'eleven earlier cards take two rails');
  const left = slots.filter((s) => s.x + s.w / 2 < hero.x), right = slots.filter((s) => s.x + s.w / 2 > hero.x + hero.w);
  assert.equal(left.length + right.length, slots.length, 'every earlier card is on a rail, beside the big card');
  assert.deepEqual(slots.slice(0, left.length), left, 'the left rail holds the first cards');
  for (const col of [left, right]) for (let i = 1; i < col.length; i++) assert.ok(col[i].y >= col[i - 1].y + col[i - 1].h, 'each rail reads top to bottom in order');
  for (const s of slots) { assert.ok(inside(s, HD, HD[3] - 80), 'on screen'); assert.equal(overlap(s, hero), 0, 'clear of the big card'); }
  for (let i = 0; i < slots.length; i++) for (let j = i + 1; j < slots.length; j++) assert.equal(overlap(slots[i], slots[j]), 0, 'no overlaps');
  assert.ok(p.hero.k >= 1.5, 'the big card is still large between two rails');
}

// The size the assistant asked for is a cap on the big card: small stays modest, large may fill the middle.
{
  const small = plan(HD, { ...CARD, size: 'small' }, [CARD]).hero.k, normal = plan(HD, CARD, [CARD]).hero.k, large = plan(HD, { ...CARD, size: 'large' }, [CARD]).hero.k;
  assert.ok(small < normal && normal < large, `small < normal < large (${small.toFixed(2)}, ${normal.toFixed(2)}, ${large.toFixed(2)})`);
}

// A wide table and a tall flow are fitted to the middle, never past it; a small laptop screen still holds it all.
for (const S of [HD, [4, 4, 1276, 716], [4, 4, 2556, 1436]]) {
  for (const cur of [CARD, FLOW, { w: 760, h: 420 }, { w: 300, h: S[3] - S[1] - 100 }]) {
    const before = [CARD, TABLE, FLOW], p = plan(S, cur, before), hero = rectOf(cur, p.hero);
    assert.ok(inside(hero, S, S[3] - 80), `the big card fits a ${S[2] - S[0]}×${S[3] - S[1]} screen`);
    for (const [i, c] of before.entries()) { const s = rectOf(c, p.slots[i]); assert.ok(inside(s, S, S[3] - 80)); assert.equal(overlap(s, hero), 0); }
  }
}
// When the overlay knows how many cards the explanation has, both sides of the screen are used: the first half of the
// earlier cards go down the left rail and the second half down the right, and a card never changes side as the story
// goes. Regression: the right side stayed empty until the left rail was full (five cards in).
{
  const six = [CARD, FLOW, TABLE, MATH, CARD, CARD], total = 6, side = new Map();
  for (let n = 1; n < total; n++) {
    const before = six.slice(0, n), p = plan(HD, six[n], before, { total }), hero = rectOf(six[n], p.hero);
    before.forEach((c, i) => {
      const s = rectOf(c, p.slots[i]), where = s.x + s.w / 2 < hero.x ? 'left' : 'right';
      assert.equal(overlap(s, hero), 0, 'rail cards are clear of the big card');
      assert.ok(inside(s, HD, HD[3] - 80), 'and on screen');
      if (side.has(i)) assert.equal(where, side.get(i), `card ${i + 1} stays on the ${side.get(i)} as the story goes`);
      side.set(i, where);
    });
  }
  assert.deepEqual([0, 1, 2, 3].map((i) => side.get(i)), ['left', 'left', 'right', 'right'], 'cards 1 and 2 on the left, 3 and 4 on the right');
  const mid = (HD[0] + HD[2]) / 2, h3 = plan(HD, CARD, six.slice(0, 2), { total }).hero;
  assert.ok(Math.abs(h3.x + (CARD.w * h3.k) / 2 - mid) < 0.5, 'the big card is in line with the caption, between the two rails');
}

// The closing frame: when the explanation is finished its last two cards stay side by side in the middle, at one
// zoom, with the earlier ones shared between the left and right rails in order.
for (const [S, cards] of [[HD, [CARD, FLOW, TABLE, MATH, CARD, CARD]], [HD, [CARD, TABLE, CARD, CARD]], [HD, [CARD, CARD]], [HD, [CARD, FLOW, TABLE, TABLE, CARD, TABLE, CARD, MATH, FLOW, TABLE, CARD, TABLE]], [[4, 4, 1276, 716], [CARD, FLOW, TABLE, CARD, { w: 760, h: 420 }]]]) {
  const n = cards.length, a = cards[n - 2], b = cards[n - 1], before = cards.slice(0, n - 2), p = planPair(S, a, b, before, { total: n });
  const A = rectOf(a, p.pair[0]), B = rectOf(b, p.pair[1]), slots = before.map((c, i) => rectOf(c, p.slots[i])), mid = (S[0] + S[2]) / 2;
  assert.equal(p.pair[0].k, p.pair[1].k, 'the two closing cards share one zoom, so their words are the same size');
  assert.ok(A.x + A.w < B.x, 'the earlier of the two is on the left');
  assert.ok(Math.abs(A.y - B.y) < 0.5, 'their tops line up');
  assert.ok(Math.abs((A.x + B.x + B.w) / 2 - mid) < 0.5, 'the pair is centred on the screen');
  assert.ok(inside(A, S, S[3] - 80) && inside(B, S, S[3] - 80), `both fit a ${S[2] - S[0]}×${S[3] - S[1]} screen, clear of the caption`);
  const left = slots.filter((s) => s.x + s.w / 2 < A.x), right = slots.filter((s) => s.x + s.w / 2 > B.x + B.w);
  assert.equal(left.length + right.length, slots.length, 'every earlier card is on a rail beside the pair');
  assert.equal(left.length, Math.ceil(before.length / 2), 'the rails share the earlier cards, the left taking the odd one');
  assert.deepEqual(slots.slice(0, left.length), left, 'the left rail holds the first cards');
  for (const col of [left, right]) for (let i = 1; i < col.length; i++) assert.ok(col[i].y >= col[i - 1].y + col[i - 1].h, 'each rail reads top to bottom in order');
  for (const s of slots) { assert.ok(inside(s, S, S[3] - 80)); assert.equal(overlap(s, A) + overlap(s, B), 0, 'no rail card under the pair'); }
  if (S === HD && n <= 6) assert.ok(p.pair[0].k >= 1.25, `the closing pair is still enlarged (k ${p.pair[0].k.toFixed(2)})`);
}
// A scene card's diagram starts right under its heading: no empty band where the first row's boxes used to be centred.
// Regression: one row of one-line boxes (39 px) in a 92 px row left 26 px empty over them, plus 26 more of fixed gaps.
{
  const { sceneFit } = win.Kick.stage;
  const one = sceneFit([39], 0, 92);
  assert.equal(92 / 2 - 39 / 2 - one.lift, 0, 'no labels above: the first row\'s boxes touch the diagram\'s top');
  assert.equal(one.h, 39, 'one row: as tall as its tallest box');
  const grouped = sceneFit([39], 24, 92);
  assert.equal(92 / 2 - 39 / 2 - grouped.lift, 24, 'a group label over the first row gets its 24 px');
  const two = sceneFit([56, 39], 0, 92);
  assert.equal((92 - 56) / 2 - two.lift, 0, 'the tallest box of the first row sets the top');
  assert.equal(two.h, 92 + (92 + 39) / 2 - two.lift, 'down to the bottom of the last row\'s tallest box');
  assert.ok(two.h < 2 * 92 - 6, 'shorter than the old fixed grid');
}
console.log('stage layout tests: passed');
