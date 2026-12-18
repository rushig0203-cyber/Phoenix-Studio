const assert = require('node:assert/strict');
const path = require('node:path');
require('./mock-css-modules.cjs');
const Module = require('node:module');
const { test } = require('node:test');
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node', jsx: 'react-jsx' } });
require('tsconfig-paths').register({ baseUrl: path.resolve(__dirname, '..'), paths: { '@/*': ['src/*'] } });
const { DASHBOARD_ENDPOINTS, MonitorFailure, dashboardMonitorReport, fetchDashboardSnapshot, startDashboardPolling, dashboardHasPendingWork } = require('../src/lib/dashboardMonitor');

test('idle backoff requires all five work snapshots; saved caption work and ready plans stay active', () => {
  const snapshots = () => [[], { jobs: [] }, [], [], [], {}].map(value => ({ status: 'fulfilled', value }));
  const idle = snapshots();
  idle[0].value = [{ status: 'READY', quality: { postingAnalysis: { status: 'COMPLETE' } } }];
  assert.equal(dashboardHasPendingWork(idle), false);
  for (const status of ['QUEUED', 'ANALYZING', 'WAITING']) {
    const work = snapshots(); work[0].value = [{ status: 'READY', quality: { postingAnalysis: { status } } }];
    assert.equal(dashboardHasPendingWork(work), true);
  }
  for (const [index, status] of [[1, 'PROCESSING'], [2, 'RUNNING'], [3, 'QUEUED'], [4, 'READY'], [4, 'PLANNING']]) {
    const work = snapshots();
    work[index].value = index === 1 ? { jobs: [{ status }] } : [{ status }];
    assert.equal(dashboardHasPendingWork(work), true);
  }
  const missing = snapshots(); missing[3] = { status: 'rejected', reason: new Error('Temporary read failure') };
  assert.equal(dashboardHasPendingWork(missing), true);
  const malformed = snapshots(); malformed[1].value = {};
  assert.equal(dashboardHasPendingWork(malformed), true);
  assert.equal(dashboardHasPendingWork([]), true);
});

test('idle polling uses fifteen seconds; active work and manual wake-up use the existing fast path', async () => {
  let active = false, calls = 0, id = 0;
  const timers = new Map();
  const polling = startDashboardPolling({ refresh: async () => { calls++; }, offline: () => false, visible: () => true, active: () => active,
    schedule: (callback, delay) => { const key = ++id; timers.set(key, { callback, delay }); return key; }, cancel: key => timers.delete(key) });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(calls, 1); assert.equal([...timers.values()][0].delay, 15000);
  active = true; await polling.retry();
  assert.equal(calls, 2); assert.equal(timers.size, 1); assert.equal([...timers.values()][0].delay, 3000);
  active = false; await polling.retry();
  assert.equal(calls, 3); assert.equal([...timers.values()][0].delay, 15000);
  polling.stop(); assert.equal(timers.size, 0);
});

test('six network failures produce one offline report while HTTP failures remain a partial service error', async t => {
  const original = global.fetch; t.after(() => { global.fetch = original; });
  global.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const report = dashboardMonitorReport(await fetchDashboardSnapshot(new AbortController().signal));
  assert.equal(report.offline, true); assert.equal(report.message, 'Phoenix connection is unavailable.');
  assert.doesNotMatch(report.message, /Failed to fetch/);
  global.fetch = async endpoint => endpoint === '/api/review-edits' ? new Response('', { status: 503 }) : Response.json([]);
  const partial = dashboardMonitorReport(await fetchDashboardSnapshot(new AbortController().signal));
  assert.equal(partial.offline, false); assert.match(partial.message, /Edited exports \(HTTP 503\)/);
  assert.doesNotMatch(partial.message, /connection is unavailable|remain usable/);
  const httpOnly = dashboardMonitorReport(DASHBOARD_ENDPOINTS.map(() => ({ status: 'rejected', reason: new MonitorFailure('http', 500) })));
  assert.equal(httpOnly.offline, false, 'A responding HTTP server is not classified as unreachable');
});

