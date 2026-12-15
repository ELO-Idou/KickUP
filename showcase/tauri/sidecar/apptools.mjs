// Meta-MCP Builder runtime: declarative app tool specs executed deterministically through the hands helper.
// Generated tools default to readOnlyHint:false + requiresApproval:true until promoted in review, and the runtime
// enforces a hard-coded high-risk UI blocklist (with only cryptographically signed user overrides allowed).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { kickDir } from './datadir.mjs';

export const APPS_SUBDIR = 'Apps';
export const appsRoot = (env = process.env) => path.join(kickDir(env), APPS_SUBDIR);
export const appDirFor = (slug, env = process.env) => path.join(appsRoot(env), String(slug).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'app');
export const overrideKeyPath = (env = process.env) => path.join(kickDir(env), 'Data', 'apptool-overrides.key');

// High-risk UI verbs/labels: hard-coded in the runtime so an LLM manifest cannot simply mark them safe.
export const RISKY_TEXT = /(?:^|[^\p{L}])(delete|remove|erase|destroy|wipe|reset|deactivate|unsubscribe|pay|purchase|buy|checkout|check out|place (?:the |your )?order|confirm (?:payment|order|purchase|transfer)|send|submit|transfer|withdraw|uninstall|empty trash|discard|sign out|log out|logout|format|revoke|publish|post|approve|release|book|order|festschreiben|buchen|absenden|senden|löschen|loeschen|entfernen|bezahlen|kaufen|stornieren|freigeben|veröffentlichen|veroeffentlichen|supprimer|effacer|envoyer|payer|acheter|publier|eliminar|borrar|enviar|pagar|comprar|publicar|eliminare|cancellare|inviare|pagare|comprare|pubblicare|删除|刪除|削除|삭제|حذف|إرسال|ارسال)(?![\p{L}])/iu;
export const isRiskyLabel = (text) => RISKY_TEXT.test(String(text ?? ''));
export const isHighRiskText = isRiskyLabel;

// ---------- transforms (Tier 1 in the control-layer ladder) ----------
const TRANSFORMS = new Map();
export const registerTransform = (name, fn) => { if (!name || typeof fn !== 'function') throw new Error('registerTransform needs a name and function'); TRANSFORMS.set(name, fn); };
export const listTransforms = () => [...TRANSFORMS.keys()].sort();

