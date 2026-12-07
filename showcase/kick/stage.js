// Where a staged explanation's cards go (ink.js draws them): the screen laid out like an explainer film's frame.
// The card being explained is enlarged in the middle, in line with the caption, between two rails. The cards before
// it line up down the rails in story order, top to bottom, at a size that still reads: the first half of the story
// on the left, the second half on the right, so both sides of the screen are used and a card never crosses it as the
// story grows. When the explanation is finished its last two cards stay side by side in the middle (planPair): the
// closing frame. Pure sums, no drawing: tested in sidecar/test/stage.test.mjs.
(() => {
  const R = window.Kick;
  if (!R) return;
  const EDGE = 16, GUTTER = 28, GAP = 10, TOP = 26, CAPTION = 80, PEN = 56, PAIR_GAP = 24;
  // A rail card is fitted to the rail's width (so the rail is one even column), never enlarged. When the number of
  // cards isn't known, a rail may squeeze this far to take one more before the next rail is used.
  const PARK_MAX = 1, SQUEEZE = 0.8;
  // How far a card in the middle may be enlarged, by the size the assistant asked for (draw's card_size).
  const CAPS = { small: 1.3, normal: 2.2, large: 3.2, full: 3.2 };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const capOf = (c) => CAPS[c?.size] ?? CAPS.normal;

  // One rail: each card fitted to its width, then all squeezed by f when together they're too tall.
  function column(cards, railW, availH) {
    const s0 = cards.map((c) => Math.min(PARK_MAX, railW / Math.max(1, c.w)));
    const sumH = cards.reduce((a, c, i) => a + c.h * s0[i], 0), gaps = GAP * Math.max(0, cards.length - 1);
    const f = sumH > 0 ? Math.min(1, Math.max(0, availH - gaps) / sumH) : 1;
    return { s: s0.map((v) => v * f), f, h: sumH * f + gaps };
  }

  // The frame: the rails' width and height, and the middle between them. The middle is the same from the first card
  // on (both rails are kept free even while empty), so the big card never jumps as the rails fill.
  function frame(S) {
    const sw = S[2] - S[0], top = S[1] + TOP, bottom = S[3] - CAPTION, availH = Math.max(1, bottom - top);
    const railW = Math.min(clamp(sw * 0.16, 160, 340), sw * 0.22);
    const x0 = S[0] + EDGE + railW + GUTTER, x1 = Math.max(x0 + 1, S[2] - EDGE - railW - GUTTER);
    // The right rail stops above the corner the pen waits in.
    return { top, availH, railW, rightH: Math.max(1, availH - PEN), x0, x1, areaW: x1 - x0, mid: (S[0] + S[2]) / 2 };
  }

  // The earlier cards on their rails: [{ k, x, y }] in the same order, and how many rails hold cards. `total`: how
  // many cards the explanation has in all (0 when not known); `inMiddle`: how many of them are in the middle now.
  function rails(S, F, parked, total, inMiddle) {
    let n = parked.length, left, right = null;
    if (total > 0) {
      // All but the two that close in the middle end on the rails: the first half on the left (it takes the odd one),
      // the rest on the right. Each card's side is settled by its number, so it never changes.
      const all = Math.max(total, parked.length + inMiddle);
      n = Math.min(parked.length, Math.max(1, Math.ceil((all - 2) / 2)));
      left = column(parked.slice(0, n), F.railW, F.availH);
      if (n < parked.length) right = column(parked.slice(n), F.railW, F.rightH);
    } else {
      left = column(parked, F.railW, F.availH);
      if (parked.length > 1 && left.f < SQUEEZE) {
        // The left rail keeps the first cards it can hold; the rest start the right one.
        n = 1;
        while (n < parked.length - 1 && column(parked.slice(0, n + 1), F.railW, F.availH).f >= SQUEEZE) n++;
        left = column(parked.slice(0, n), F.railW, F.availH); right = column(parked.slice(n), F.railW, F.rightH);
        if (right.f < SQUEEZE) {
          // Both full: shared out again (still in order), the split that leaves the largest cards.
          let best = null;
          for (let i = 1; i < parked.length; i++) {
            const a = column(parked.slice(0, i), F.railW, F.availH), b = column(parked.slice(i), F.railW, F.rightH), score = Math.min(a.f, b.f);
            if (!best || score > best.score + 1e-6) best = { i, a, b, score };
          }
          n = best.i; left = best.a; right = best.b;
        }
      }
    }
    const slots = [];
    let y = F.top;
    for (let i = 0; i < n; i++) { slots.push({ k: left.s[i], x: S[0] + EDGE, y }); y += parked[i].h * left.s[i] + GAP; }
    y = F.top;
    for (let i = n; i < parked.length; i++) { const k = right.s[i - n]; slots.push({ k, x: S[2] - EDGE - F.railW, y }); y += parked[i].h * k + GAP; }
    return { slots, rails: right ? 2 : 1 };
  }

  /** While a card is being explained. S: the screen's free box [left, top, right, bottom]. cur: that card { w, h,
   *  size? } (its own size, and the card_size asked for). parked: the earlier cards [{ w, h }] in story order.
   *  opts.total: how many cards the explanation has in all, when known. Returns { hero: { k, x, y }, slots: [{ k, x,
   *  y }] (one per parked card, same order), rails: 1 | 2 }: each card's zoom and where its top left corner goes. */
  function plan(S, cur, parked = [], opts = {}) {
    const F = frame(S), out = rails(S, F, parked, opts.total | 0, 1);
    const k = Math.max(0.2, Math.min(capOf(cur), F.areaW / Math.max(1, cur.w), (F.availH * 0.96) / Math.max(1, cur.h)));
    return { hero: { k, x: F.mid - (cur.w * k) / 2, y: F.top + (F.availH - cur.h * k) / 2 }, ...out };
  }

  /** The closing frame, once the explanation is finished: its last two cards (a, then b) side by side in the middle
   *  at one zoom, tops in line, and the cards before them on the rails. Returns { pair: [{ k, x, y }, { k, x, y }],
   *  slots, rails }. */
  function planPair(S, a, b, parked = [], opts = {}) {
    const F = frame(S), out = rails(S, F, parked, Math.max(opts.total | 0, parked.length + 2), 2);
    const k = Math.max(0.2, Math.min(Math.max(capOf(a), capOf(b)), (F.areaW - PAIR_GAP) / Math.max(1, a.w + b.w), (F.availH * 0.96) / Math.max(1, a.h, b.h)));
    const x = F.mid - ((a.w + b.w) * k + PAIR_GAP) / 2, y = F.top + (F.availH - Math.max(a.h, b.h) * k) / 2;
    return { pair: [{ k, x, y }, { k, x: x + a.w * k + PAIR_GAP, y }], ...out };
  }

  /** A scene card's diagram, fitted to what's in it. Its nodes sit on a grid of rows `RH` tall, each box centred in its
   *  row. rowMax: the tallest box in each row; above: the room the first row needs over its boxes (a group's label, a
   *  link's label), 0 for none. Returns { lift, h }: how far to move the boxes up so the first row's tallest box sits
   *  `above` under the diagram's top, and the diagram's height from there to the bottom of the last row's tallest box.
   *  Regression: the boxes kept the empty top half of their row, so a band of empty space sat under the heading
   *  (about 50 px, doubled when the card was enlarged on the stage). */
  function sceneFit(rowMax, above = 0, RH = 92) {
    const n = Math.max(1, rowMax.length), first = rowMax[0] ?? 0, last = rowMax[n - 1] ?? 0;
    const lift = (RH - first) / 2 - above;
    return { lift, h: (n - 1) * RH + (RH + last) / 2 - lift };
  }

  R.stage = { plan, planPair, sceneFit };
})();