test('polling backs off offline, avoids overlapping work, pauses hidden pages, resumes immediately and cleans up', async () => {
  let finish, calls = 0, offline = false, visible = true, nextId = 0;
  const timers = new Map();
  const polling = startDashboardPolling({
    refresh: () => { calls++; return new Promise(resolve => { finish = resolve; }); }, offline: () => offline, visible: () => visible,
    schedule: (callback, delay) => { const id = ++nextId; timers.set(id, { callback, delay }); return id; }, cancel: id => timers.delete(id),
  });
  assert.equal(calls, 1); await polling.retry(); assert.equal(calls, 1, 'Focus cannot start overlapping polling');
  offline = true; finish(); await Promise.resolve(); await Promise.resolve();
  assert.equal([...timers.values()][0].delay, 15000);
  visible = false; [...timers.values()][0].callback(); await Promise.resolve();
  assert.equal(calls, 1); assert.equal(timers.size, 0, 'No hidden-window polling timer remains');
  visible = true; void polling.retry(); assert.equal(calls, 2, 'Visibility resumes without waiting for backoff');
  offline = false; finish(); await Promise.resolve(); await Promise.resolve();
  assert.equal([...timers.values()][0].delay, 3000);
  polling.stop(); assert.equal(timers.size, 0); await polling.retry(); assert.equal(calls, 2);
});

let currentHarness;
const react = require('react'), originalLoad = Module._load;
Module._load = function (name, parent, ...args) {
  if (name === 'react' && parent?.filename.endsWith(`${path.sep}DashboardClient.tsx`)) return {
    ...react, useState: initial => currentHarness.state(initial), useRef: initial => currentHarness.ref(initial),
    useEffect: (effect, deps) => currentHarness.effect(effect, deps), useCallback: (value, deps) => currentHarness.memo(() => value, deps), useMemo: (factory, deps) => currentHarness.memo(factory, deps),
  };
  return originalLoad.call(this, name, parent, ...args);
};
let Dashboard;
try { Dashboard = require('../src/app/dashboard/DashboardClient').default; }
finally { Module._load = originalLoad; }
const text = node => node == null || typeof node === 'boolean' || String(node.props?.['aria-hidden']) === 'true' ? '' : Array.isArray(node) ? node.map(text).join('') : typeof node === 'object' ? text(node.props?.children) : String(node);
function nodes(node, predicate, result = []) {
  if (Array.isArray(node)) node.forEach(child => nodes(child, predicate, result));
  else if (node && typeof node === 'object') { if (predicate(node)) result.push(node); nodes(node.props?.children, predicate, result); }
  return result;
}
function harness(t) {
  const previous = { fetch: global.fetch, window: global.window, document: global.document, setTimeout: global.setTimeout, clearTimeout: global.clearTimeout };
  let position = 0, dirty = true, pending = [], tree, timerId = 0, mode = 'ready', stateWrites = 0;
  let sourceJobs = [], drafts = [], generations = [];
  const hooks = [], timers = new Map(), listeners = new Map(), requests = [], pendingRequests = [], scrolls = [];
  const savedVideo = { id: 'fixture-video', title: 'Saved video', status: 'READY' };
  let videos = [savedVideo];
  const h = {
    state(initial) { const index = position++; if (!(index in hooks)) hooks[index] = { value: typeof initial === 'function' ? initial() : initial }; return [hooks[index].value, value => { stateWrites++; const next = typeof value === 'function' ? value(hooks[index].value) : value; if (!Object.is(next, hooks[index].value)) { hooks[index].value = next; dirty = true; } }]; },
    ref(initial) { const index = position++; if (!(index in hooks)) hooks[index] = { current: initial }; return hooks[index]; },
    memo(factory, deps) { const index = position++, previous = hooks[index]; if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) hooks[index] = { value: factory(), deps }; return hooks[index].value; },
    effect(effect, deps) { const index = position++, previous = hooks[index]; if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) { hooks[index] = { deps, cleanup: previous?.cleanup }; pending.push(() => { hooks[index].cleanup?.(); hooks[index].cleanup = effect(); }); } },
    render() { position = 0; dirty = false; currentHarness = h; tree = Dashboard(); const effects = pending; pending = []; effects.forEach(effect => effect()); },
    async flush() { for (let i = 0; i < 40; i++) { if (dirty) h.render(); await Promise.resolve(); } },
    async event(name) { listeners.get(name)?.(); await h.flush(); },
    setMode(value) { mode = value; },
    setJobs(jobs, preparation = []) { sourceJobs = jobs; drafts = preparation; },
    setGenerations(jobs) { generations = jobs; },
    setFiles(value) { videos = value; },
    button(label) { return nodes(tree, node => typeof node.props?.onClick === 'function' && text(node) === label)[0]; },
    filter(label) {
      const select = nodes(tree, node => node.type === 'select' && node.props?.['aria-label'] === 'Job status filter')[0];
      const option = nodes(select, node => node.type === 'option' && text(node) === label)[0];
      assert.ok(option, `Missing status choice: ${label}`);
      return { selected: select.props.value === option.props.value, choose: () => select.props.onChange({ target: { value: option.props.value } }) };
    },
    unmount() { hooks.forEach(hook => hook.cleanup?.()); },
    get tree() { return tree; }, get text() { return text(tree); }, get stateWrites() { return stateWrites; }, requests, timers, listeners, savedVideo, pendingRequests, scrolls,
  };
  global.setTimeout = (callback, delay) => { const id = ++timerId; timers.set(id, { callback, delay }); return id; };
  global.clearTimeout = id => timers.delete(id);
  global.window = { location: { hash: '#library', search: '' }, scrollTo() {}, addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name) };
  global.document = { hidden: false, getElementById: id => nodes(tree, node => node.props?.id === id).length ? { scrollIntoView: options => scrolls.push({ id, ...options }) } : null, addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name) };
  global.fetch = async (url, init = {}) => {
    requests.push({ url, ...init });
    if (mode === 'pending') return new Promise((resolve, reject) => pendingRequests.push({ resolve, reject }));
    if (mode === 'offline') throw new TypeError('Failed to fetch');
    return Response.json(url === '/api/review-files' ? videos : url === '/api/source-processing?statusOnly=1' ? { jobs: sourceJobs } : url === '/api/generations' ? generations : url === '/api/creation-drafts' ? drafts : url === '/api/studio-health' ? { worker: { state: 'healthy' }, resources: {} } : []);
  };
  t.after(() => { h.unmount(); Object.assign(global, previous); currentHarness = undefined; });
  return h;
}

