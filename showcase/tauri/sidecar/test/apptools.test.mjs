// Meta-MCP Builder Phase 0 runtime: a declarative tool spec runs deterministically through a fake hands helper
// (scan → generate_file → UIA steps → postconditions), generated tools default to approval-required, the hard-coded
// risky-label blocklist is enforced (with signed user overrides), and the thin MCP v2 stdio wrapper serves the tool.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kick-apptools-test-'));
process.env.HOME = TMP;
process.env.USERPROFILE = TMP;
process.env.KICK_DATA_DIR = path.join(TMP, 'data');
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));

const here = path.dirname(fileURLToPath(import.meta.url));
const example = path.join(here, '..', 'examples', 'winworker', 'create-draft-offer.tool.json');
const testAppDir = path.join(TMP, 'app');
const testManifest = path.join(testAppDir, 'manifest.json');
fs.mkdirSync(testAppDir, { recursive: true });
fs.copyFileSync(example, testManifest);
const callsLog = path.join(TMP, 'calls.jsonl');
const stateFile = path.join(TMP, 'state.json');
const fakeHands = path.join(TMP, 'hands.mjs');
const WINDOW = { id: 42, app: 'WinWorker', title: 'WinWorker', bounds: [0, 0, 1200, 800] };
const PROCESS = { pid: 100, exe: 'winworker', exePath: 'C:\\Program Files\\WinWorker\\winworker.exe', elevated: false, elevatedAboveMe: false };
const node = (id, role, label, extra = {}) => ({
  id, role, label, automationId: extra.automationId ?? `ctrl${id}`, className: extra.className ?? 'WinForms.Control',
  frameworkId: 'WinForms', parentPath: extra.parentPath ?? 'window "WinWorker"', bounds: [10, 10 + id, 120, 24], enabled: true,
  offscreen: false, patterns: extra.patterns ?? ['invoke'], ...extra,
});
const initialState = () => ({
  window: WINDOW, process: PROCESS, windows: [WINDOW], truncated: false,
  nodes: [node(1, 'button', 'New Offer')], texts: ['WinWorker'], elsewhere: [],
});
fs.writeFileSync(stateFile, JSON.stringify(initialState()));

fs.writeFileSync(fakeHands, `import fs from 'node:fs';
const args = process.argv.slice(2);
const log = ${JSON.stringify(callsLog)}, statePath = ${JSON.stringify(stateFile)};
const read = () => JSON.parse(fs.readFileSync(statePath, 'utf8'));
const write = (s) => fs.writeFileSync(statePath, JSON.stringify(s));
const fail = (msg) => { console.log(JSON.stringify({ ok: false, error: msg })); process.exit(0); };
const node = (id, role, label, extra = {}) => ({ id, role, label, automationId: extra.automationId ?? ('ctrl' + id), className: extra.className ?? 'WinForms.Control', frameworkId: 'WinForms', parentPath: extra.parentPath ?? 'window "WinWorker"', bounds: [10, 10 + id, 120, 24], enabled: true, offscreen: false, patterns: extra.patterns ?? ['invoke'], ...extra });
if (args[0] === 'scan') {
  fs.appendFileSync(log, JSON.stringify({ cmd: 'scan', args }) + '\\n');
  console.log(JSON.stringify({ ok: true, ...read() }));
  process.exit(0);
}
if (args[0] !== 'act') fail('unknown command ' + args[0]);
const plan = JSON.parse(fs.readFileSync(0, 'utf8'));
fs.appendFileSync(log, JSON.stringify({ cmd: 'act', plan }) + '\\n');
const s = read();
const find = (step) => {
  if (step.automation_id) return s.nodes.find((n) => n.automationId === step.automation_id);
  const label = step.field ?? step.text;
  return s.nodes.find((n) => n.label === label);
};
const clickNode = (n) => {
  if (!n) return false;
  if (n.label === 'New Offer') {
    s.nodes = [node(2, 'text field', 'Customer', { patterns: ['value'] }), node(3, 'dropdown', 'Currency', { patterns: ['expand'] }), node(4, 'text field', 'Notes', { patterns: ['value'] }), node(5, 'button', 'Import positions')];
    s.texts = ['New Offer'];
  } else if (n.label === 'Import positions') {
    s.nodes = [node(6, 'text field', 'File name', { patterns: ['value'] }), node(7, 'button', 'Open')];
    s.texts = ['Import positions'];
  } else if (n.label === 'Open') {
    s.nodes = [node(8, 'button', 'Save Draft'), node(9, 'button', 'Senden')];
    s.texts = ['Imported offer positions'];
  } else if (n.label === 'Save Draft') {
    s.texts = ['Draft offer created'];
  } else if (n.label === 'Senden') {
    s.texts = ['Offer sent'];
  } else return false;
  return true;
};
const done = [];
for (const step of plan.steps) {
  if (step.do === 'click_text') {
    const n = s.nodes.find((x) => x.label === step.text);
    if (!n || !clickNode(n)) fail('no clickable text ' + step.text);
    done.push('clicked "' + n.label + '"');
  } else if (step.do === 'click') {
    const n = find(step);
    if (!n || !clickNode(n)) fail('no control ' + step.automation_id);
    done.push('clicked "' + n.label + '"');
  } else if (step.do === 'fill' || step.do === 'set') {
    const n = find(step);
    if (!n) fail('no field ' + (step.field ?? step.automation_id));
    n.value = step.text;
    done.push('set ' + n.label);
  } else if (step.do === 'choose') {
    const n = find(step);
    if (!n) fail('no dropdown ' + (step.field ?? step.automation_id));
    n.value = step.option;
    done.push('chose ' + step.option);
  } else fail('unsupported step ' + step.do);
}
write(s);
console.log(JSON.stringify({ ok: true, done, window: s.window }));
`);

