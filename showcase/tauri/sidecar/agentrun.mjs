// One background agent, in its own process (forked by agents.mjs): a crash or a heavy task here never slows the chat.
// It talks to the sidecar over Node's IPC channel and exits when the sidecar goes away.
//
// in:  {t:'start', agent, model, content} {t:'reply', id, value} {t:'steer', text} {t:'allow', on}
// out: {t:'beat'} {t:'tick'} {t:'tool', name} {t:'ui', m} (an operator's {kind:'hands'} overlay message) {t:'turn', usage} {t:'plan', text} {t:'ask', id, question} {t:'ask_cancel', id}
//      {t:'creds', id} {t:'finish', result} {t:'end', ok, error?}
import { Agent } from '@kenkaiiii/gg-agent';
import { pointScale, registerRuntimeModels } from '@kenkaiiii/gg-core';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { ClaudeCodeAgent } from './claudecode.mjs';
import { CodexAgent } from './codex.mjs';
import { agentEvents } from './agentstream.mjs';
import { createTools, run as runFile } from './tools.mjs';
import { checkHyperframes } from './safety.mjs';
import { existsSync } from 'node:fs';
import { cp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { guardTools } from './loopguard.mjs';
import { agentSystem, checkFinish, steersAfterTurn, toolsFor } from './agents.mjs';

// stdout isn't the app's protocol here, but the sidecar only reads stderr from this process.
console.log = console.info = (...a) => console.error(...a);
const send = (m, done) => { try { if (process.connected) process.send(m, done); else done?.(); } catch { done?.(); } };
process.on('disconnect', () => process.exit(0));

let seq = 0;
// The HyperFrames CLI launcher its skills install (plugin-cli.mjs), started with this Node: no npx, no shell.
const HF_CLI = () => [path.join(os.homedir(), '.claude', 'skills'), path.join(os.homedir(), '.agents', 'skills')].map((d) => path.join(d, 'hyperframes', 'scripts', 'plugin-cli.mjs')).find((f) => existsSync(f)) ?? null;
const waiting = new Map();
// A question for the sidecar (a yes, credentials); null when the call is cut off.
function request(msg, signal) {
  return new Promise((resolve) => {
    const id = ++seq;
    waiting.set(id, resolve);
    send({ ...msg, id });
    signal?.addEventListener('abort', () => { if (waiting.delete(id)) { send({ t: 'ask_cancel', id }); resolve(null); } }, { once: true });
  });
}

let allow = true, agent = null, route = 'api', started = false;
const queued = [];
function steer(text) {
  const t = `(Message from the user while you work: ${text})`;
  // The API route takes it mid-run; Claude Code and Codex get it as the next turn.
  if (route === 'api' && agent?.running) agent.steer({ role: 'user', content: t });
  else queued.push(t);
}

process.on('message', (m) => {
  if (m?.t === 'start' && !started) { started = true; run(m).catch((e) => end(false, String(e?.message ?? e).slice(0, 300))); }
  else if (m?.t === 'reply') { const r = waiting.get(m.id); waiting.delete(m.id); r?.(m.value ?? null); }
  else if (m?.t === 'steer' && typeof m.text === 'string') steer(m.text.slice(0, 4000));
  else if (m?.t === 'allow') allow = !!m.on;
});

function end(ok, error) {
  clearInterval(beat);
  send({ t: 'end', ok, ...(error ? { error } : {}) }, () => process.exit(0));
}
const beat = setInterval(() => send({ t: 'beat' }), 15_000);
send({ t: 'beat' });

// Old tool results shrink once the run outgrows its budget; the brief and the latest turns stay whole.
const sizeOf = (c) => (typeof c === 'string' ? c.length : Array.isArray(c) ? c.reduce((n, p) => n + (p?.type === 'image' ? 6000 : String(p?.text ?? p?.content ?? '').length + JSON.stringify(p?.args ?? '').length), 0) : 0);
const msgSize = (m) => (m.role === 'tool' ? m.content.reduce((n, r) => n + sizeOf(r.content), 0) : sizeOf(m.content));
export function trimRun(msgs, budgetChars) {
  if (msgs.reduce((n, m) => n + msgSize(m), 0) <= budgetChars) return msgs;
  const keep = msgs.length - 12;
  const short = (c) => { const t = typeof c === 'string' ? c : (Array.isArray(c) ? c.map((p) => p?.text ?? '').join('') : ''); return t.length > 300 ? `${t.slice(0, 300)}\n…(trimmed to save space; read it again if you need it)` : t; };
  return msgs.map((m, i) => (m.role === 'tool' && i > 1 && i < keep ? { ...m, content: m.content.map((r) => ({ ...r, content: short(r.content) })) } : m));
}

async function run({ agent: a, model: md, content }) {
  allow = a.allow !== false;
  route = steersAfterTurn(md.route) ? md.route : 'api';
  let result = null;
  const { tools: all } = createTools({
    // The overlay hears an operator take the cursor (and where each step lands), as it does for the chat's own act_in_app.
    allowActions: () => allow, ui: (m) => { if (m?.kind === 'hands') send({ t: 'ui', m }); }, openUrl: () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: (ms) => new Date(ms).toLocaleString(),
    commitmentsText: () => '', userName: a.userName || 'The user', workdir: a.dir, own: a.dir, readOnly: () => a.readOnly ?? [], pointScale: () => pointScale(md.model ?? ''),
    // Its whole job is one request (nothing here starts a new one), so a yes covers one risky click, never the rest of the run.
    rememberAllow: false,
    ask: (opts, signal) => request({ t: 'ask', question: String(opts?.placeholder ?? '').slice(0, 300) }, signal).then((yes) => (yes ? 'yes' : null)),
    // web_search's side search runs on the same Anthropic sign-in as this agent; other providers use the keyless engines.
    sideSearch: async () => {
      if (md.provider !== 'anthropic') return null;
      if (route === 'claude-code') return { cc: md.cc, cwd: a.dir };
      const c = await request({ t: 'creds' });
      return c?.apiKey ? { apiKey: c.apiKey, baseUrl: md.baseUrl } : null;
    },
  });
  const tools = [
    ...guardTools(toolsFor(a.type, all)),
    // Makers can record narration in the user's own Kick voice (a video's voice-over): the main app speaks it.
    ...(a.type === 'maker' ? [{
      name: 'voiceover', description: "Record a voice-over in Kick' own voice (the one the user picked) and save it as a WAV in your folder, for a video's narration. text: everything to say, in order, as plain sentences (up to 8,000 characters; one call per scene is fine). file: where to save it, a path in your folder ending in .wav. Returns the file, its length, and when each phrase is said (measured from the recording; every word's times go in a .timing.json beside it). Slow (tens of seconds) and may use the user's voice credits, so record the final script, not drafts.",
      parameters: z.object({ text: z.string().min(1).max(8000), file: z.string().min(1).max(200) }),
      execute: async ({ text, file }, ctx) => {
        const r = await request({ t: 'voiceover', text, file }, ctx?.signal);
        if (!r) return 'Stopped.';
        if (r.error) throw new Error(r.error);
        const said = (r.phrases ?? []).map((q) => `${q.start.toFixed(2)}–${q.end.toFixed(2)} s: ${q.text}`).join('\n');
        return `Saved ${r.file} (${r.seconds} s). When each part is said, measured from the recording (every word's start and end are in ${r.timing}):\n${said}\nTime every caption and every on-screen cue from these times, never from word length.`;
      },
    }] : []),
    ...(a.type === 'maker' ? [{
      name: 'hyperframes', description: 'Run the HyperFrames CLI (what the HyperFrames skill writes as "npx hyperframes <command>"): args is the command and its arguments as a list, like ["render", "--output", "renders/explainer.mp4"]; in: the project folder, relative to your folder (like "video"); left out, your folder. No shell. Up to 20 minutes a command (render, transcribe); returns its output. Allowed: commands that build, check and render here; nothing that uploads, spends credits or opens windows.',
      parameters: z.object({ args: z.array(z.string().max(300)).min(1).max(40), in: z.string().max(200).optional() }),
      execute: async ({ args, in: sub }, ctx) => {
        const own = path.resolve(a.dir), cwd = path.resolve(own, sub || '.');
        if (cwd !== own && !cwd.startsWith(own + path.sep)) throw new Error('in: a folder inside your own.');
        if (!existsSync(cwd)) throw new Error(`There's no folder ${sub} yet (init makes it).`);
        const v = checkHyperframes(args, { own, home: os.homedir() });
        if (v.level !== 'safe') throw new Error(`Blocked for safety: ${v.reason}`);
        const cli = HF_CLI();
        if (!cli) throw new Error('HyperFrames isn\'t installed on this computer (its skills folder has no scripts/plugin-cli.mjs). Tell the user to run: npx hyperframes skills');
        send({ t: 'tool', name: 'hyperframes' });
        const r = await runFile(process.execPath, [cli, ...args], { cwd, timeout: 20 * 60_000, maxBuffer: 32 << 20, signal: ctx?.signal });
        const out = `${r.stdout}\n${r.stderr}`.trim(), tail = out.length > 8000 ? `…${out.slice(-8000)}` : out;
        if (r.err?.killed) throw new Error(`hyperframes ${args[0]} ran past 20 minutes and was stopped.\n${tail}`);
        if (r.err) throw new Error(`hyperframes ${args[0]} failed (exit ${r.err.code ?? '?'}):\n${tail || r.err.message}`);
        return tail || 'Done (no output).';
      },
    }] : []),
    ...(a.type === 'maker' ? [{
      name: 'look_at', description: 'See a picture in your folder (a PNG or JPG, like a frame hyperframes snapshot made): you get the image itself, to check how it looks. path: relative to your folder. Up to 4 MB.',
      parameters: z.object({ path: z.string().min(1).max(300) }),
      execute: async ({ path: rel }) => {
        const own = path.resolve(a.dir), file = path.resolve(own, rel), ext = path.extname(file).toLowerCase();
        if (!file.startsWith(own + path.sep)) throw new Error('Only pictures inside your own folder.');
        const type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }[ext];
        if (!type) throw new Error('A PNG, JPG or WebP picture.');
        const buf = await readFile(file).catch(() => { throw new Error(`There's no picture at ${rel}.`); });
        if (buf.length > 4 << 20) throw new Error('That picture is over 4 MB; snapshot a smaller one.');
        return { content: [{ type: 'text', text: rel }, { type: 'image', mediaType: type, data: buf.toString('base64') }] };
      },
    }] : []),
    // The motion kit (anime.js, Splitting, Vivus, Flubber, Rough.js, Zdog, css-doodle, pts, Three.js on the HyperFrames clock), kept
    // with the explainer-video skill: copied into a project so its scenes load it from lib/, with no network.
    ...(a.type === 'maker' ? [{
      name: 'motion_kit', description: 'Copy the motion kit into a HyperFrames project: lib/ (anime.js, Splitting, Vivus, Flubber, Rough.js, Zdog, css-doodle, pts, Three.js, plus hfk.js, hfk3d.js and hfk.css that tie them to the timeline) and templates/ (MOTION.md, the how-to, a starter index.html and scene templates: title, diagram, compare, list, 3d). in: the project folder, relative to your folder (like "video"). Run it once after init; read templates/MOTION.md before building scenes.',
      parameters: z.object({ in: z.string().min(1).max(200) }),
      execute: async ({ in: sub }) => {
        const own = path.resolve(a.dir), dest = path.resolve(own, sub);
        if (!dest.startsWith(own + path.sep)) throw new Error('in: a folder inside your own.');
        if (!existsSync(dest)) throw new Error(`There's no folder ${sub} yet (init makes it).`);
        const kit = path.join(os.homedir(), 'Kick', 'Skills', 'make-an-explainer-video', 'kit');
        if (!existsSync(path.join(kit, 'lib', 'hfk.js'))) throw new Error(`The motion kit isn't on this computer (${kit}). Build the scenes with GSAP alone.`);
        await cp(path.join(kit, 'lib'), path.join(dest, 'lib'), { recursive: true, force: true });
        await cp(path.join(kit, 'templates'), path.join(dest, 'templates'), { recursive: true, force: true });
        return `Copied the kit into ${sub}/lib and ${sub}/templates. Read ${sub}/templates/MOTION.md next.`;
      },
    }] : []),
    {
      name: 'plan', description: 'Say what you are doing now, in one short line (under 60 characters). It shows on your row in the corner of their screen. Call it at the start of each new stage.',
      parameters: z.object({ now: z.string().min(1).max(120) }),
      execute: async ({ now }) => { send({ t: 'plan', text: String(now).replace(/\s+/g, ' ').trim().slice(0, 60) }); return 'ok'; },
    },
    {
      name: 'finish', description: `Report the result, once, when the work is done (or can't be done). outcome: one plain sentence under 90 characters. report: what you found or did, plain text under 1,200 characters, answer first${a.returns === 'answer' ? ' (required: it is passed on to them)' : ' (optional)'}. place: the folder, file or http(s) web address you worked on, if any. files: what they should open, paths from your folder (files/…), each with a few words on what it is. needs_you: under 70 characters, only if they must do something. Then stop.`,
      parameters: z.object({ outcome: z.string(), report: z.string().optional(), place: z.string().optional(), files: z.array(z.object({ path: z.string(), what: z.string().optional() })).max(20).optional(), needs_you: z.string().optional() }),
      execute: async (args) => {
        const r = checkFinish(args, { dir: a.dir, deliverTo: a.deliverTo, returns: a.returns });
        if (r.error) throw new Error(r.error);
        result = r.result;
        send({ t: 'finish', result });
        return 'Saved: that is what they see. You are done; stop now and write nothing more.';
      },
    },
  ];
  if (md.modelInfo) registerRuntimeModels([md.modelInfo]);
  const ctl = new AbortController();
  const budget = (md.budget ?? 100_000) * 3.6;
  const common = {
    model: md.model, system: agentSystem(a.type, { dir: a.dir, userName: a.userName, deliverTo: a.deliverTo, returns: a.returns }), tools, maxTurns: a.maxTurns ?? 80,
    thinking: md.thinking ?? undefined, signal: ctl.signal, priorMessages: [], transformContext: (msgs) => trimRun(msgs, budget),
  };
  const Fake = process.env.KICK_FAKE_AGENT ? (await import(pathToFileURL(process.env.KICK_FAKE_AGENT).href)).default : null;
  if (Fake) agent = new Fake({ ...common, provider: md.provider });
  else if (route === 'claude-code') agent = new ClaudeCodeAgent({ ...common, executable: md.cc.executable, env: md.cc.env, cwd: a.dir });
  // Codex runs headless with our tools served to it over MCP (codex.mjs); md.codex is the CLI to run.
  // Types that make or move files (the Builder, Writer, Tidier) may let Codex write in their folder while actions are
  // allowed (checked again for every turn, so turning actions off mid-run reaches the next one); researchers and
  // operators stay read-only.
  else if (route === 'codex') agent = new CodexAgent({ ...common, codex: md.codex, cwd: a.dir, write: () => allow && (a.type === 'maker' || a.type === 'organizer') });
  else {
    agent = new Agent({
      ...common, provider: md.provider, maxTurnExtensions: 0, baseUrl: md.baseUrl, transportSessionId: a.id ? `kick-agent-${a.id}` : undefined,
      resolveCredentials: async () => {
        const c = await request({ t: 'creds' });
        if (!c?.apiKey) throw new Error(c?.error || 'No sign-in for this model.');
        return { apiKey: c.apiKey, ...(c.accountId !== undefined ? { accountId: c.accountId } : {}) };
      },
    });
  }

  let lastTick = 0, outOfTurns = false;
  const tick = () => { const n = Date.now(); if (n - lastTick > 5000) { lastTick = n; send({ t: 'tick' }); } };
  const once = async (input) => {
    for await (const e of agentEvents(agent.prompt(input))) {
      if (e.type === 'text_delta' || e.type === 'thinking_delta' || e.type === 'toolcall_delta') tick();
      else if (e.type === 'tool_call_start') send({ t: 'tool', name: e.name });
      else if (e.type === 'tool_call_end') tick();
      else if (e.type === 'server_tool_call') send({ t: 'tool', name: 'web_search' });
      else if (e.type === 'turn_end') { const u = e.usage ?? {}; send({ t: 'turn', usage: { in: (u.inputTokens ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0), out: u.outputTokens ?? 0 } }); }
      else if (e.type === 'max_turns') outOfTurns = true;
      else if (e.type === 'error') throw e.error;
    }
  };
  await once(content);
  // Claude Code and Codex have no mid-run steering: what was said meanwhile is the next turn.
  while (queued.length && !outOfTurns) await once(queued.splice(0).join('\n'));
  if (!result && !outOfTurns) await once('(You stopped without calling finish. Call finish now with what you made. If you couldn\'t make it, finish with an outcome that says so in plain words.)');
  if (result) return end(true);
  end(false, outOfTurns ? `Used all its ${common.maxTurns} turns` : 'Ended without a result');
}