test('dashboard retains snapshots, shows one actionable offline banner, and Retry performs reads only', async t => {
  const h = harness(t); await h.flush();
  const library = () => nodes(h.tree, node => node.props?.files)[0];
  assert.equal(library().props.files[0].id, h.savedVideo.id);
  h.setMode('offline'); await h.event('focus');
  assert.equal(nodes(h.tree, node => node.props?.role === 'alert').length, 1);
  assert.match(h.text, /Phoenix is disconnected/); assert.match(h.text, /shortcut on your Desktop/);
  assert.match(h.text, /last received snapshots/); assert.doesNotMatch(h.text, /Failed to fetch|Available videos remain usable/);
  assert.equal(library().props.files[0].id, h.savedVideo.id, 'Connection loss does not erase saved snapshots');
  assert.equal(nodes(h.tree, node => node.type === 'fieldset')[0].props.disabled, true);
  global.window.location.hash = '#jobs'; await h.event('hashchange');
  const preparationControls = nodes(h.tree, node => node.type === 'fieldset' && node.props['aria-label'] === 'Job controls')[0];
  assert.equal(preparationControls.props.disabled, true, 'Preparation retry/cancel/history controls cannot mutate queues offline');
  h.setMode('ready'); h.button('Retry connection').props.onClick(); await h.flush();
  assert.equal(nodes(h.tree, node => node.props?.role === 'alert').length, 0);
  assert.equal(nodes(h.tree, node => node.type === 'fieldset')[0].props.disabled, false);
  assert.equal(h.requests.length, 18); assert.ok(h.requests.every(request => !request.method));
  h.unmount(); assert.equal(h.listeners.size, 0); assert.equal(h.timers.size, 0);
});

test('dashboard wakes idle polling immediately for saved caption work and marks hidden upload forms inactive', async t => {
  const h = harness(t); global.window.location.hash = '#create'; await h.flush();
  assert.equal([...h.timers.values()][0].delay, 15000);
  global.window.location.hash = '#create?mode=clips'; await h.event('hashchange');
  const processor = () => nodes(h.tree, node => node.type?.name === 'SourceProcessor')[0];
  const identity = processor().type;
  assert.equal(processor().props.active, true);
  global.window.location.hash = '#settings'; await h.event('hashchange');
  assert.equal(processor().type, identity, 'Keep the mounted form and selected file rather than discarding user input');
  assert.equal(processor().props.active, false);
  global.window.location.hash = '#create?mode=clips'; await h.event('hashchange');
  assert.equal(processor().props.active, true);
  h.setFiles([{ ...h.savedVideo, quality: { postingAnalysis: { status: 'WAITING' } } }]); await h.event('focus');
  assert.equal([...h.timers.values()][0].delay, 3000, 'Pending captions keep the live monitor fast even after video completion');
  assert.equal(h.requests.length, 12); assert.ok(h.requests.every(request => !request.method));
});

