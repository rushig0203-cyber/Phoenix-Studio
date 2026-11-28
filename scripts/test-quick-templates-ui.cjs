const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const project = path.resolve(__dirname, '..');
function load(relative, dependencies = {}, globals = {}) {
  const filename = path.join(project, relative), module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  new vm.Script(code, { filename }).runInNewContext({ module, exports: module.exports, ...globals,
    require(name) { assert.ok(Object.hasOwn(dependencies, name), `Unexpected template dependency: ${name}`); return dependencies[name]; },
  }, { timeout: 1000 });
  return module.exports;
}
const content = load('src/lib/contentIdeas.ts');
const suggestions = load('src/lib/stockFootageSuggestions.ts', { './contentIdeas': content });
const providers = load('src/lib/stockProviders.ts');
const saved = load('src/lib/quickTemplates.ts', { './stockProviders': providers });
const activityJsx = (type, props, key) => ({ type, props, key });
const Activity = load('src/components/StudioActivity.tsx', { 'react/jsx-runtime': { jsx: activityJsx, jsxs: activityJsx } }).default;
const text = node => node == null || typeof node === 'boolean' ? '' : Array.isArray(node) ? node.map(text).join('') : typeof node === 'object' ? text(node.props?.children) : String(node);
const nodes = tree => Array.isArray(tree) ? tree.flatMap(nodes) : !tree || typeof tree !== 'object' || !tree.props ? [] : [tree, ...nodes(tree.props.children)];
const plain = value => JSON.parse(JSON.stringify(value));
const response = (value, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return value; } });
const uuid = '11111111-1111-4111-8111-111111111111';
const context = { now: Date.parse('2026-11-17T12:00:00Z'), recent: [
  { reviewId: 'panda', title: 'Panda eating bamboo', observations: ['Panda eating bamboo'], workflow: 'stock-reel', posted: true, createdAt: '2026-11-16' },
  { reviewId: 'rabbit', title: 'Rabbit in a meadow', observations: ['Rabbit in a meadow'], workflow: 'stock-reel', posted: true, createdAt: '2026-11-15' },
  { reviewId: 'swiss-train', title: 'Train beside a lake in Switzerland', observations: ['A train following the shore of a mountain lake.'], workflow: 'stock-reel', posted: true, createdAt: '2026-11-14' },
], feedback: [], strongerTopics: [] };

// Real UI handlers with inert JSX and isolated API fixtures. No server, provider,
// owner job, credential, model, media download or real timers are reachable.
async function harness(options = {}) {
  let index = 0, tree, request = options.request || null, job = options.job, uuids = 0, reelActivityAt = options.reelActivityAt || 0;
  const slots = [], effects = [], pending = [], cleanups = [], requests = [], started = [], states = [], stored = options.storage || new Map();
  const hooks = {
    useState(initial) { const at = index++; if (!Object.hasOwn(slots, at)) slots[at] = typeof initial === 'function' ? initial() : initial; return [slots[at], next => { slots[at] = typeof next === 'function' ? next(slots[at]) : next; }]; },
    useRef(initial) { const at = index++; if (!Object.hasOwn(slots, at)) slots[at] = { current: initial }; return slots[at]; },
    useEffect(callback, dependencies) { const at = index++, previous = effects[at]; if (!previous || dependencies.some((value, offset) => !Object.is(value, previous[offset]))) { effects[at] = [...dependencies]; pending.push(callback); } },
  };
  const jsx = (type, props, key) => type === Activity ? Activity(props) : ({ type, props, key });
  const Component = load('src/components/QuickTemplates.tsx', { react: hooks, 'react/jsx-runtime': { jsx, jsxs: jsx },
    '@/lib/stockFootageSuggestions': suggestions, '@/lib/quickTemplates': saved, './JobProgress': 'JobProgress', './StudioActivity': { default: Activity } }, {
    Error, Date: options.Date || Date, URLSearchParams, AbortController, AbortSignal,
    localStorage: { getItem(key) { return stored.get(key) ?? null; }, setItem(key, value) { stored.set(key, value); } },
    window: { setTimeout() { return 1; }, clearTimeout() {}, addEventListener() {}, removeEventListener() {} },
    document: { addEventListener() {}, removeEventListener() {} },
    crypto: { randomUUID() { uuids++; return uuid; } },
    async fetch(url, init = {}) {
      requests.push({ url, ...init });
      if (url.startsWith('/api/content-suggestions?')) {
        assert.ok(!init.method); const query = new URL(url, 'http://fixture').searchParams;
        assert.equal(query.get('workflow'), 'footage'); assert.equal(query.get('opening'), '1');
        const cursor = Number(query.get('cursor'));
        const result = suggestions.personalizedStockSuggestions(context, cursor, query.get('seen').split(',').filter(Boolean), true);
        if (options.emptyFirst && cursor === 0) return response({ ...result, ideas: [] });
        return response({ ...result, ideas: result.ideas.map((idea, index) => ({ ...idea,
          opening: options.missing === index ? undefined : { provider: 'pexels', id: index + 1, image: `https://images.pexels.com/fixture-${index + 1}.jpg` },
        })) });
      }
      assert.equal(url, '/api/stock-reels'); assert.equal(init.method, 'POST');
      return options.post ? options.post(init) : response({ job: { id: 'exact-template-job' } }, 201);
    },
  }).default;
  let retries = 0;
  function render() { index = 0; tree = Component({ request, job, reelActivityAt, onRequest(value) { request = value; states.push(plain(value)); }, onStarted(message) { started.push(message); }, onRetry() { retries++; } }); while (pending.length) { const cleanup = pending.shift()(); if (cleanup) cleanups.push(cleanup); } }
  async function flush() { for (let count = 0; count < 12; count++) await Promise.resolve(); render(); }
  const cards = () => nodes(tree).filter(node => node.props['data-quick-template'] !== undefined);
  const button = label => nodes(tree).find(node => node.type === 'button' && text(node) === label);
  render(); await flush();
  return { cards, button, render, flush, requests, started, states, get request() { return request; }, get tree() { return tree; }, get uuids() { return uuids; }, get retries() { return retries; }, setJob(value) { job = value; render(); }, setReelActivity(value) { reelActivityAt = value; render(); }, unmount() { cleanups.forEach(cleanup => cleanup()); } };
}