const { loadToolsFromManifest, runTool, normalizeTool, isRiskyLabel, signOverride, appsRoot, overrideKeyPath } = await import('../apptools.mjs');
const loaded = loadToolsFromManifest(testManifest);
const tool = loaded.tools[0];
const calls = () => fs.existsSync(callsLog) ? fs.readFileSync(callsLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
const reset = (s = initialState()) => { fs.writeFileSync(stateFile, JSON.stringify(s)); fs.writeFileSync(callsLog, ''); };
const input = {
  customer: 'Acme GmbH', currency: 'EUR', notes: 'Phase 0 test',
  positions: [
    { sku: 'A-1', description: 'Heat pump, 8 kW', quantity: 2, unitPrice: 4500.5 },
    { sku: 'B-2', description: 'Installation "standard"', quantity: 1, unitPrice: 1200 },
  ],
};
const handsEnv = { KICK_HANDS: fakeHands, KICK_DATA_DIR: process.env.KICK_DATA_DIR };
const runOpts = { env: handsEnv, approved: true };

// Spec loading and safety defaults.
assert.equal(loaded.name, 'WinWorker');
assert.equal(tool.name, 'create_draft_offer');
assert.equal(tool.annotations.readOnlyHint, false);
assert.equal(tool.requiresApproval, true);
const promoted = normalizeTool({
  name: 'list_offers', description: 'List offers', steps: [{ do: 'wait', seconds: 0 }],
  review: { promoted: true }, approval: { requiresApproval: false }, annotations: { readOnlyHint: true },
});
assert.equal(promoted.annotations.readOnlyHint, true);
assert.equal(promoted.requiresApproval, false);
assert.equal(normalizeTool({ name: 'draft2', description: 'Draft', steps: [{ do: 'wait', seconds: 0 }], review: { promoted: true }, annotations: { readOnlyHint: true } }).annotations.readOnlyHint, false, 'promotion alone does not bypass approval');

// The whole vertical slice: scan preconditions → generate_file → UI steps → postcondition, all through fake hands.
reset();
const result = await runTool(tool, input, { ...runOpts, appDir: path.join(TMP, 'app') });
assert.equal(result.ok, true);
assert.equal(result.results.filter((r) => r.do === 'generate_file').length, 1);
const csvPath = result.files.positionsCsv;
assert.ok(fs.existsSync(csvPath), 'generated CSV exists');
assert.match(csvPath.replaceAll('\\', '/'), /workspace\/create_draft_offer\/offer-positions\.csv$/);
const csv = fs.readFileSync(csvPath, 'utf8');
assert.match(csv, /^sku,description,quantity,unit_price\r\nA-1,"Heat pump, 8 kW",2,4500\.5\r\nB-2,"Installation ""standard""",1,1200\r\n$/);
const allCalls = calls();
assert.ok(allCalls.filter((c) => c.cmd === 'scan').length >= 4, 'scans used for preconditions, actions, and postcondition');
assert.ok(allCalls.some((c) => c.cmd === 'scan' && c.args.includes('app:WinWorker')));
const actPlans = allCalls.filter((c) => c.cmd === 'act').map((c) => c.plan);
assert.ok(actPlans.some((p) => p.app === 'WinWorker' && p.steps[0]?.do === 'fill' && p.steps[0].field === 'File name' && p.steps[0].text === csvPath), 'generated file path flows into the UIA import step');
assert.ok(actPlans.some((p) => p.steps[0]?.do === 'choose' && p.steps[0].option === 'EUR'));
assert.ok(!actPlans.some((p) => p.steps.some((s) => /click_at/.test(s.do))), 'no coordinate fallback used');
assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).texts[0], 'Draft offer created');

// Automation-id selector is passed to hands as automation_id (preferred over label text).
reset();
const byId = normalizeTool({
  name: 'new_offer_by_id', description: 'Click New Offer by automation id', target: 'app:WinWorker',
  steps: [{ do: 'click', selector: { automationId: 'ctrl1' } }],
});
await runTool(byId, {}, runOpts);
const idAct = calls().find((c) => c.cmd === 'act').plan.steps[0];
assert.deepEqual(idAct, { do: 'click', automation_id: 'ctrl1' });

