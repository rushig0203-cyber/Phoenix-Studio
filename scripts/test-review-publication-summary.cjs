const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { test, after, beforeEach } = require('node:test');
const project = path.resolve(__dirname, '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phoenix-publication-summary-tests-'));
const publicationRoot = path.join(root, 'private-publications');
process.env.PHOENIX_PUBLISH_STORAGE = publicationRoot;
require('ts-node').register({ project: path.join(project, 'tsconfig.json'), transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node' } });
require('tsconfig-paths').register({ baseUrl: project, paths: { '@/*': ['src/*'] } });
process.chdir(root);
const reviews = require(path.join(project, 'src/lib/reviewFiles.ts'));
const summaries = require(path.join(project, 'src/lib/reviewPublicationSummary.ts'));
const route = require(path.join(project, 'src/app/api/review-files/route.ts'));
const originalFetch = global.fetch;
global.fetch = () => { throw new Error('Summary must not contact any provider'); };
let file;

function recordPath(id, platform, kind, scope) { return path.join(publicationRoot, `${id}-${platform}${kind === 'story' ? '-story' : ''}${scope ? '-acct-' + scope : ''}.json`); }
function fingerprint(filename) { const stat = fs.statSync(filename); return Object.fromEntries(['size', 'mtimeMs', 'ctimeMs', 'ino', 'dev'].map(key => [key, stat[key]])); }
function parent(platform, patch = {}) {
  return { version: 1, id: crypto.randomUUID(), reviewId: file.id, platform, status: 'COMPLETE', phase: 'complete', renderTarget: 'instagram',
    fingerprint: fingerprint(reviews.outputPath(file.id, 'instagram')), remoteId: platform === 'instagram' ? '17890000123456789' : 'Abcdef_1234',
    remoteUrl: platform === 'instagram' ? 'https://www.instagram.com/reel/Fixture123/?access_token=PRIVATE#private' : 'https://www.youtube.com/watch?v=Abcdef_1234&secret=PRIVATE',
    updatedAt: '2026-10-08T12:00:00.000Z', accountId: 'PRIVATE ACCOUNT', caption: 'PRIVATE CAPTION', session: 'PRIVATE SESSION', token: 'PRIVATE TOKEN', ...patch };
}
function write(platform, value, kind, scope) { fs.writeFileSync(recordPath(file.id, platform, kind, scope), typeof value === 'string' ? value : JSON.stringify(value)); }
beforeEach(async () => {
  fs.mkdirSync(publicationRoot, { recursive: true });
  file = reviews.makeReviewFile({ title: 'Summary fixture', targets: ['instagram'], audience: 'general', source: { kind: 'upload', filename: 'test.mp4', licence: 'Test only' }, quality: { audio: 'no-audio', captions: [], hashtags: [], checks: [] } });
  await reviews.ensureReviewFolders();
  file.status = 'READY'; file.outputs.instagram = { filename: `${file.id}-instagram.mp4`, duration: 45, width: 720, height: 1280 };
  fs.writeFileSync(reviews.outputPath(file.id, 'instagram'), Buffer.from('isolated fake video fixture; no decoder'));
});

test('missing parent records remain Generated without creating a publication folder or dispatching work', async () => {
  const before = fs.readdirSync(publicationRoot);
  assert.deepEqual(await summaries.reviewPublicationSummary(file.id), { status: 'GENERATED', postedTo: [] });
  assert.deepEqual(fs.readdirSync(publicationRoot), before);
});
test('the library endpoint is read-only instead of buffering legacy multi-gigabyte uploads', async () => {
  assert.deepEqual(Object.keys(route), ['GET']);
  const request = new Request('http://localhost:3000/api/review-files');
  request.formData = request.arrayBuffer = () => { throw new Error('Library listing must not consume media'); };
  const response = await route.GET(request);
  assert.equal(response.status, 200);
  assert.ok(Array.isArray(await response.json()));
});

test('legacy edited clips retain their episode folder after ancestors move to Trash without rewriting history', async () => {
  file.processing = { jobId: crypto.randomUUID(), start: 140, end: 260, format: '9:16',
    score: 80, rank: 1, reason: 'Fixture episode', status: 'COMPLETED' };
  file.source.filename = 'Severance_Season_7_Episode_1.mp4';
  const firstEdit = { ...file, id: crypto.randomUUID(), title: 'Edited ending', editedFrom: file.id, processing: undefined };
  const secondEdit = { ...firstEdit, id: crypto.randomUUID(), title: 'Edited ending again', editedFrom: firstEdit.id };
  await reviews.saveReviewFile(file);
  await reviews.saveReviewFile(firstEdit);
  await reviews.saveReviewFile(secondEdit);
  await reviews.removeReviewFile(file.id);
  await reviews.removeReviewFile(firstEdit.id);
  const index = path.join(reviews.reviewRoot(), 'index.json'), before = fs.readFileSync(index, 'utf8');
  const expected = { id: file.processing.jobId, title: 'Severance Season 7 Episode 1', start: 140 };
  const response = await route.GET(new Request('http://localhost:3000/api/review-files'));
  const visible = await response.json();
  assert.equal(visible.some(item => [file.id, firstEdit.id].includes(item.id)), false);
  assert.deepEqual(visible.find(item => item.id === secondEdit.id).episode, expected);
  const editable = await reviews.getReviewFile(secondEdit.id);
  assert.deepEqual(editable.episode, expected, 'The editor receives folder metadata to retain in its next export');
  assert.equal(await reviews.getReviewFile(file.id), null, 'Trashed originals remain unavailable for playback and publishing');
  const trashedResponse = await route.GET(new Request('http://localhost:3000/api/review-files?trash=1'));
  const trashed = await trashedResponse.json();
  assert.deepEqual(trashed.find(item => item.id === firstEdit.id).episode, expected);
  assert.equal(trashed.some(item => item.id === secondEdit.id), false);
  assert.equal(fs.readFileSync(index, 'utf8'), before, 'Listing and editing-state lookup are read-only');
  assert.equal(firstEdit.episode, undefined);
});
test('only a completed matching parent upload with its exact output fingerprint is Posted', async () => {
  write('instagram', parent('instagram')); write('youtube', parent('youtube'));
  const result = await summaries.reviewPublicationSummary(file.id);
  assert.equal(result.status, 'POSTED');
  assert.deepEqual(result.postedTo.map(post => post.platform), ['instagram', 'youtube']);
  assert.deepEqual(result.postedTo.map(post => post.remoteUrl), ['https://www.instagram.com/reel/Fixture123/', 'https://www.youtube.com/watch?v=Abcdef_1234']);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|accountId|caption|session|token|fingerprint/);
  assert.equal(result.inspectionIssue, undefined);
});

test('Library preserves each confirmed account and excludes scoped Stories or mismatched account hashes', async () => {
  const accountId = 'PRIVATE SECOND ACCOUNT';
  const scope = crypto.createHash('sha256').update(accountId).digest('hex').slice(0, 32);
  write('instagram', parent('instagram', { status: 'FAILED', phase: 'created' }));
  write('instagram', parent('instagram', { scope, accountId, kind: 'story' }), 'story', scope);
  write('youtube', parent('youtube', { scope, accountId: 'PRIVATE WRONG ACCOUNT' }), undefined, scope);
  const before = await summaries.reviewPublicationSummary(file.id);
  assert.deepEqual(before, { status: 'GENERATED', postedTo: [], inspectionIssue: true });
  write('youtube', parent('youtube', { scope, accountId }), undefined, scope);
  write('instagram', parent('instagram', { scope, accountId, remoteId: '17890000987654321' }), undefined, scope);
  await reviews.saveReviewFile(file);
  const response = await route.GET(new Request('http://localhost:3000/api/review-files'));
  const summary = (await response.json()).find(item => item.id === file.id).publication;
  assert.equal(summary.status, 'POSTED');
  assert.deepEqual(summary.postedTo.map(post => post.remoteId), ['17890000987654321', 'Abcdef_1234']);
  assert.doesNotMatch(JSON.stringify(summary), /PRIVATE|accountId|scope/);
  write('instagram', parent('instagram'));
  assert.deepEqual((await summaries.reviewPublicationSummary(file.id)).postedTo.map(post => post.remoteId),
    ['17890000123456789', '17890000987654321', 'Abcdef_1234']);
});

test('Facebook Page publishing has its own destination record and reuses an existing output fingerprint', async () => {
  const remoteId = '9988776655443322';
  write('facebook', parent('facebook', { remoteId, remoteUrl: `https://www.facebook.com/FixturePage/videos/${remoteId}/?private=discard` }));
  const result = await summaries.reviewPublicationSummary(file.id);
  assert.equal(result.status, 'POSTED'); assert.deepEqual(result.postedTo.map(post => post.platform), ['facebook']);
  assert.equal(result.postedTo[0].remoteUrl, `https://www.facebook.com/FixturePage/videos/${remoteId}/`);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|discard|caption|token|fingerprint/);
  for (const remoteUrl of [`https://www.facebook.com/reel/123/`, `https://evil.example/reel/${remoteId}`, `https://token@www.facebook.com/reel/${remoteId}`]) {
    write('facebook', parent('facebook', { remoteId, remoteUrl }));
    assert.equal((await summaries.reviewPublicationSummary(file.id)).postedTo[0].remoteUrl, undefined);
  }
  for (const status of ['PROCESSING', 'NEEDS_CHECK', 'FAILED']) {
    write('facebook', parent('facebook', { remoteId, status, phase: 'processing' }));
    assert.equal((await summaries.reviewPublicationSummary(file.id)).status, 'GENERATED');
  }
  write('facebook', parent('facebook', { remoteId, renderTarget: 'facebook' }));
  assert.equal((await summaries.reviewPublicationSummary(file.id)).inspectionIssue, true);
});
test('queued, uploading, processing, failed and needs-check parents never count as posted even with a remote ID', async () => {
  for (const status of ['QUEUED', 'UPLOADING', 'PROCESSING', 'FAILED', 'NEEDS_CHECK']) {
    write('instagram', parent('instagram', { status, phase: 'processing' }));
    assert.equal((await summaries.reviewPublicationSummary(file.id)).status, 'GENERATED');
  }
});
test('a successful Story without a successful parent Reel never moves a video into Posted', async () => {
  for (const story of [{ kind: 'story', parentReelId: crypto.randomUUID() }, { kind: 'story', standaloneStory: true }]) {
    write('instagram', parent('instagram', story), 'story');
    assert.deepEqual(await summaries.reviewPublicationSummary(file.id), { status: 'GENERATED', postedTo: [] });
  }
  write('instagram', parent('instagram', { kind: 'story' }));
  assert.equal((await summaries.reviewPublicationSummary(file.id)).status, 'GENERATED');
});
test('complete records with invalid IDs, phase, ownership, schema or fingerprint are unconfirmed, not Posted', async () => {
  for (const patch of [{ remoteId: '' }, { remoteId: 'not-instagram-id' }, { phase: 'publishing' }, { reviewId: crypto.randomUUID() }, { platform: 'youtube' }, { version: 2 }, { id: '../outside' }, { fingerprint: undefined }, { renderTarget: '../outside' }]) {
    write('instagram', parent('instagram', patch));
    const result = await summaries.reviewPublicationSummary(file.id);
    assert.equal(result.status, 'GENERATED'); assert.equal(result.inspectionIssue, true);
  }
});
test('an in-place edited output is Generated with a separate earlier-version posting note', async () => {
  write('instagram', parent('instagram'));
  fs.appendFileSync(reviews.outputPath(file.id, 'instagram'), ' changed video');
  const result = await summaries.reviewPublicationSummary(file.id);
  assert.equal(result.status, 'GENERATED'); assert.deepEqual(result.postedTo, []);
  assert.deepEqual(result.previouslyPostedTo.map(post => post.platform), ['instagram']);
  assert.equal(result.inspectionIssue, undefined);
});
test('a missing old output retains past-post information without marking a missing/new output posted', async () => {
  write('instagram', parent('instagram'));
  fs.unlinkSync(reviews.outputPath(file.id, 'instagram'));
  const result = await summaries.reviewPublicationSummary(file.id);
  assert.equal(result.status, 'GENERATED'); assert.equal(result.previouslyPostedTo.length, 1);
});
test('corrupt or oversized records are bounded and cannot hide another platform’s valid completed upload', async () => {
  write('instagram', '{broken'); write('youtube', parent('youtube'));
  let result = await summaries.reviewPublicationSummary(file.id);
  assert.equal(result.status, 'POSTED'); assert.equal(result.inspectionIssue, true); assert.equal(result.postedTo[0].platform, 'youtube');
  write('instagram', ' '.repeat(64 * 1024 + 1));
  result = await summaries.reviewPublicationSummary(file.id);
  assert.equal(result.status, 'POSTED'); assert.equal(result.inspectionIssue, true);
});
test('public links never expose unknown hosts, credentials, invalid paths or tracking strings', async () => {
  for (const url of ['http://www.instagram.com/reel/Fixture123/', 'https://evil.example/reel/Fixture123/', 'https://private:token@www.instagram.com/reel/Fixture123/', 'https://www.instagram.com/accounts/login/?token=PRIVATE']) {
    write('instagram', parent('instagram', { remoteUrl: url }));
    const result = await summaries.reviewPublicationSummary(file.id);
    assert.equal(result.status, 'POSTED'); assert.equal(result.postedTo[0].remoteUrl, undefined);
  }
});
test('unsafe review IDs never read outside the intended record paths', async () => {
  for (const id of ['../outside', '', 'not-a-uuid']) assert.deepEqual(await summaries.reviewPublicationSummary(id), { status: 'GENERATED', postedTo: [], inspectionIssue: true });
});
test('GET decoration is fresh, no-store and does not save posting history into review metadata', async () => {
  await reviews.saveReviewFile(file); write('instagram', parent('instagram'));
  const index = path.join(reviews.reviewRoot(), 'index.json'); const before = fs.readFileSync(index, 'utf8');
  const response = await route.GET(new Request('http://localhost:3000/api/review-files'));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const values = await response.json(); const decorated = values.find(item => item.id === file.id);
  assert.equal(decorated.publication.status, 'POSTED');
  assert.equal(fs.readFileSync(index, 'utf8'), before); assert.equal(file.publication, undefined);
  assert.equal((await reviews.getReviewFile(file.id)).publication, undefined);
  write('instagram', parent('instagram', { status: 'FAILED', phase: 'session' }));
  const next = await route.GET(new Request('http://localhost:3000/api/review-files'));
  assert.equal((await next.json()).find(item => item.id === file.id).publication.status, 'GENERATED');
});
after(() => {
  global.fetch = originalFetch; process.chdir(project);
  assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
  assert.ok(path.basename(root).startsWith('phoenix-publication-summary-tests-'));
  fs.rmSync(root, { recursive: true, force: true });
});
