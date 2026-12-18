const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');
const project = path.resolve(__dirname, '..');
require('ts-node').register({ project: path.join(project, 'tsconfig.json'), transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node' } });
const illustration = require('../src/lib/bookIllustrationProvider');
const vision = require('../src/lib/bookVisualVerification');
const hosted = require('../src/lib/hostedBookAction');
const writing = require('../src/lib/writingModel');
const { WritingWaitError } = require('../src/lib/groqWriter');
const generated = require('../src/lib/generatedScene');
const preparation = require('../src/lib/bookMotionPreparation');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'phoenix-generated-scene-'));
const picture = fs.readFileSync(path.join(project, 'public/book-story-art/crow-pitcher-3.jpg'));
const realFetch = global.fetch;
global.fetch = async () => assert.fail('This check cannot contact an external service');
after(() => {
  global.fetch = realFetch;
  assert.ok(temporary.startsWith(path.resolve(os.tmpdir()) + path.sep));
  fs.rmSync(temporary, { recursive: true, force: true });
});
const verdict = () => ({ subject: true, motion: true, outcome: true, coherent: true, observations: ['The beak opens while the pebble falls relative to the rim.'], contradictions: [] });

test('a moving scene requires strict observed subject, motion, outcome and continuity evidence', async () => {
  const oldSettings = illustration.requireBookIllustrationSettings, oldVision = vision.requestBookIllustrationVision;
  illustration.requireBookIllustrationSettings = () => ({ provider: 'cloudflare' });
  try {
    for (const field of ['subject', 'motion', 'outcome', 'coherent']) {
      vision.requestBookIllustrationVision = async () => ({ ...verdict(), [field]: false });
      assert.equal((await generated.checkGeneratedMotion(picture, 'The crow drops a pebble.', 'A crow beside a pitcher')).matches, false);
    }
    vision.requestBookIllustrationVision = async (_settings, _image, prompt) => {
      assert.match(prompt, /chronological order/); assert.match(prompt, /camera zooms/); return JSON.stringify(verdict());
    };
    assert.equal((await generated.checkGeneratedMotion(picture, 'The crow drops a pebble.', 'A crow beside a pitcher')).matches, true);
    for (const invalid of [ { ...verdict(), motion: 'true' }, { ...verdict(), observations: [] }, { ...verdict(), observations: [' '] }, { ...verdict(), contradictions: Array(5).fill('Contradiction') } ]) {
      vision.requestBookIllustrationVision = async () => invalid;
      await assert.rejects(generated.checkGeneratedMotion(picture, 'A pebble drops.', 'A clay pitcher'), /evidence/);
    }
  } finally { illustration.requireBookIllustrationSettings = oldSettings; vision.requestBookIllustrationVision = oldVision; }
});

test('a quota retry reuses identical JPEG bytes and does not create another reference or provider identity', async () => {
  const oldSettings = illustration.requireBookIllustrationSettings, oldImage = illustration.generateBookIllustration, oldGenerate = hosted.generateHostedBookAction;
  const images = []; let imageCalls = 0;
  illustration.requireBookIllustrationSettings = () => ({ provider: 'cloudflare' });
  illustration.generateBookIllustration = async () => { imageCalls++; return picture; };
  hosted.generateHostedBookAction = async input => { images.push(Buffer.from(input.image)); throw new WritingWaitError('Free animation quota exhausted', 60000, { step: 'animation', provider: 'Wan', reason: 'quota' }); };
  try {
    const input = { directory: fs.mkdtempSync(path.join(temporary, 'retry-')), sceneIndex: 0, narration: 'The crow drops a pebble into the pitcher.', visualPrompt: 'The same crow holds a small grey pebble above the open pitcher.' };
    for (let i = 0; i < 2; i++) await assert.rejects(generated.prepareGeneratedScene(input), e => e.wait?.scene === 1 && e.wait.step === 'animation');
    assert.equal(imageCalls, 1);
    assert.deepEqual(images[0], images[1], 'Cached JPEG must be byte-identical, including quantization');
  } finally { illustration.requireBookIllustrationSettings = oldSettings; illustration.generateBookIllustration = oldImage; hosted.generateHostedBookAction = oldGenerate; }
});