test('Create shows up to five suggestions with one opening clip image each and starts no jobs', async () => {
  const h = await harness();
  assert.ok(h.cards().length >= 3 && h.cards().length <= 5); assert.equal(h.requests.length, 1); assert.equal(h.uuids, 0);
  assert.equal(nodes(h.tree).filter(node => node.type === 'input' || node.type === 'select').length, 0);
  assert.ok(h.cards().every(card => nodes(card).filter(node => node.type === 'img').length === 1));
  const before = h.cards().map(node => node.key); h.button('More templates').props.onClick(); await h.flush();
  assert.ok(h.cards().length >= 3 && h.cards().length <= 5); assert.ok(h.cards().every(node => !before.includes(node.key)));
  assert.equal(h.requests.filter(request => request.method === 'POST').length, 0);
});

test('one click submits the exact displayed topic and opening source without duplicate dispatch', async () => {
  let confirm; const gate = new Promise(resolve => { confirm = resolve; });
  const h = await harness({ post: () => gate }), card = h.cards()[0], title = card.props['aria-label'].slice('Make video: '.length);
  card.props.onClick(); card.props.onClick(); h.render();
  const posts = h.requests.filter(request => request.method === 'POST');
  assert.equal(posts.length, 1); assert.deepEqual(JSON.parse(posts[0].body), { automatic: true, query: title, requestId: uuid, provider: 'pexels', id: 1 });
  assert.equal(h.started.length, 0); assert.match(text(h.tree), /Preparing your video/);
  assert.equal(h.states[0].title, title); assert.equal(h.request.jobId, undefined);
  confirm(response({ job: { id: 'exact-template-job' } }, 201)); await h.flush();
  assert.equal(h.request.jobId, 'exact-template-job'); assert.equal(h.started.length, 1);
});

test('failed confirmation and reopening retain the UUID and exact topic without resubmitting on load', async () => {
  let attempt = 0;
  const h = await harness({ post() { if (++attempt === 1) throw new Error('Fixture connection lost'); return response({ job: { id: 'exact-template-job' } }); } });
  h.cards()[0].props.onClick(); await h.flush(); const persisted = plain(h.request);
  assert.equal(h.started.length, 0); assert.equal(h.button('Choose another template'), undefined);
  h.button('Retry confirmation').props.onClick(); await h.flush();
  assert.equal(h.uuids, 1); assert.deepEqual(h.requests.filter(request => request.method === 'POST').map(request => JSON.parse(request.body).requestId), [uuid, uuid]);
  const reopened = await harness({ request: persisted });
  assert.equal(reopened.requests.filter(request => request.method === 'POST').length, 0); assert.equal(reopened.uuids, 0);
  reopened.button('Retry confirmation').props.onClick(); await reopened.flush();
  assert.deepEqual(persisted.source, { provider: 'pexels', id: 1 });
  assert.deepEqual(JSON.parse(reopened.requests.filter(request => request.method === 'POST').at(-1).body), { automatic: true, query: persisted.query, requestId: uuid, ...persisted.source });
});

test('a missing catalog image does not show a fake preview or secretly choose another clip', async () => {
  const h = await harness({ missing: 0 });
  const wholeDeck = await harness();
  assert.equal(h.cards().length, wholeDeck.cards().length - 1);
  assert.ok(h.cards().every(card => card.key !== wholeDeck.cards()[0].key && nodes(card).some(node => node.type === 'img')));
  assert.equal(h.requests.filter(request => request.method === 'POST').length, 0);
});