// Approval is required unless the host marks the call approved.
reset();
await assert.rejects(runTool(tool, input, { env: handsEnv, appDir: path.join(TMP, 'app') }), /Approval required/);
assert.equal(calls().length, 0);

// Hard-coded risky-label blocklist (Senden, Festschreiben, Buchen, Löschen, Delete, Pay) blocks before any act call.
for (const label of ['Senden', 'Festschreiben', 'Buchen', 'Löschen', 'Delete', 'Pay']) {
  assert.equal(isRiskyLabel(label), true, `${label} is high-risk`);
  reset();
  fs.writeFileSync(stateFile, JSON.stringify({ ...initialState(), nodes: [{ ...node(1, 'button', label), automationId: 'ctrl1' }] }));
  const risky = normalizeTool({ name: 'risky_action', description: 'Risky action', target: 'app:WinWorker', steps: [{ do: 'click', selector: { name: label } }] });
  await assert.rejects(runTool(risky, {}, runOpts), /Blocked for safety.*high-risk UI/, label);
  assert.ok(!calls().some((c) => c.cmd === 'act'), `${label}: no UI action reached hands`);
}
assert.equal(isRiskyLabel('Save Draft'), false, 'Save Draft is a write (needs approval) but not blocked as destructive');

// A signed user override is verified with the local key; an unsigned/forged one is refused.
reset();
fs.writeFileSync(stateFile, JSON.stringify({ ...initialState(), nodes: [{ ...node(1, 'button', 'Senden'), automationId: 'ctrl1' }] }));
const overridable = normalizeTool({ name: 'send_offer', description: 'Send offer', target: 'app:WinWorker', steps: [{ do: 'click', selector: { name: 'Senden' } }] });
overridable.overrides = [{ label: 'Senden', signature: '00'.repeat(32) }];
await assert.rejects(runTool(overridable, {}, runOpts), /Blocked for safety/);
const sig = signOverride(overridable.name, 'Senden');
assert.ok(fs.existsSync(overrideKeyPath(process.env)), 'override key created privately');
overridable.overrides = [{ label: 'Senden', signature: sig }];
const sent = await runTool(overridable, {}, runOpts);
assert.equal(sent.ok, true);
assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).texts[0], 'Offer sent');

// Elevated target is caught by the not_elevated precondition with the scan warning.
reset({ ...initialState(), process: { ...PROCESS, elevated: true, elevatedAboveMe: true }, warning: 'WinWorker is running as administrator, but Kick\'s helper is not elevated.' });
await assert.rejects(runTool(tool, input, { ...runOpts, appDir: path.join(TMP, 'app') }), /running as administrator/);
assert.ok(!calls().some((c) => c.cmd === 'act'));

// Input schema validation.
let bad = 0; try { await runTool(tool, { customer: 'Acme' }, { ...runOpts, appDir: path.join(TMP, 'app') }); } catch (e) { bad = /positions is required/.test(e.message) ? 1 : 0; }
assert.equal(bad, 1, 'missing required input is rejected before acting');

// Thin MCP v2 stdio wrapper: listTools + callTool through @modelcontextprotocol/client.
reset();
const { Client } = await import('@modelcontextprotocol/client');
const { StdioClientTransport } = await import('@modelcontextprotocol/client/stdio');
const serverScript = path.join(here, '..', 'app-mcp-server.mjs');
const client = new Client({ name: 'kick-apptools-test', version: '1.0.0' });
const transport = new StdioClientTransport({
  command: process.execPath, args: [serverScript, '--manifest', testManifest], stderr: 'pipe',
  env: { ...process.env, KICK_HANDS: fakeHands, KICK_DATA_DIR: process.env.KICK_DATA_DIR },
});
try {
  await client.connect(transport);
  const list = await client.listTools();
  assert.equal(list.tools.length, 1);
  assert.equal(list.tools[0].name, 'create_draft_offer');
  assert.equal(list.tools[0].annotations.readOnlyHint, false);
  assert.equal(list.tools[0].annotations.destructiveHint, false);
  assert.equal(list.tools[0]._meta['kick/requiresApproval'], true);
  assert.match(JSON.stringify(list.tools[0].inputSchema), /positions/);
  const called = await client.callTool({ name: 'create_draft_offer', arguments: input });
  assert.notEqual(called.isError, true, JSON.stringify(called));
  const out = JSON.parse(called.content[0].text);
  assert.equal(out.ok, true);
  assert.equal(out.tool, 'create_draft_offer');
  assert.ok(out.files.positionsCsv && fs.existsSync(out.files.positionsCsv));
  assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).texts[0], 'Draft offer created');
  const blockedCall = await client.callTool({ name: 'create_draft_offer', arguments: {} });
  assert.equal(blockedCall.isError, true, 'missing input is an MCP tool error');
  assert.match(blockedCall.content[0].text, /required property 'positions'|positions is required/);
} finally {
  await client.close().catch(() => {});
}
assert.equal(appsRoot(process.env), path.join(process.env.KICK_DATA_DIR, 'Kick', 'Apps'));
delete process.env.KICK_HANDS;
console.log('apptools ok');
process.exit(0);
