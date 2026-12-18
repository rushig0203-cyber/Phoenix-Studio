const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const jsx = require('react/jsx-runtime');
const waitCode = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/creationWait.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const waitModule = { exports: {} };
new vm.Script(waitCode).runInNewContext({ module: waitModule, exports: waitModule.exports });
const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/components/CreationDrafts.tsx'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const text = node => node == null || typeof node === 'boolean' ? '' : Array.isArray(node) ? node.map(text).join('') : typeof node === 'object' ? text(node.props?.children) : String(node);
function nodes(node, predicate, found = []) {
  if (Array.isArray(node)) node.forEach(child => nodes(child, predicate, found));
  else if (node && typeof node === 'object') { if (predicate(node)) found.push(node); nodes(node.props?.children, predicate, found); }
  return found;
}
function harness(status = 'FAILED', createdAt = '2026-10-11T08:30:00Z', scenes = [], extra = {}) {
  let position = 0, dirty = true, tree, mode = 'ok', requeued = 0, refreshes = 0;
  const slots = [], requests = [], order = [];
  const fixtureModule = { exports: {} };
  const draft = { id: 'mock-draft', status, createdAt, version: 3, scenes, stage: 'Preparation failed', input: { topic: 'Local fixture', duration: 75, aspect: '9:16' }, ...extra };
  const react = {
    useState(initial) { const index = position++; if (!(index in slots)) slots[index] = { value: initial }; return [slots[index].value, value => { slots[index].value = typeof value === 'function' ? value(slots[index].value) : value; dirty = true; }]; },
    useRef(initial) { const index = position++; return slots[index] ||= { current: initial }; },
  };
  new vm.Script(source).runInNewContext({ module: fixtureModule, exports: fixtureModule.exports, AbortSignal, require: name => {
    if (name === 'react') return react;
    if (name === 'react/jsx-runtime') return jsx;
    if (name === './ui/button') return { Button: 'button' };
    if (name === './JobProgress') return { default: 'progress-fixture' };
    if (name === '@/lib/creationWait') return waitModule.exports;
    throw new Error(`Unexpected preparation UI import: ${name}`);
  }, fetch: async (url, options) => { requests.push({ url, ...options }); return mode === 'ok' ? Response.json({ status: 'QUEUED' }) : Response.json({ error: 'Saved draft changed; refresh it.' }, { status: 409 }); } });
  const h = {
    render() { position = 0; dirty = false; tree = fixtureModule.exports.default({ drafts: [draft], onRequeued: value => { assert.equal(value.id, draft.id); requeued++; order.push('requeued'); }, onRefresh: async () => { refreshes++; order.push('refresh'); } }); },
    async flush() { for (let i = 0; i < 25; i++) { if (dirty) h.render(); await Promise.resolve(); } },
    button(label) { return nodes(tree, node => typeof node.props?.onClick === 'function' && text(node) === label)[0]; },
    setMode(value) { mode = value; },
    requests, order, get tree() { return tree; }, get requeued() { return requeued; }, get refreshes() { return refreshes; }, get text() { return text(tree); },
  };
  h.render(); return h;
}

test('explicit preparation retry sends one mocked versioned request and switches view only after acceptance', async () => {
  const h = harness(); h.button('Retry').props.onClick(); h.button('Retry').props.onClick(); await h.flush();
  assert.equal(h.requests.length, 1); assert.equal(h.requests[0].method, 'PATCH');
  assert.deepEqual(JSON.parse(h.requests[0].body), { id: 'mock-draft', version: 3, action: 'retry' });
  assert.equal(h.requeued, 1); assert.equal(h.refreshes, 1); assert.deepEqual(h.order, ['requeued', 'refresh']);
});

test('queued preparation exposes its saved provider wait without opening details', () => {
  const future=new Date(Date.now()+1800000).toISOString();
  const h=harness('QUEUED',undefined,[],{stage:'Provider wait',nextAttemptAt:future,wait:{step:'artwork',scene:3,provider:'Cloudflare',reason:'quota',resetAt:future}});
  const summary=nodes(h.tree,node=>node.type==='summary')[0];
  assert.match(text(summary),/Scene 3 saved.*Free quota used up.*Resets in 30 min/);
  assert.equal(h.requests.length,0);
  const fallback=harness('QUEUED',undefined,[],{stage:'Temporary limit',nextAttemptAt:future,wait:{step:'writing',provider:'Groq',reason:'quota'}});
  assert.match(text(nodes(fallback.tree,node=>node.type==='summary')[0]),/Checking again in 30 min/);
  assert.doesNotMatch(text(nodes(fallback.tree,node=>node.type==='summary')[0]),/Resets/);
});

test('failed preparation retry stays in attention view with its cause, and archive does not announce requeue', async () => {
  const h = harness(); h.setMode('conflict'); h.button('Retry').props.onClick(); await h.flush();
  assert.equal(h.requeued, 0); assert.equal(h.refreshes, 0); assert.match(h.text, /Saved draft changed; refresh it/);
  h.setMode('ok'); h.button('Delete').props.onClick(); await h.flush();
  assert.equal(h.requeued, 0); assert.equal(h.refreshes, 1);
  assert.equal(JSON.parse(h.requests[1].body).action, 'archive');
});

test('compact failed preparation shows name, date and status without an empty progress bar', () => {
  const h = harness();
  assert.equal(nodes(h.tree, node => node.type === 'section' || node.type === 'h2').length, 0, 'No separate preparation category');
  const details = nodes(h.tree, node => node.type === 'details')[0];
  assert.equal(details.props.open, undefined);
  const summary = nodes(details, node => node.type === 'summary')[0];
  assert.match(text(summary), /Local fixture/);
  const date = nodes(summary, node => node.type === 'time')[0];
  assert.equal(date.props.dateTime, '2026-10-11T08:30:00Z');
  assert.ok(text(date).length > 8);
  assert.equal(h.button('Retry').props.title, 'Retry this failed job');
  assert.match(text(summary), /Needs attention/);
  assert.equal(nodes(h.tree, node => node.type === 'progress-fixture').length, 0);
  assert.equal(h.button('Delete').props.title, 'Remove history only; saved videos are kept');
  assert.equal(h.requests.length, 0);
});

test('active preparations cannot be deleted or recovered, and legacy dates never display Invalid Date', () => {
  for (const status of ['PLANNING', 'APPROVING']) {
    const h = harness(status, 'unknown');
    assert.equal(h.button('Delete').props.disabled, true);
    assert.equal(h.button('Retry'), undefined);
    const progress = nodes(h.tree, node => node.type === 'progress-fixture')[0];
    assert.equal(progress.props.status, status); assert.equal(progress.props.label, 'Local fixture progress');
    assert.match(h.text, /Date unavailable/);
    assert.doesNotMatch(h.text, /Invalid Date/);
    assert.equal(h.requests.length, 0);
  }
});

test('an original editorial illustration is disclosed without stock selection or approval controls', () => {
  const h = harness('QUEUED', '2026-10-11T08:30:00Z', [{ narration: 'The court heard the case.', query: 'editorial legal illustration', illustration: { kind: 'editorial-2d-v1', subject: 'legal', label: 'Illustration' } }]);
  assert.match(h.text, /Original editorial illustration · legal/);
  assert.match(h.text, /Each illustration is labelled in the finished video/);
  assert.equal(nodes(h.tree, node => node.type === 'video' || node.type === 'input' || node.type === 'select').length, 0);
  assert.equal(h.button('Approve'), undefined);
  assert.equal(h.requests.length, 0);
});