const csvCell = (v) => {
  const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
registerTransform('json_to_csv', ({ columns, rows } = {}) => {
  if (!Array.isArray(rows)) throw new Error('json_to_csv needs an input.rows array.');
  const cols = Array.isArray(columns) && columns.length
    ? columns.map((c) => (typeof c === 'string' ? { key: c, label: c } : { key: String(c.key), label: String(c.label ?? c.key) }))
    : Object.keys(rows[0] ?? {}).map((key) => ({ key, label: key }));
  if (!cols.length) throw new Error('json_to_csv needs columns or at least one row.');
  const lines = [cols.map((c) => csvCell(c.label)).join(','), ...rows.map((r) => cols.map((c) => csvCell(r?.[c.key])).join(','))];
  return { content: `${lines.join('\r\n')}\r\n`, mediaType: 'text/csv; charset=utf-8' };
});

// ---------- spec normalization and validation ----------
export function normalizeTool(raw, { app = null } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Tool spec must be a JSON object.');
  const name = String(raw.name ?? '').trim();
  if (!/^[a-z][a-z0-9_-]{1,63}$/.test(name)) throw new Error('Tool name must be 2-64 lowercase letters, digits, _ or -.');
  const description = String(raw.description ?? '').trim();
  if (!description) throw new Error(`Tool ${name} needs a description.`);
  if (!Array.isArray(raw.steps) || !raw.steps.length) throw new Error(`Tool ${name} needs at least one step.`);
  const inputSchema = raw.inputSchema ?? { type: 'object', properties: {} };
  if (!inputSchema || typeof inputSchema !== 'object' || inputSchema.type !== 'object') throw new Error(`Tool ${name} inputSchema must be a JSON Schema object.`);
  const promoted = raw.review?.promoted === true;
  const approvalOff = promoted && raw.approval?.requiresApproval === false;
  const readOnlyHint = approvalOff && raw.annotations?.readOnlyHint === true;
  const annotations = {
    readOnlyHint,
    destructiveHint: promoted ? raw.annotations?.destructiveHint === true : false,
    ...(raw.annotations?.idempotentHint != null ? { idempotentHint: !!raw.annotations.idempotentHint } : {}),
    ...(raw.annotations?.openWorldHint != null ? { openWorldHint: !!raw.annotations.openWorldHint } : {}),
  };
  const appMeta = raw.app ?? app ?? null;
  const appTarget = appMeta ? `app:${appMeta.name ?? appMeta.id ?? appMeta}` : null;
  return {
    ...raw,
    app: appMeta,
    name,
    description,
    inputSchema,
    target: raw.target || appTarget || 'front',
    preconditions: Array.isArray(raw.preconditions) ? raw.preconditions : [],
    postconditions: Array.isArray(raw.postconditions) ? raw.postconditions : [],
    overrides: Array.isArray(raw.overrides) ? raw.overrides : [],
    annotations,
    requiresApproval: !approvalOff,
    review: { ...(raw.review ?? {}), promoted },
  };
}

export function loadToolsFromManifest(file) {
  const abs = path.resolve(file);
  const doc = JSON.parse(fs.readFileSync(abs, 'utf8'));
  const base = path.dirname(abs);
  const app = doc.app ?? null;
  const entries = Array.isArray(doc.tools) ? doc.tools : [doc];
  const tools = entries.map((entry) => {
    if (typeof entry === 'string') {
      const p = path.resolve(base, entry);
      const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
      return normalizeTool(raw, { app: raw.app ?? app });
    }
    return normalizeTool(entry, { app: entry.app ?? app });
  });
  return { file: abs, dir: base, app, name: app?.name || doc.name || app?.id || path.basename(base), tools };
}

export function checkInput(inputSchema, input, at = '$') {
  if (!inputSchema || typeof inputSchema !== 'object') return;
  const t = inputSchema.type;
  if (t === 'object' || inputSchema.properties) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error(`${at} must be an object.`);
    for (const key of inputSchema.required ?? []) if (!(key in input)) throw new Error(`${at}.${key} is required.`);
    for (const [key, schema] of Object.entries(inputSchema.properties ?? {})) {
      if (key in input) checkInput(schema, input[key], `${at}.${key}`);
    }
  } else if (t === 'array') {
    if (!Array.isArray(input)) throw new Error(`${at} must be an array.`);
    if (inputSchema.items) input.forEach((v, i) => checkInput(inputSchema.items, v, `${at}[${i}]`));
  } else if (t === 'string') {
    if (typeof input !== 'string') throw new Error(`${at} must be a string.`);
  } else if (t === 'number' || t === 'integer') {
    if (typeof input !== 'number' || !Number.isFinite(input) || (t === 'integer' && !Number.isInteger(input))) throw new Error(`${at} must be a ${t}.`);
  } else if (t === 'boolean') {
    if (typeof input !== 'boolean') throw new Error(`${at} must be a boolean.`);
  }
  if (Array.isArray(inputSchema.enum) && !inputSchema.enum.includes(input)) throw new Error(`${at} must be one of ${inputSchema.enum.join(', ')}.`);
}