test('an unavailable batch allows More templates to move forward', async () => {
  const h = await harness({ emptyFirst: true });
  assert.equal(h.cards().length, 0);
  assert.match(text(h.tree), /No templates with matching footage in this batch/);
  h.button('More templates').props.onClick(); await h.flush();
  assert.ok(h.cards().length > 0);
  assert.ok(h.requests.every(request => !request.method));
});

test('reopening within a day uses the same catalog previews and overdue reopening refreshes', async () => {
  let time = context.now;
  class Clock extends Date { static now() { return time; } }
  const storage = new Map();
  const first = await harness({ storage, Date: Clock });
  first.unmount();
  time += suggestions.FOOTAGE_SUGGESTION_REFRESH_MS - 1;
  const reopened = await harness({ storage, Date: Clock });
  assert.equal(reopened.requests.length, 0);
  assert.deepEqual(reopened.cards().map(card => card.key), first.cards().map(card => card.key));
  reopened.unmount();
  time++;
  const due = await harness({ storage, Date: Clock });
  assert.equal(due.requests.length, 1);
  assert.ok(due.cards().every(card => !first.cards().some(previous => previous.key === card.key)));
});

test('a confirmed reel refreshes the next deck and later saved activity refreshes once again', async () => {
  let time = context.now;
  class Clock extends Date { static now() { return time; } }
  const h = await harness({ Date: Clock });
  const initial = h.cards().map(card => card.key);
  time += 5_000;
  h.cards()[0].props.onClick(); await h.flush();
  assert.equal(h.requests.filter(request => !request.method).length, 2);
  h.button('Back to templates').props.onClick(); await h.flush();
  assert.ok(h.cards().length && h.cards().every(card => !initial.includes(card.key)));
  const queued = h.cards().map(card => card.key);
  time += 60_000;
  h.setReelActivity(time); await h.flush();
  assert.equal(h.requests.filter(request => !request.method).length, 3);
  assert.ok(h.cards().length && h.cards().every(card => !queued.includes(card.key)));
  h.setReelActivity(time); await h.flush();
  assert.equal(h.requests.filter(request => !request.method).length, 3);
});

test('failed saved videos retry their job while a definite unavailable template can be changed', async () => {
  const request = { requestId: uuid, templateId: 'footage-owls', title: 'Owls', query: 'Owls', jobId: 'failed-job' };
  const h = await harness({ request, job: { status: 'FAILED', progress: 20, error: 'Fixture interrupted export' } });
  assert.match(text(h.tree), /Fixture interrupted export/); h.button('Retry video').props.onClick(); assert.equal(h.retries, 1);
  assert.equal(h.requests.filter(request => request.method === 'POST').length, 0);
  const unavailable = await harness({ post: () => response({ error: 'No related eligible footage' }, 400) });
  unavailable.cards()[0].props.onClick(); await unavailable.flush(); unavailable.button('Choose another template').props.onClick(); await unavailable.flush();
  assert.equal(unavailable.request, null); assert.ok(unavailable.cards().length > 0);
});

test('durable requests reject malformed input and completed review selection requires the exact job', () => {
  const request = { requestId: uuid, templateId: 'footage-owls', title: 'Owls', query: 'Owls', jobId: 'exact-job' };
  assert.deepEqual(plain(saved.parseQuickTemplateRequest(JSON.stringify(request))), request);
  for (const value of [null, '{broken', JSON.stringify({ ...request, requestId: 'wrong' }), JSON.stringify({ ...request, jobId: '../wrong' }), JSON.stringify({ ...request, query: '\nOwls' })]) assert.equal(saved.parseQuickTemplateRequest(value), null);
  const files = [{ id: 'unrelated-newest', status: 'READY', processing: { jobId: 'other-job' } },
    { id: 'still-processing', status: 'PROCESSING', processing: { jobId: 'exact-job' } },
    { id: 'exact-output', status: 'READY', processing: { jobId: 'exact-job' } }];
  assert.equal(saved.quickTemplateReview(files, 'exact-job').id, 'exact-output');
  assert.equal(saved.quickTemplateReview(files, 'missing-job'), undefined); assert.equal(saved.quickTemplateReview(files), undefined);
});

test('accepted tracking can return to templates without cancelling, retrying or creating a saved job', async () => {
  const request = { requestId: uuid, templateId: 'footage-owls', title: 'Owls', query: 'Owls', jobId: 'no-longer-in-visible-history' };
  const h = await harness({ request });
  assert.match(text(h.tree), /Checking your video/); assert.doesNotMatch(text(h.tree), /Queued\.|\d+%/);
  assert.equal(nodes(h.tree).filter(node => node.type === 'JobProgress').length, 0, 'Missing job data cannot invent Queued or zero percent progress');
  assert.match(h.button('Back to templates').props.title, /saved job continues/);
  h.button('Back to templates').props.onClick(); await h.flush();
  assert.equal(h.request, null); assert.ok(h.cards().length > 0); assert.equal(h.retries, 0);
  assert.ok(h.requests.every(request => !request.method), 'Dismissal is UI-only and never changes saved work');
});