test('independent moving shots split only at complete source sentences, keeping every word in order', () => {
  const narration = 'Dr. Lane lifted the lantern beside the gate. The children followed her across the bridge.';
  const input = [{ title: 'The crossing', narration, visualPrompt: 'A lantern at a bridge.', performance: { type: 'hosted', source: 4 } }];
  const shots = preparation.bookMotionShots(input);
  assert.equal(shots.length, 2);
  assert.equal(shots.map(s => s.narration).join(' '), narration);
  assert.ok(shots.every(s => s.performance.source === 4));
  assert.equal(new Set(shots.map(s => s.visualPrompt)).size, 2);
  assert.ok(shots.every(s => s.visualPrompt.endsWith(JSON.stringify(s.narration))));
  const single = { ...input[0], narration: 'The children crossed the bridge with Dr. Lane and held the lantern above the dark water.' };
  assert.equal(preparation.bookMotionShots([single]).length, 1, 'Do not cut a sentence arbitrarily to meet a time limit');
  assert.ok(preparation.bookMotionShots(Array(8).fill(input[0])).length === 8, 'Keep the existing eight-shot contract');
});

test('a definitely unsupported generated action gets one repair and is then omitted durably', async () => {
  const oldSettings = illustration.requireBookIllustrationSettings, oldImage = illustration.generateBookIllustration, oldGenerate = hosted.generateHostedBookAction;
  let attempts = 0;
  illustration.requireBookIllustrationSettings = () => ({ provider: 'cloudflare' });
  illustration.generateBookIllustration = async () => picture;
  hosted.generateHostedBookAction = async () => { attempts++; throw new hosted.HostedBookActionUnsupportedError('Cannot perform action'); };
  try {
    const input = { directory: fs.mkdtempSync(path.join(temporary, 'unsupported-')), sceneIndex: 0, narration: 'The crow performs a required physical action.', visualPrompt: 'One illustrated crow beside its original pitcher.' };
    assert.equal(await generated.prepareGeneratedScene(input), undefined);
    assert.equal(attempts, 2);
    assert.equal(await generated.prepareGeneratedScene(input), undefined);
    assert.equal(attempts, 2, 'Do not resubmit the same rejected scene on every worker retry');
  } finally { illustration.requireBookIllustrationSettings = oldSettings; illustration.generateBookIllustration = oldImage; hosted.generateHostedBookAction = oldGenerate; }
});

test('unsupported shots are excluded only with a coherent remaining opening and ending', async () => {
  const oldGenerate = generated.prepareGeneratedScene, oldSession = writing.withWritingSession, oldWriter = writing.generateWritingModel;
  const scenes = ['The crow found water beyond its reach.', 'It remembered a distant journey through the hills.', 'The crow drank after the water rose.'].map((narration, source) => ({ title: 'Scene ' + source, narration, visualPrompt: 'Original illustrated scene ' + source, performance: { type: 'hosted', source } }));
  const passed = { opening: true, ending: true, faithful: true, issues: [] };
  let verdict = passed, allowEnd = true;
  generated.prepareGeneratedScene = async ({ sceneIndex }) => sceneIndex === 1 || (!allowEnd && sceneIndex === 2) ? undefined : { clip: 'hosted-action-' + 'a'.repeat(64) + '.mp4' };
  writing.withWritingSession = async work => work();
  writing.generateWritingModel = async body => { assert.match(body.prompt, /Retained scenes/); assert.ok(!body.prompt.split('Retained scenes: ')[1].includes('distant journey')); return Response.json({ response: JSON.stringify(verdict) }); };
  try {
    const output = await preparation.prepareMovingBookScenes(temporary, scenes, async () => {});
    assert.deepEqual(output.map(s => s.performance.source), [0, 2]);
    assert.equal(scenes.length, 3); assert.ok(scenes[1].narration.includes('distant'));
    assert.deepEqual(await preparation.verifyShortenedBookScenes(scenes, [scenes[0], scenes[2]]), [scenes[0], scenes[2]]);
    await assert.rejects(preparation.verifyShortenedBookScenes(scenes, [scenes[2], scenes[0]]), /order/);
    await assert.rejects(preparation.verifyShortenedBookScenes(scenes, [{ ...scenes[0], narration: 'The crow received magic water.' }, scenes[2]]), /changed/);
    verdict = { ...passed, ending: false, issues: ['The outcome was removed.'] };
    await assert.rejects(preparation.prepareMovingBookScenes(temporary, scenes, async () => {}), /complete story/);
    allowEnd = false;
    await assert.rejects(preparation.prepareMovingBookScenes(temporary, scenes, async () => {}), /Too little/);
  } finally { generated.prepareGeneratedScene = oldGenerate; writing.withWritingSession = oldSession; writing.generateWritingModel = oldWriter; }
});