// ---------- signed user overrides ----------
export function signOverride(toolName, label, { keyPath = overrideKeyPath(), env = process.env } = {}) {
  const kp = keyPath || overrideKeyPath(env);
  let key;
  try { key = fs.readFileSync(kp); } catch {
    key = randomBytes(32);
    fs.mkdirSync(path.dirname(kp), { recursive: true, mode: 0o700 });
    fs.writeFileSync(kp, key, { mode: 0o600 });
  }
  return createHmac('sha256', key).update(`${toolName}\0${String(label).trim().toLowerCase()}`).digest('hex');
}
export function hasValidOverride(tool, label, { env = process.env, keyPath } = {}) {
  const norm = String(label ?? '').trim().toLowerCase();
  if (!norm) return false;
  let key;
  try { key = fs.readFileSync(keyPath || overrideKeyPath(env)); } catch { return false; }
  for (const o of tool.overrides ?? []) {
    if (String(o?.label ?? '').trim().toLowerCase() !== norm || typeof o?.signature !== 'string') continue;
    const want = createHmac('sha256', key).update(`${tool.name}\0${norm}`).digest();
    try {
      const got = Buffer.from(o.signature, 'hex');
      if (got.length === want.length && timingSafeEqual(got, want)) return true;
    } catch { /* malformed signature */ }
  }
  return false;
}

const stepTargetTexts = (step) => {
  const sel = step?.selector ?? {};
  const out = [sel.name, sel.label, step?.option, step?.button, step?.do === 'click_text' ? step?.text : null].filter((v) => typeof v === 'string' && v.trim());
  return out;
};
export function checkToolSafety(tool, { env = process.env, keyPath } = {}) {
  for (const [i, step] of tool.steps.entries()) {
    for (const label of stepTargetTexts(step)) {
      if (isHighRiskText(label) && !hasValidOverride(tool, label, { env, keyPath })) {
        throw new Error(`Blocked for safety: step ${i + 1} targets high-risk UI "${label}". A signed user override is required.`);
      }
    }
  }
}

// ---------- hands helper bridge (same protocol as tools.mjs) ----------
const clip = (s, n) => String(s ?? '').slice(0, n);
export function runHands(helper, args, { input, timeoutMs = 60_000, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    if (!helper) return reject(new Error('This tool needs the Kick hands helper (KICK_HANDS is not set).'));
    const useNode = /\.mjs$/i.test(helper);
    const cmd = useNode ? process.execPath : helper;
    const argv = useNode ? [helper, ...args] : args;
    const child = spawn(cmd, argv, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '', done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); fn(v); };
    const timer = setTimeout(() => { try { child.kill(); } catch {} finish(reject, new Error(`hands helper timed out after ${timeoutMs} ms`)); }, timeoutMs);
    child.on('error', (e) => finish(reject, e));
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    if (input !== undefined) child.stdin.end(String(input)); else child.stdin.end();
    child.on('close', (code) => {
      let res;
      try { res = JSON.parse(out.trim().split('\n').pop() || '{}'); } catch {
        return finish(reject, new Error(`hands helper failed: ${clip(err.trim(), 240) || `exit ${code}`}`));
      }
      if (res.ok === false && !res.cancelled) return finish(reject, Object.assign(new Error(res.error || 'hands helper failed'), Array.isArray(res.done) ? { done: res.done } : {}));
      finish(resolve, res);
    });
  });
}
const targetPlan = (target, steps) => {
  const t = String(target || 'front');
  if (/^window:(\d+)$/.test(t)) return { window: Number(t.slice(7)), steps };
  if (/^app:(.+)$/.test(t)) return { app: t.slice(4), steps };
  return { steps };
};

