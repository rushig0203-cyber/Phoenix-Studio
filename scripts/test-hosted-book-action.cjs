const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, beforeEach, after } = require('node:test');
const project = path.resolve(__dirname, '..');
require('ts-node').register({ project: path.join(project, 'tsconfig.json'), transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node' } });
const api = require('../src/lib/hostedBookAction');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'phoenix-hosted-book-'));
const image = fs.readFileSync(path.join(project, 'public/book-story-art/crow-pitcher-3.jpg'));
const movie = fs.readFileSync(path.join(project, 'public/book-story-art/lion-lifts-paw.mp4'));
const realFetch = global.fetch, id = 'a'.repeat(32), dirId = 'b'.repeat(64), seed = 1456;
const origin = api.HOSTED_BOOK_ACTION_ORIGIN;
const resultFile = { path: `/tmp/gradio/${dirId}/result.mp4`, url: `${origin}/gradio_api/file=/tmp/gradio/${dirId}/result.mp4`, is_stream: false };
const schema = () => ({ named_endpoints: { '/generate_video': { api_visibility: 'public', parameters: ['input_image', 'prompt', 'steps', 'negative_prompt', 'duration_seconds', 'guidance_scale', 'guidance_scale_2', 'seed', 'randomize_seed'].map(parameter_name => ({ parameter_name })), returns: [{ component: 'Video' }, { component: 'Slider' }] } } });
let input, calls, mode;
const event = (kind, data) => `event: ${kind}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`;
const jsonFiles = () => fs.readdirSync(input.directory).filter(name => name.endsWith('.mp4.json'));
const state = () => { const filename = path.join(input.directory, jsonFiles()[0]); return { filename, value: JSON.parse(fs.readFileSync(filename, 'utf8')) }; };
beforeEach(() => {
  input = { directory: fs.mkdtempSync(path.join(temporary, 'scene-')), sceneIndex: 0, image, prompt: 'The illustrated crow opens its beak and releases the pebble into the pitcher. Fixed camera.', seed, desiredSeconds: 5 };
  calls = []; mode = 'complete';
  global.fetch = async (value, options = {}) => {
    const url = new URL(value); calls.push({ url, options });
    assert.equal(url.origin, origin); assert.equal(options.credentials, 'omit'); assert.equal(options.redirect, 'error');
    assert.equal(new Headers(options.headers).has('Authorization'), false);
    assert.equal(new Headers(options.headers).has('Cookie'), false);
    if (url.pathname === '/gradio_api/info') return Response.json(schema());
    if (url.pathname === '/gradio_api/upload') return Response.json([`/tmp/gradio/${dirId}/book-scene-1.jpg`]);
    if (url.pathname === '/gradio_api/call/generate_video') {
      if (mode === 'uncertain') throw Error('Network confirmation lost');
      return Response.json({ event_id: id });
    }
    if (url.pathname.endsWith('/' + id)) {
      if (mode === 'timeout') throw Object.assign(Error('Polling timed out'), { name: 'TimeoutError' });
      if (mode === 'poll-limit') return new Response('too many requests', { status: 429, headers: { 'retry-after': '2' } });
      if (mode === 'quota') return new Response(event('error', 'Free quota exhausted. Try again in 00:15:00.'));
      if (mode === 'capacity') return new Response(event('error', 'No GPU is available currently.'));
      if (mode === 'unsupported') return new Response(event('error', 'This input could not be processed.'));
      if (mode === 'access') return new Response(event('error', 'Authentication required.'));
      return new Response(event('heartbeat', null) + event('complete', [{ video: resultFile }, seed]));
    }
    if (url.pathname.startsWith('/gradio_api/file=')) return new Response(movie);
    assert.fail('Unexpected route ' + url.pathname);
  };
});
after(() => {
  global.fetch = realFetch;
  assert.ok(temporary.startsWith(path.resolve(os.tmpdir()) + path.sep));
  fs.rmSync(temporary, { recursive: true, force: true });
});

test('the anonymous video adapter requires the public image-to-video signature and rejects unsafe files', () => {
  api.assertHostedBookActionSchema(schema());
  const changed = schema(); changed.named_endpoints['/generate_video'].parameters[0].parameter_name = 'token';
  assert.throws(() => api.assertHostedBookActionSchema(changed), /changed/);
  assert.equal(api.hostedBookActionUrl(resultFile).href, resultFile.url);
  for (const bad of [ { ...resultFile, url: 'https://example.com/result.mp4' }, { ...resultFile, path: '/etc/passwd' }, { ...resultFile, url: resultFile.url + '?token=secret' }, { ...resultFile, is_stream: true } ]) assert.throws(() => api.hostedBookActionUrl(bad), /invalid|Unsafe/);
});

