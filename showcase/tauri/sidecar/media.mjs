// Videos for the overlay's video cards (ink.js): a file on this computer is served to the overlay over a small HTTP
// server on 127.0.0.1, one random address per file, so the page can stream and seek it (range requests) without the
// shell opening up the whole disk. Only video files that safety.mjs lets Kick read are offered, each under a fresh
// unguessable token; everything else is a 404. A web link (https) is passed through as it is.
import { randomBytes } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { BLOCK, checkRead } from './safety.mjs';

export const VIDEO_TYPES = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.ogv': 'video/ogg' };
const MAX_FILES = 40;

/** A "bytes=a-b" header for a file of `size` bytes → { start, end } (inclusive), or null when it can't be served. */
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? '').trim());
  if (!m || (!m[1] && !m[2]) || size <= 0) return null;
  let start, end;
  if (!m[1]) { start = Math.max(0, size - Number(m[2])); end = size - 1; } // the last n bytes
  else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
  return start <= end && start < size ? { start, end } : null;
}

/** The media server. home: the home folder (for safety's checks). Returns { offer(src) → url, close() }. */
export function createMedia({ home = os.homedir() } = {}) {
  const files = new Map(); // token → absolute path
  let server = null, port = 0;
  const start = () => (server ? Promise.resolve() : new Promise((resolve, reject) => {
    server = http.createServer((req, res) => {
      const token = /^\/v\/([a-f0-9]{32})(?:\/|$)/.exec(req.url ?? '')?.[1], file = token && files.get(token);
      res.setHeader('Access-Control-Allow-Origin', '*'); // the card paints frames into a canvas it saves as a picture
      if (!file || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(404).end(); return; }
      let size;
      try { size = statSync(file).size; } catch { res.writeHead(404).end(); return; }
      const type = VIDEO_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      const r = req.headers.range ? parseRange(req.headers.range, size) : null;
      if (req.headers.range && !r) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end(); return; }
      const { start: a, end: b } = r ?? { start: 0, end: size - 1 };
      res.writeHead(r ? 206 : 200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1, ...(r ? { 'Content-Range': `bytes ${a}-${b}/${size}` } : {}) });
      if (req.method === 'HEAD' || size === 0) { res.end(); return; }
      createReadStream(file, { start: a, end: b }).on('error', () => res.destroy()).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { port = server.address().port; server.unref?.(); resolve(); });
  }));
  return {
    /** A video for a card: a web link as it is, or a file here (~ allowed) → its address on the media server.
     *  Throws a sentence for the model when it can't be played. */
    async offer(src) {
      const s = String(src ?? '').trim();
      if (/^https?:\/\//i.test(s)) {
        if (/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be|vimeo\.com)\//i.test(s)) throw new Error('That is a video page, not a video file: a card plays a file (mp4, webm, mov) or a direct link to one.');
        return s;
      }
      const abs = path.resolve(s.startsWith('~') ? path.join(home, s.slice(1)) : s);
      if (!VIDEO_TYPES[path.extname(abs).toLowerCase()]) throw new Error(`${s} isn't a video file a card can play (mp4, m4v, webm, mov or ogv).`);
      const v = checkRead(abs, home);
      if (v.level === BLOCK) throw new Error(`Blocked for safety: ${v.reason}`);
      let st;
      try { st = statSync(abs); } catch { throw new Error(`There's no video at ${s}.`); }
      if (!st.isFile()) throw new Error(`${s} is a folder, not a video.`);
      await start();
      for (const [t, f] of files) if (f === abs) return `http://127.0.0.1:${port}/v/${t}/${encodeURIComponent(path.basename(abs))}`;
      const token = randomBytes(16).toString('hex');
      files.set(token, abs);
      if (files.size > MAX_FILES) files.delete(files.keys().next().value);
      return `http://127.0.0.1:${port}/v/${token}/${encodeURIComponent(path.basename(abs))}`;
    },
    close() { files.clear(); server?.close(); server = null; },
  };
}