// ---------- templates and selectors ----------
const lookup = (ctx, expr) => {
  let v = ctx;
  for (const part of String(expr).trim().split('.')) {
    if (v == null) return undefined;
    v = v[part];
  }
  return v;
};
export function resolveTemplates(value, ctx) {
  if (typeof value === 'string') {
    const whole = /^\{\{\s*([^}]+?)\s*\}\}$/.exec(value);
    if (whole) return lookup(ctx, whole[1]);
    return value.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, expr) => {
      const v = lookup(ctx, expr);
      return v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => resolveTemplates(v, ctx));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveTemplates(v, ctx)]));
  return value;
}
export function findNodes(scan, selector = {}, { includeOffscreen = false } = {}) {
  const sel = selector || {};
  const name = (sel.name ?? sel.label ?? '').trim().toLowerCase();
  return (Array.isArray(scan?.nodes) ? scan.nodes : []).filter((n) => {
    if (sel.automationId && n.automationId !== sel.automationId) return false;
    if (sel.role && String(n.role).toLowerCase() !== String(sel.role).toLowerCase()) return false;
    if (sel.className && n.className !== sel.className) return false;
    if (sel.frameworkId && n.frameworkId !== sel.frameworkId) return false;
    if (name && String(n.label ?? n.name ?? '').trim().toLowerCase() !== name) return false;
    if (sel.parentPathContains && !String(n.parentPath ?? '').includes(sel.parentPathContains)) return false;
    if (sel.enabled !== false && n.enabled === false) return false;
    if (sel.offscreen !== true && !includeOffscreen && n.offscreen === true) return false;
    return true;
  });
}
export function findOne(scan, selector, what = 'element') {
  if (!selector || typeof selector !== 'object') throw new Error(`${what}: missing selector.`);
  const hits = findNodes(scan, selector);
  if (!hits.length) throw new Error(`${what}: no control matched ${JSON.stringify(selector)}.`);
  if (hits.length > 1) throw new Error(`${what}: ${hits.length} controls matched ${JSON.stringify(selector)}; add automationId or parentPathContains.`);
  return hits[0];
}

const scanOf = async (run, target) => run(['scan', '--target', target, '--max-nodes', '1500', '--max-depth', '14']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function scanText(scan) {
  const parts = [];
  if (Array.isArray(scan?.texts)) parts.push(...scan.texts.map(String));
  for (const n of scan?.nodes ?? []) {
    if (typeof n.label === 'string' && n.label.trim()) parts.push(n.label);
    if (typeof n.value === 'string' && n.value.trim()) parts.push(n.value);
  }
  return parts.join('\n');
}

async function waitFor(fn, { timeoutMs = 5000, intervalMs = 150, label = 'condition' } = {}) {
  const end = Date.now() + Math.max(0, timeoutMs);
  let lastErr;
  for (;;) {
    try { return await fn(); } catch (e) { lastErr = e; }
    if (Date.now() >= end) throw new Error(`${label} not met within ${timeoutMs} ms: ${lastErr?.message ?? lastErr}`);
    await sleep(intervalMs);
  }
}

async function conditionMet(cond, { run, target, tool, env, keyPath }) {
  const c = cond || {};
  const kind = c.kind ?? (c.selector ? 'element' : c.contains != null ? 'text' : c.appContains != null || c.titleContains != null ? 'window' : c.notElevated ? 'not_elevated' : null);
  const scan = await scanOf(run, c.target || target);
  if (kind === 'window') {
    if (c.appContains && !String(scan.window?.app ?? '').toLowerCase().includes(String(c.appContains).toLowerCase())) throw new Error(`window app does not contain "${c.appContains}" (got "${scan.window?.app ?? ''}")`);
    if (c.titleContains && !String(scan.window?.title ?? '').toLowerCase().includes(String(c.titleContains).toLowerCase())) throw new Error(`window title does not contain "${c.titleContains}" (got "${scan.window?.title ?? ''}")`);
    return scan;
  }
  if (kind === 'not_elevated' || cond.notElevated) {
    if (scan.process?.elevatedAboveMe || scan.warning) throw new Error(scan.warning || 'target app is elevated above the helper');
    return scan;
  }
  if (kind === 'element' || kind === 'element_exists') {
    const present = c.present !== false;
    const matches = findNodes(scan, c.selector);
    if (present && !matches.length) throw new Error(`no control matched ${JSON.stringify(c.selector)}`);
    if (!present && matches.length) throw new Error(`unexpected control matched ${JSON.stringify(c.selector)}`);
    return scan;
  }
  if (kind === 'text') {
    const text = String(c.contains ?? '');
    const hay = scanText(scan);
    const has = c.regex ? new RegExp(text, 'iu').test(hay) : hay.toLowerCase().includes(text.toLowerCase());
    if (!has) throw new Error(`text "${text}" not found`);
    return scan;
  }
  throw new Error(`Unsupported condition kind: ${kind ?? JSON.stringify(c)}`);
}

function safeWorkspacePath(workspace, rel) {
  const root = path.resolve(workspace);
  const dest = path.resolve(root, String(rel || 'output.dat'));
  if (dest !== root && !dest.startsWith(root + path.sep)) throw new Error(`generate_file output must stay inside ${root}`);
  return dest;
}

async function runGenerateFile(step, ctx, { workspace, files, results }) {
  const transformName = String(step.transform ?? '').trim();
  const fn = TRANSFORMS.get(transformName);
  if (!fn) throw new Error(`Unknown transform "${transformName}". Available: ${listTransforms().join(', ')}`);
  const data = fn(step.input ?? {});
  const content = typeof data === 'string' ? data : data?.content;
  if (content == null) throw new Error(`Transform "${transformName}" returned no content.`);
  const key = String(step.as || step.id || 'file');
  const rel = String(step.path || step.output || `${key}.${transformName === 'json_to_csv' ? 'csv' : 'dat'}`);
  const dest = safeWorkspacePath(workspace, rel);
  await fsp.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
  await fsp.writeFile(dest, content, { mode: 0o600 });
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content));
  const result = { do: 'generate_file', transform: transformName, path: dest, bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex') };
  files[key] = dest;
  results.push(result);
  return result;
}