test('initial loading is visible and unmount abort cannot update state, show offline or schedule another poll', async t => {
  const h = harness(t); h.setMode('pending'); await h.flush();
  const library = nodes(h.tree, node => node.props?.files)[0];
  assert.equal(library.props.loading, true, 'The first load displays the loading state');
  assert.equal(h.requests.length, 6);
  h.unmount();
  assert.ok(h.requests.every(request => request.signal.aborted), 'All pending endpoint requests share the aborted component lifetime');
  const writes = h.stateWrites;
  h.pendingRequests.forEach(request => request.reject(new DOMException('Unmounted', 'AbortError')));
  for (let i = 0; i < 40; i++) await Promise.resolve();
  assert.equal(h.stateWrites, writes, 'Cleanup abort does not set connection errors or loading state');
  assert.equal(h.requests.length, 6); assert.equal(h.timers.size, 0); assert.equal(h.listeners.size, 0);
  assert.doesNotMatch(h.text, /Phoenix is disconnected/);
});

const source = (id, status, day = 1) => ({ id, title: `Video ${id}`, status, progress: status === 'COMPLETED' ? 100 : 10, stage: status, createdAt: `2026-10-${String(day).padStart(2, '0')}T00:00:00Z` });
const preparation = (id, status) => ({ id, status, createdAt: '2026-10-01T00:00:00Z', input: { topic: id, duration: 75, aspect: '9:16' }, stage: status });

test('render rows retain provider reset and next-check information from the server snapshot', async t => {
  const h=harness(t); global.window.location.hash='#jobs';
  const future=new Date(Date.now()+600000).toISOString();
  const job={id:'waiting-scene',status:'QUEUED',project:{title:'The crow'},progress:45,retryCount:0,createdAt:new Date().toISOString(),
    stage:'Artwork limit',nextAttemptAt:future,wait:{step:'artwork',provider:'Cloudflare',scene:3,reason:'quota',resetAt:future}};
  h.setGenerations([job]);await h.flush();
  const label=nodes(h.tree,node=>node.props?.['data-job-wait'])[0];
  assert.match(text(label),/Scene 3 saved.*Free quota used up.*Resets in 10 min/);
  assert.doesNotMatch(h.text,/Waiting for the local worker/);
  h.setGenerations([{...job,wait:{...job.wait,resetAt:undefined}}]);await h.event('focus');
  assert.match(text(nodes(h.tree,node=>node.props?.['data-job-wait'])[0]),/Checking again in 10 min/);
});
test('one status filter counts and selects preparations as well as renders, with no old failures in Active', async t => {
  const h = harness(t);
  global.window.location.hash = '#jobs';
  h.setJobs([source('processing', 'PROCESSING'), source('failed-render', 'FAILED'), source('finished', 'COMPLETED')], [preparation('writing', 'PLANNING'), preparation('failed-plan', 'FAILED'), preparation('old-plan', 'APPROVED')]);
  await h.flush();
  assert.equal(h.filter('Active · 2').selected, true);
  assert.ok(h.filter('Needs attention · 2')); assert.ok(h.filter('Completed · 1')); assert.ok(h.filter('All jobs · 5'));
  const drafts = () => nodes(h.tree, node => node.props?.drafts)[0].props.drafts;
  assert.deepEqual(drafts().map(item => item.id), ['writing']);
  assert.deepEqual(nodes(h.tree, node => node.type === 'article' && node.key).map(node => node.key), ['source-processing']);
  h.filter('Needs attention · 2').choose(); await h.flush();
  assert.deepEqual(drafts().map(item => item.id), ['failed-plan']);
  assert.deepEqual(nodes(h.tree, node => node.type === 'article' && node.key).map(node => node.key), ['source-failed-render']);
  assert.equal(h.requests.length, 6, 'Tabs are presentation only; no retry or analysis request is sent');
  assert.ok(h.requests.every(request => !request.method));
});

test('compact rows keep preparations and renders in one chronological list with closed details and safe actions', async t => {
  const h = harness(t); global.window.location.hash = '#jobs';
  h.setJobs([source('new-render', 'FAILED', 8), source('old-render', 'FAILED', 1)], [{ ...preparation('middle-plan', 'FAILED'), createdAt: '2026-10-04T00:00:00Z' }]);
  await h.flush();
  const list = nodes(h.tree, node => node.props?.['aria-label'] === 'Job list')[0];
  assert.deepEqual(list.props.children.map(row => row.key), ['source-new-render', 'preparation-middle-plan', 'source-old-render']);
  assert.equal(nodes(h.tree, node => node.type === 'section' && node.props?.['aria-label'] === 'Preparing videos').length, 0);
  for (const row of list.props.children.filter(row => row.type === 'article')) {
    const disclosure = nodes(row, node => node.type === 'details')[0];
    assert.equal(disclosure.props.open, undefined);
    const summary = nodes(disclosure, node => node.type === 'summary')[0];
    assert.ok(nodes(summary, node => node.type === 'time')[0].props.dateTime);
    const buttons = nodes(row, node => typeof node.props?.onClick === 'function');
    assert.deepEqual(buttons.map(text), ['Retry', 'Delete']);
    assert.ok(nodes(summary, node => node.props?.['data-job-attention']).length);
    assert.equal(nodes(summary, node => node.type?.name === 'JobProgress').length, 0, 'A failed job has a status label instead of an empty progress bar');
  }
  assert.equal(h.requests.length, 6); assert.ok(h.requests.every(request => !request.method));
});