test('one anonymous submission yields a decoded clip with the basename accepted by Books and News', async () => {
  const clip = await api.generateHostedBookAction(input);
  assert.match(clip, /^hosted-action-[a-f0-9]{64}\.mp4$/);
  assert.deepEqual(fs.readFileSync(path.join(input.directory, clip)), movie);
  assert.equal(calls.filter(c => c.url.pathname === '/gradio_api/call/generate_video').length, 1);
  const saved = state().value;
  assert.equal(saved.status, 'complete'); assert.equal(saved.eventId, id); assert.match(saved.sha256, /^[a-f0-9]{64}$/);
  calls = []; assert.equal(await api.generateHostedBookAction(input), clip); assert.equal(calls.length, 0);
});

test('a timed-out poll resumes the accepted event without repeating upload or generation', async () => {
  mode = 'timeout';
  await assert.rejects(api.generateHostedBookAction(input), e => e.wait?.step === 'animation');
  assert.equal(state().value.eventId, id); assert.equal(state().value.status, 'pending');
  calls = []; mode = 'complete'; await api.generateHostedBookAction(input);
  assert.deepEqual(calls.map(c => c.url.pathname), ['/gradio_api/call/generate_video/' + id, new URL(resultFile.url).pathname]);
});

test('a polling rate limit retains the accepted event while a terminal quota waits for a fresh allowance', async () => {
  mode = 'poll-limit';
  await assert.rejects(api.generateHostedBookAction(input), e => e.wait?.reason === 'quota' && !e.wait.resetAt);
  let s = state(); assert.equal(s.value.eventId, id); s.value.nextAt = Date.now() - 1; fs.writeFileSync(s.filename, JSON.stringify(s.value));
  calls = []; mode = 'complete'; await api.generateHostedBookAction(input);
  assert.ok(calls.every(c => c.options.method !== 'POST'));
  input = { ...input, seed: seed + 1 }; mode = 'quota';
  await assert.rejects(api.generateHostedBookAction(input), e => e.wait?.reason === 'quota' && e.retryAfterMs === 900000 && !!e.wait.resetAt);
  const values = jsonFiles().map(name => JSON.parse(fs.readFileSync(path.join(input.directory, name), 'utf8')));
  assert.equal(values.find(v => v.status === 'waiting').eventId, undefined);
});

test('temporary GPU capacity is kept queued and never classified as unsupported content', async () => {
  mode = 'capacity';
  await assert.rejects(api.generateHostedBookAction(input), e => e.wait?.step === 'animation' && e.wait.reason === 'retry' && !e.wait.resetAt);
  assert.equal(state().value.status, 'waiting');
});

test('uncertain submission and access requirements never cause an automatic duplicate request', async () => {
  mode = 'uncertain'; await assert.rejects(api.generateHostedBookAction(input), /confirmation lost/);
  assert.equal(state().value.status, 'submitting');
  calls = []; mode = 'complete'; await assert.rejects(api.generateHostedBookAction(input), /not confirmed/); assert.equal(calls.length, 0);
  input = { ...input, directory: fs.mkdtempSync(path.join(temporary, 'access-')) }; mode = 'access';
  await assert.rejects(api.generateHostedBookAction(input), e => e.code === 'PHOENIX_WRITER_CONFIGURATION');
  calls = []; await assert.rejects(api.generateHostedBookAction(input), /needs access/); assert.equal(calls.length, 0);
});

test('a corrupt accepted clip is redownloaded from the same completed output without a second task', async () => {
  const clip = await api.generateHostedBookAction(input);
  fs.writeFileSync(path.join(input.directory, clip), Buffer.from('corrupted'));
  calls = []; assert.equal(await api.generateHostedBookAction(input), clip);
  assert.deepEqual(calls.map(c => c.url.pathname), [new URL(resultFile.url).pathname]);
});

test('a confirmed unsupported action has a distinct repair signal and remains durable', async () => {
  mode = 'unsupported';
  await assert.rejects(api.generateHostedBookAction(input), e => e instanceof api.HostedBookActionUnsupportedError);
  assert.equal(state().value.status, 'failed'); calls = [];
  await assert.rejects(api.generateHostedBookAction(input), e => e instanceof api.HostedBookActionUnsupportedError); assert.equal(calls.length, 0);
});

test('quota countdowns use only a confirmed reset and preserve the affected scene', () => {
  const known = api.hostedBookActionWait('Free quota exhausted. Try again in 01:02:03.', new Headers(), 2, 1000);
  assert.equal(known.wait.scene, 3); assert.equal(known.retryAfterMs, 3723000); assert.equal(known.wait.resetAt, new Date(3724000).toISOString());
  const retry = api.hostedBookActionWait('too many requests', new Headers({ 'retry-after': '30' }), 0, 1000);
  assert.equal(retry.retryAfterMs, 30000); assert.equal(retry.wait.resetAt, undefined);
});
