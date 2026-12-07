// Video cards (media.mjs, kick/ink.js): a video file on this computer is served to the overlay on 127.0.0.1 under a
// random address, with range requests so it can seek; only video files safety.mjs lets Kick read; a direct link
// passes through, and a YouTube or Vimeo page (not a file) is refused in words the model can act on.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMedia, parseRange } from '../media.mjs';
import { CARDS, DrawArgs, checkDraw } from '../draw.mjs';

// Ranges.
assert.deepEqual(parseRange('bytes=0-99', 1000), { start: 0, end: 99 });
assert.deepEqual(parseRange('bytes=900-', 1000), { start: 900, end: 999 }, 'open-ended');
assert.deepEqual(parseRange('bytes=-100', 1000), { start: 900, end: 999 }, 'the last 100 bytes');
assert.deepEqual(parseRange('bytes=0-5000', 1000), { start: 0, end: 999 }, 'an end past the file is cut to it');
assert.equal(parseRange('bytes=2000-', 1000), null, 'a start past the end');
assert.equal(parseRange('bytes=5-1', 1000), null, 'backwards');
assert.equal(parseRange('items=0-1', 1000), null, 'not bytes');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kick-media-'));
const file = path.join(home, 'clip.mp4'), bytes = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
fs.writeFileSync(file, bytes);
fs.writeFileSync(path.join(home, 'notes.txt'), 'hi');
fs.mkdirSync(path.join(home, '.ssh')); fs.writeFileSync(path.join(home, '.ssh', 'key.mp4'), 'x');
const media = createMedia({ home });
try {
  const url = await media.offer(file);
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/v\/[a-f0-9]{32}\/clip\.mp4$/, 'served on 127.0.0.1 under a random address');
  assert.equal(await media.offer(file), url, 'the same file keeps its address');
  assert.equal(await media.offer('~/clip.mp4'), url, '~ is the home folder');
  let r = await fetch(url);
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'video/mp4'); assert.equal(r.headers.get('accept-ranges'), 'bytes');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), bytes, 'the whole file');
  r = await fetch(url, { headers: { Range: 'bytes=10-19' } });
  assert.equal(r.status, 206); assert.equal(r.headers.get('content-range'), 'bytes 10-19/1000');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), bytes.subarray(10, 20), 'a range, for seeking');
  r = await fetch(url, { headers: { Range: 'bytes=5000-' } });
  assert.equal(r.status, 416, 'a range past the end');
  r = await fetch(url.replace(/[a-f0-9]{32}/, '0'.repeat(32)));
  assert.equal(r.status, 404, 'a made-up address serves nothing');
  r = await fetch(url, { method: 'POST' });
  assert.equal(r.status, 404, 'only GET and HEAD');
  await assert.rejects(media.offer(path.join(home, 'notes.txt')), /isn't a video file/, 'only video files');
  await assert.rejects(media.offer(path.join(home, 'gone.mp4')), /no video at/);
  await assert.rejects(media.offer(path.join(home, '.ssh', 'key.mp4')), /Blocked for safety/, 'safety.mjs decides what can be read');
  await assert.rejects(media.offer('https://www.youtube.com/watch?v=abc'), /video page, not a video file/);
  assert.equal(await media.offer('https://example.com/a.mp4'), 'https://example.com/a.mp4', 'a direct link passes through');
} finally { media.close(); fs.rmSync(home, { recursive: true, force: true }); }

// The draw format: a video card needs its url.
assert.ok(CARDS.includes('video'), 'video is a card');
const check = (m) => checkDraw(DrawArgs.parse({ beats: [{ say: 'x', marks: [{ kind: 'video', ...m }] }] })).join(' ');
assert.equal(check({ url: '~/Videos/a.mp4', title: 'demo', loop: true }), '', 'a good video card');
assert.match(check({ title: 'demo' }), /needs url/);
const ink = fs.readFileSync(new URL('../../../kick/ink.js', import.meta.url), 'utf8');
assert.match(ink, /async video\(m\)/, 'the overlay draws video cards');
console.log('media tests: passed');