test('Retry and Delete cannot submit duplicate or conflicting actions before rerendering', async t => {
  const h = harness(t); global.window.location.hash = '#jobs';
  h.setJobs([source('failed-fixture', 'FAILED')]); await h.flush();
  const recover = h.button('Retry'), remove = h.button('Delete');
  recover.props.onClick(); recover.props.onClick(); remove.props.onClick(); await h.flush();
  const mutations = h.requests.filter(request => request.method);
  assert.equal(mutations.length, 1);
  assert.equal(mutations[0].url, '/api/source-processing/run');
  assert.equal(mutations[0].method, 'POST');
  assert.deepEqual(JSON.parse(mutations[0].body), { id: 'failed-fixture' });
});

test('Delete is disabled for rendering, describes queued cancellation, and tolerates missing dates', async t => {
  const h = harness(t); global.window.location.hash = '#jobs';
  h.setJobs([source('active', 'PROCESSING'), { ...source('queued', 'QUEUED'), createdAt: 'unknown' }]); await h.flush();
  const removes = nodes(h.tree, node => typeof node.props?.onClick === 'function' && text(node) === 'Delete');
  const active = removes.find(button => button.props['aria-label'].endsWith(': Video active'));
  assert.equal(active.props.disabled, true);
  assert.match(removes.find(button => button !== active).props.title, /Cancel this queued job/);
  assert.match(h.text, /Date unavailable/); assert.doesNotMatch(h.text, /Invalid Date/);
  assert.ok(h.requests.every(request => !request.method));
});

test('finished history shows five jobs before expanding to eight cards per page, and empty Active is explicit', async t => {
  const h = harness(t);
  global.window.location.hash = '#jobs';
  h.setJobs(Array.from({ length: 23 }, (_, index) => source(`finished-${index}`, 'COMPLETED', index + 1)));
  await h.flush();
  assert.equal(h.filter('Completed · 23').selected, true);
  const cards = () => nodes(h.tree, node => node.type === 'article' && node.key);
  assert.equal(cards().length, 5); assert.match(h.text, /Latest 5 of 23 finished jobs/);
  h.button('Show older finished jobs').props.onClick(); await h.flush();
  assert.equal(cards().length, 8); assert.match(h.text, /Showing 1–8 of 23 saved jobs/);
  assert.match(text(cards()[0]), /Video finished-22/);
  h.button('Next').props.onClick(); await h.flush();
  assert.equal(cards().length, 8); assert.match(h.text, /Showing 9–16 of 23 saved jobs/);
  h.filter('Active · 0').choose(); await h.flush();
  assert.equal(cards().length, 0); assert.match(h.text, /No active jobs/);
  assert.doesNotMatch(h.text, /Showing 9–16/); assert.equal(h.requests.length, 6);
});

test('a completed episode exposes three output controls and the Library link rather than mounting all twenty-four clips', async t => {
  const h = harness(t);
  global.window.location.hash = '#jobs';
  h.setJobs([source('episode', 'COMPLETED')]);
  h.setFiles(Array.from({ length: 24 }, (_, index) => ({ id: `clip-${index}`, title: `Episode clip ${index}`, status: 'READY', processing: { jobId: 'episode' } })));
  await h.flush();
  assert.equal(nodes(h.tree, node => node.type?.name === 'PostingActions').length, 3);
  assert.equal(nodes(h.tree, node => typeof node.props?.onClick === 'function' && /^Watch video/.test(text(node))).length, 3);
  assert.match(h.text, /All 24 clips are in Library/);
  assert.equal(nodes(h.tree, node => node.props?.files)[0], undefined, 'Library is not mounted on the Jobs screen');
  assert.equal(h.requests.length, 6); assert.ok(h.requests.every(request => !request.method));
});