const actStepFor = (what, step, node, value) => {
  const sel = step.selector ?? {};
  const label = node?.label || sel.name || sel.label || '';
  if (what === 'click' || what === 'invoke') {
    if (sel.automationId) return { do: 'click', automation_id: sel.automationId };
    if (label) return { do: 'click_text', text: label };
    throw new Error(`${what}: selector needs automationId or name.`);
  }
  if (what === 'set_value' || what === 'fill') {
    if (sel.automationId) return { do: 'set', automation_id: sel.automationId, text: value };
    if (label) return { do: 'fill', field: label, text: value };
    throw new Error(`${what}: selector needs automationId or name.`);
  }
  if (what === 'choose') {
    if (sel.automationId) return { do: 'choose', automation_id: sel.automationId, option: step.option };
    if (label) return { do: 'choose', field: label, option: step.option };
    throw new Error('choose: selector needs automationId or name.');
  }
  if (what === 'focus') {
    if (sel.automationId) return { do: 'focus', automation_id: sel.automationId };
    if (label) return { do: 'focus', field: label };
    throw new Error('focus: selector needs automationId or name.');
  }
  throw new Error(`Unsupported action ${what}`);
};

/** Run a normalized tool spec. `approved: true` is passed by the MCP wrapper after its client-side approval gate. */
export async function runTool(tool, input = {}, opts = {}) {
  const env = opts.env ?? process.env;
  const hands = opts.hands ?? env.KICK_HANDS ?? '';
  const run = opts.run ?? ((args, o = {}) => runHands(hands, args, { env, ...o }));
  const keyPath = opts.keyPath;
  if (tool.requiresApproval && opts.approved !== true) throw new Error(`Approval required for ${tool.name}.`);
  checkInput(tool.inputSchema, input);
  checkToolSafety(tool, { env, keyPath });
  const target = opts.target || tool.target || 'front';
  const appDir = opts.appDir || (opts.manifestPath ? path.dirname(path.resolve(opts.manifestPath)) : appDirFor(tool.app?.id ?? 'app', env));
  const workspace = path.join(appDir, 'workspace', tool.name);
  const files = {};
  const ctx = { ...input, input, vars: input, files };
  const results = [];
  for (const pre of tool.preconditions) {
    const cond = resolveTemplates(pre, ctx);
    await conditionMet(cond, { run, target: cond.target || target, tool, env, keyPath });
  }
  for (const [i, rawStep] of tool.steps.entries()) {
    const step = resolveTemplates(rawStep, ctx);
    const what = step.do;
    if (what === 'generate_file' || what === 'transform') {
      await runGenerateFile(step, ctx, { workspace, files, results });
      continue;
    }
    if (what === 'wait') {
      await sleep(Math.min(5000, Math.max(0, Number(step.seconds ?? 0.5) * 1000)));
      results.push({ do: 'wait', seconds: Number(step.seconds ?? 0.5) });
      continue;
    }
    if (what === 'wait_for') {
      const sel = step.selector;
      let node;
      await waitFor(async () => {
        const scan = await scanOf(run, step.target || target);
        const hits = findNodes(scan, sel);
        if (!hits.length) throw new Error(`waiting for ${JSON.stringify(sel)}`);
        if (hits.length > 1) throw new Error(`${hits.length} controls matched ${JSON.stringify(sel)}; add automationId or parentPathContains`);
        node = hits[0];
        return node;
      }, { timeoutMs: Number(step.timeoutMs ?? 5000), label: `step ${i + 1} wait_for` });
      results.push({ do: 'wait_for', target: node.label || sel.name || sel.automationId || '' });
      continue;
    }
    if (what === 'click_text') {
      const text = String(step.text ?? '');
      if (!text) throw new Error(`Step ${i + 1}: click_text needs text.`);
      if (isHighRiskText(text) && !hasValidOverride(tool, text, { env, keyPath })) {
        throw new Error(`Blocked for safety: step ${i + 1} targets high-risk UI "${text}". A signed user override is required.`);
      }
      const res = await run(['act', '-'], { input: JSON.stringify(targetPlan(step.target || target, [{ do: 'click_text', text }])) });
      results.push({ do: 'click_text', text, result: res.done ?? [] });
      continue;
    }
    if (['click', 'invoke', 'set_value', 'fill', 'choose', 'focus'].includes(what)) {
      const scan = await scanOf(run, step.target || target);
      const selector = step.selector ?? (step.field ? { name: step.field } : null);
      const node = findOne(scan, selector, `step ${i + 1} ${what}`);
      if (isHighRiskText(node.label) && !hasValidOverride(tool, node.label, { env, keyPath })) {
        throw new Error(`Blocked for safety: step ${i + 1} targets high-risk UI "${node.label}". A signed user override is required.`);
      }
      let value;
      if (what === 'set_value' || what === 'fill') value = String(step.value ?? step.text ?? '');
      if (what === 'choose') { if (!step.option) throw new Error(`Step ${i + 1}: choose needs option.`); if (isHighRiskText(step.option) && !hasValidOverride(tool, step.option, { env, keyPath })) throw new Error(`Blocked for safety: step ${i + 1} chooses high-risk option "${step.option}". A signed user override is required.`); }
      if (what === 'choose' && step.selector && !step.selector.automationId && !step.selector.name && !step.selector.label) {
        // selector may be absent; use node label/field fallback if provided
      }
      const actStep = actStepFor(what, step, node, value);
      const res = await run(['act', '-'], { input: JSON.stringify(targetPlan(step.target || target, [actStep])) });
      results.push({ do: what, target: node.label || node.automationId || selector?.name || '', result: res.done ?? [] });
      continue;
    }
    throw new Error(`Step ${i + 1}: unsupported action ${JSON.stringify(what)}`);
  }
  for (const post of tool.postconditions) {
    const cond = resolveTemplates(post, ctx);
    await waitFor(() => conditionMet(cond, { run, target: cond.target || target, tool, env, keyPath }), { timeoutMs: Number(cond.timeoutMs ?? 5000), label: 'postcondition' });
  }
  return { ok: true, tool: tool.name, results, files };
}