test('completed history tolerates legacy files without outputs and sums valid per-clip durations only once', async t => {
  const h = harness(t); global.window.location.hash = '#jobs';
  h.setJobs([source('legacy-duration', 'COMPLETED')]);
  h.setFiles([
    { id: 'legacy-no-outputs', status: 'READY', processing: { jobId: 'legacy-duration' } },
    { id: 'same-content-exports', status: 'READY', processing: { jobId: 'legacy-duration' }, outputs: {
      instagram: { duration: 24 }, youtube: { duration: 24 }, invalid: { duration: NaN }, missing: {},
    } },
    { id: 'second-clip', status: 'READY', processing: { jobId: 'legacy-duration' }, outputs: {
      instagram: { duration: 11 }, invalid: { duration: -20 },
    } },
  ]);
  await h.flush();
  assert.match(h.text, /3 clips · 35s/);
  assert.doesNotMatch(h.text, /NaN|undefined/);
  assert.ok(h.requests.every(request => !request.method));
});

test('successful preparation retry feedback selects Active page one without retrying from the dashboard callback', async t => {
  const h = harness(t);
  global.window.location.hash = '#jobs';
  const failed = preparation('Failed script', 'FAILED');
  h.setJobs([], [failed]); await h.flush();
  assert.equal(h.filter('Needs attention · 1').selected, true);
  const preparationCard = nodes(h.tree, node => node.props?.drafts)[0];
  preparationCard.props.onRequeued(failed); await h.flush();
  assert.equal(h.filter('Active · 0').selected, true);
  assert.match(h.text, /“Failed script” queued again. Follow its progress in Active\./);
  assert.equal(h.requests.length, 6, 'The callback is UI feedback only; CreationDrafts owns the explicit retry request');
  h.setJobs([], [{ ...failed, status: 'QUEUED' }]); await h.event('focus');
  assert.equal(h.filter('Active · 1').selected, true);
  assert.deepEqual(nodes(h.tree, node => node.props?.drafts)[0].props.drafts.map(draft => draft.id), [failed.id]);
  assert.ok(h.requests.every(request => !request.method));
});

test('a template opens only its exact completed video and clears durable tracking after review opens', async t => {
  const previous = global.localStorage, values = new Map();
  global.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  t.after(() => { global.localStorage = previous; });
  const h = harness(t); global.window.location.hash = '#create';
  h.setJobs([source('template-job', 'PROCESSING')]); h.setFiles([{ id: 'newest-unrelated', status: 'READY' }]); await h.flush();
  const template = nodes(h.tree, node => node.type?.name === 'QuickTemplates')[0];
  template.props.onRequest({ requestId: '11111111-1111-4111-8111-111111111111', templateId: 'footage-owls', title: 'Owls', query: 'Owls', jobId: 'template-job' });
  template.props.onStarted('Template accepted'); await h.flush();
  assert.equal(nodes(h.tree, node => node.type?.name === 'ReviewPlayer').length, 0, 'An unrelated ready file is never chosen');
  h.setJobs([source('template-job', 'COMPLETED')]); h.setFiles([{ id: 'newest-unrelated', status: 'READY' }, { id: 'exact-template-output', title: 'Owls', status: 'READY', processing: { jobId: 'template-job' } }]);
  await h.event('focus');
  assert.equal(nodes(h.tree, node => node.type?.name === 'ReviewPlayer')[0].props.file.id, 'exact-template-output');
  assert.equal(values.size, 0); assert.ok(h.requests.every(request => !request.method), 'Accepted templates are monitored without more creation or retry requests');
});

test('reopened template tracking waits through Library activity and resumes exact review on Create', async t => {
  const previous = global.localStorage, key = 'phoenix-quick-template-v1';
  const values = new Map([[key, JSON.stringify({ requestId: '11111111-1111-4111-8111-111111111111', templateId: 'footage-owls', title: 'Owls', query: 'Owls', jobId: 'restored-template-job' })]]);
  global.localStorage = { getItem: name => values.get(name) ?? null, setItem: (name, value) => values.set(name, value), removeItem: name => values.delete(name) };
  t.after(() => { global.localStorage = previous; });
  const h = harness(t); h.setJobs([source('restored-template-job', 'COMPLETED')]);
  h.setFiles([{ id: 'unrelated', status: 'READY' }, { id: 'restored-output', title: 'Owls', status: 'READY', processing: { jobId: 'restored-template-job' } }]); await h.flush();
  assert.equal(nodes(h.tree, node => node.type?.name === 'ReviewPlayer').length, 0); assert.ok(values.has(key));
  global.window.location.hash = '#create'; await h.event('hashchange');
  assert.equal(nodes(h.tree, node => node.type?.name === 'ReviewPlayer')[0].props.file.id, 'restored-output');
  assert.equal(values.has(key), false); assert.ok(h.requests.every(request => !request.method));
});

test('failed template retry dispatches the existing source job ID without requesting new footage', async t => {
  const h = harness(t); global.window.location.hash = '#create'; h.setJobs([source('failed-template-job', 'FAILED')]); await h.flush();
  nodes(h.tree, node => node.type?.name === 'QuickTemplates')[0].props.onRequest({ requestId: '11111111-1111-4111-8111-111111111111', templateId: 'footage-owls', title: 'Owls', query: 'Owls', jobId: 'failed-template-job' }); await h.flush();
  nodes(h.tree, node => node.type?.name === 'QuickTemplates')[0].props.onRetry(); await h.flush();
  const writes = h.requests.filter(request => request.method);
  assert.equal(writes.length, 1); assert.equal(writes[0].url, '/api/source-processing/run'); assert.deepEqual(JSON.parse(writes[0].body), { id: 'failed-template-job' });
});

test('Create has three dedicated workflow links without explanatory card paragraphs', async t => {
  const h = harness(t); global.window.location.hash = '#create'; await h.flush();
  const workflows = nodes(h.tree, node => node.props?.['aria-label'] === 'Creation workflows')[0];
  assert.deepEqual(nodes(workflows, node => node.type === 'a').map(text), ['Make a Reel', 'Clip a Video', 'Create a Video']);
  assert.deepEqual(nodes(workflows, node => node.type === 'a').map(node => node.props.href), ['#create', '#create?mode=clips', '#create?mode=video']);
  assert.equal(nodes(workflows, node => node.type === 'p').length, 0);
  const customTopic = nodes(h.tree, node => node.type?.name === 'QuickTemplates')[0].props.customTopicAction;
  assert.equal(text(customTopic), 'Your own topic');
});

for (const [workspaceHash, componentName, acceptedMessage] of [
  ['#create?mode=clips', 'SourceProcessor', 'Video queued. Follow its progress below.'],
  ['#create', 'StockReels', 'Footage fixture accepted; rendering queued.'],
  ['#create?mode=video', 'AICreation', 'Creation fixture accepted; writing queued.'],
]) test(`${componentName} acceptance closes its form and exposes Active progress in its creation workspace`, async t => {
  const h = harness(t); global.window.location.hash = '#create'; await h.flush();
  assert.ok(nodes(h.tree, node => node.props?.['aria-label'] === 'Jobs and progress')[0]);
  assert.equal(nodes(h.tree, node => node.props?.files)[0], undefined, 'Library remains a separate screen');
  global.window.location.hash = workspaceHash; await h.event('hashchange');
  if (componentName === 'StockReels') {
    nodes(h.tree, node => node.type?.name === 'QuickTemplates')[0].props.customTopicAction.props.onClick();
    await h.flush();
  }
  const workflow = nodes(h.tree, node => node.type?.name === componentName)[0]; assert.ok(workflow);
  h.setJobs([source('accepted-fixture', 'QUEUED')]);
  workflow.props.onStarted(acceptedMessage); await h.flush();
  assert.equal(global.window.location.hash, workspaceHash);
  assert.equal(nodes(h.tree, node => node.type?.name === componentName).length, 0);
  assert.equal(nodes(h.tree, node => node.props?.['data-studio-screen'] === 'create')[0].props.hidden, false);
  assert.equal(h.filter('Active · 1').selected, true); assert.match(h.text, /Video accepted-fixture/);
  const nav = nodes(h.tree, node => node.type === 'nav' && node.props['aria-label'] === 'Studio sections')[0];
  assert.equal(nodes(nav, node => node.type === 'a' && node.props.href === '#jobs').length, 0, 'There is no separate Jobs category');
  assert.equal(h.requests.length, 12); assert.ok(h.requests.every(request => !request.method), 'Parent acceptance only refreshes saved state; it cannot create/retry work');
});

test('new completion on Create keeps the owner there with Completed and Watch beside the inline jobs', async t => {
  const h = harness(t); global.window.location.hash = '#create';
  h.setJobs([source('inline-completion', 'PROCESSING')]);
  h.setFiles([{ id: 'finished-inline-file', title: 'Finished inline file', status: 'READY', processing: { jobId: 'inline-completion' } }]);
  await h.flush();
  h.setJobs([source('inline-completion', 'COMPLETED')]); await h.event('focus');
  assert.equal(global.window.location.hash, '#create');
  assert.equal(h.filter('Completed · 1').selected, true);
  assert.match(h.text, /finished\. Choose Watch video below/);
  assert.equal(nodes(h.tree, node => typeof node.props?.onClick === 'function' && /^Watch video/.test(text(node))).length, 1);
  assert.equal(nodes(h.tree, node => node.props?.files)[0], undefined);
  assert.ok(h.requests.every(request => !request.method));
});

test('completed jobs already saved before opening Create never redirect the owner', async t => {
  const h = harness(t); global.window.location.hash = '#create'; h.setJobs([source('older-completion', 'COMPLETED')]);
  await h.flush();
  assert.equal(global.window.location.hash, '#create'); assert.equal(h.filter('Completed · 1').selected, true);
  assert.doesNotMatch(h.text, /finished\. Choose Watch video below/);
});

test('a new completion never interrupts the separate Library but preserves completion navigation from Settings', async t => {
  const h = harness(t); h.setJobs([source('library-completion', 'PROCESSING')]); await h.flush();
  h.setJobs([source('library-completion', 'COMPLETED')]); await h.event('focus');
  assert.equal(global.window.location.hash, '#library'); assert.ok(nodes(h.tree, node => node.props?.files)[0]);
  assert.equal(nodes(h.tree, node => node.props?.['aria-label'] === 'Jobs and progress').length, 0);
  global.window.location.hash = '#settings'; await h.event('hashchange');
  h.setJobs([source('library-completion', 'COMPLETED'), source('settings-completion', 'PROCESSING')]); await h.event('focus');
  h.setJobs([source('library-completion', 'COMPLETED'), source('settings-completion', 'COMPLETED')]); await h.event('focus');
  assert.equal(global.window.location.hash, 'create'); assert.equal(h.filter('Completed · 2').selected, true);
});

test('legacy Jobs and storyboards bookmarks show only the inline list under Create', async t => {
  const h = harness(t); await h.flush();
  for (const hash of ['#jobs', '#storyboards']) {
    global.window.location.hash = hash; await h.event('hashchange');
    assert.equal(nodes(h.tree, node => node.props?.['data-studio-screen'] === 'create')[0].props.hidden, false);
    assert.equal(nodes(h.tree, node => node.props?.['aria-label'] === 'Jobs and progress').length, 1);
    const nav = nodes(h.tree, node => node.type === 'nav' && node.props['aria-label'] === 'Studio sections')[0];
    assert.deepEqual(nodes(nav, node => node.type === 'a').map(node => node.props.href), ['#create', '#library', '#insights', '#settings']);
    assert.equal(nodes(nav, node => node.props['aria-current'] === 'page')[0].props.href, '#create');
    assert.ok(h.requests.every(request => !request.method), 'Opening a bookmark does not start or retry a job');
    global.window.location.hash = '#library'; await h.event('hashchange');
  }
  assert.deepEqual(h.scrolls, [{ id: 'jobs', block: 'start' }, { id: 'jobs', block: 'start' }]);
  global.window.location.hash = '#create'; await h.event('hashchange');
  for (const hash of ['#storyboards', '#jobs', '#storyboards']) {
    global.window.location.hash = hash; await h.event('hashchange');
    assert.equal(nodes(h.tree, node => node.props?.['aria-label'] === 'Jobs and progress').length, 1);
  }
  assert.equal(h.scrolls.length, 5, 'Anchor navigation still scrolls when Create is already selected');
});

test('a playing review preview and its selected queue tab are not replaced by another job completing', async t => {
  const h = harness(t); global.window.location.hash = '#create';
  h.setJobs([source('watching', 'COMPLETED'), source('later-completion', 'PROCESSING')]);
  h.setFiles([{ id: 'watching-file', title: 'Watching file', status: 'READY', processing: { jobId: 'watching' } }]);
  await h.flush(); h.filter('Completed · 1').choose(); await h.flush();
  nodes(h.tree, node => typeof node.props?.onClick === 'function' && /^Watch video/.test(text(node)))[0].props.onClick(); await h.flush();
  const preview = nodes(h.tree, node => node.type?.name === 'ReviewPlayer')[0]; assert.equal(preview.props.file.id, 'watching-file');
  h.filter('Active · 1').choose(); await h.flush();
  h.setJobs([source('watching', 'COMPLETED'), source('later-completion', 'COMPLETED')]); await h.event('focus');
  assert.equal(global.window.location.hash, '#create');
  assert.equal(h.filter('Active · 0').selected, true, 'Completion does not switch the background tab beneath an open player');
  assert.equal(nodes(h.tree, node => node.type?.name === 'ReviewPlayer')[0].props.file.id, preview.props.file.id);
});
