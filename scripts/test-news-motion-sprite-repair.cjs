const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const test = require('node:test');

const project = path.resolve(process.argv[2] ?? '.');
const filename = process.argv[3]
  ? path.resolve(process.argv[3])
  : path.join(project, 'src/lib/newsMotionLayers.ts');
const projectRequire = createRequire(path.join(project, 'package.json'));
const ts = projectRequire('typescript');
const sharp = projectRequire('sharp');
sharp.concurrency(1);

const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  fileName: filename,
  reportDiagnostics: true,
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    esModuleInterop: true,
  },
});
assert.deepEqual(compiled.diagnostics, []);

const size = { width: 576, height: 1024 };
const plan = {
  separable: true,
  subject: 'blue bird',
  mode: 'glide',
  placement: [250, 300, 400, 260],
  backdrop: 'Low mountain horizon and a pale, uncluttered blue sky.',
};
const narration = 'A bird crosses the scene.';

async function fixtures() {
  const plate = await sharp({ create: { ...size, channels: 3, background: '#9bafbb' } }).jpeg().toBuffer();
  const replacementPlate = await sharp({ create: { ...size, channels: 3, background: '#c3b8a9' } }).jpeg().toBuffer();
  const footer = await sharp({ create: { ...size, height: 200, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const borderedPlate = await sharp(plate).composite([{ input: footer, left: 0, top: size.height - 200 }]).jpeg().toBuffer();
  const sprite = (color) => sharp(Buffer.from(
    '<svg width="576" height="1024" xmlns="http://www.w3.org/2000/svg">'
    + '<rect width="576" height="1024" fill="#00ff00"/>'
    + `<ellipse cx="288" cy="500" rx="135" ry="143" fill="${color}"/>`
    + '<ellipse cx="235" cy="460" rx="36" ry="60" fill="#2a507e"/>'
    + '</svg>')).png().toBuffer();
  return { plate, replacementPlate, borderedPlate, original: await sprite('#3d76a3'), repaired: await sprite('#4040ed') };
}

function bind(images, options = {}) {
  const calls = [];
  const plates = [];
  const composites = [];
  const module = { exports: {} };
  const resolveModule = (name) => {
    if (name === './bookIllustrationProvider') return {
      async generateBookIllustration(_settings, { seed, reference }) {
        calls.push(seed);
        if (seed === options.generateErrorSeed) throw options.providerError;
        if (seed === 51 || seed === 54) {
          assert.equal(reference, undefined, 'a clean backdrop is generated without the subject reference');
          if (options.borderedBackdrops?.[seed === 51 ? 0 : 1]) return images.borderedPlate;
          return seed === 51 ? images.plate : images.replacementPlate;
        }
        assert.equal(reference, images.plate, 'both sprite attempts use the same original painted reference');
        if (seed === 52) return options.badSilhouette ? images.plate : images.original;
        assert.equal(seed, 53, 'only one additional sprite may be generated');
        return images.repaired;
      },
    };
    if (name === './bookVisualVerification') return {
      async requestBookIllustrationVision(_settings, jpeg, prompt) {
        assert.equal(jpeg[0], 0xff);
        if (!prompt.startsWith('Look only at what is visibly painted')) return plan;
        plates.push(jpeg);
        return { clear: options.clearBackdrops?.[plates.length - 1] ?? true };
      },
      async checkBookIllustration(_settings, jpeg, actualNarration, _description, kind) {
        assert.equal(actualNarration, narration);
        assert.equal(kind, 'news-motion');
        const converted = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
        const pixel = (x, y) => [...converted.data.subarray((y * converted.info.width + x) * 3, (y * converted.info.width + x) * 3 + 3)];
        composites.push({ corner: pixel(8, 8), centre: pixel(130, 219) });
        if (composites.length === options.verdictErrorCheck) throw options.providerError;
        return { matches: options.matches?.[composites.length - 1] ?? true, reason: 'Painted bird does not match.' };
      },
    };
    // All integrations with the illustration provider are intercepted above.
    assert.ok(name === 'sharp' || name === 'node:crypto', `Unexpected dependency: ${name}`);
    return projectRequire(name);
  };
  new Function('require', 'module', 'exports', compiled.outputText)(resolveModule, module, module.exports);
  const run = () => module.exports.prepareNewsMotionLayers({}, {
    reference: images.plate,
    narration,
    subjectDescription: 'A clear blue bird',
    seed: 50,
  });
  return { run, calls, plates, composites };
}

test('one rejected composite is repainted once and checked again against the same backdrop', async () => {
  const attempt = bind(await fixtures(), { matches: [false, true] });
  const result = await attempt.run();
  assert.deepEqual(attempt.calls, [51, 52, 53]);
  assert.equal(attempt.plates.length, 1);
  assert.equal(attempt.composites.length, 2);
  assert.deepEqual(attempt.composites[0].corner, attempt.composites[1].corner);
  assert.ok(attempt.composites[1].centre[2] > attempt.composites[0].centre[2] + 25, 'the second visual check receives the newly painted subject');
  assert.equal(result.mode, 'glide');
  assert.deepEqual(result.placement, plan.placement);
});

test('a rejected silhouette and rejected composite share one sprite repair budget', async () => {
  const images = await fixtures();
  const successful = bind(images, { badSilhouette: true });
  await successful.run();
  assert.deepEqual(successful.calls, [51, 52, 53]);
  assert.equal(successful.composites.length, 1);
  const exhausted = bind(images, { badSilhouette: true, matches: [false] });
  await assert.rejects(exhausted.run(), /did not match/);
  assert.deepEqual(exhausted.calls, [51, 52, 53]);
  assert.equal(exhausted.plates.length, 1);
  assert.equal(exhausted.composites.length, 1);
});

test('two visual rejections stop after the bounded repair', async () => {
  const attempt = bind(await fixtures(), { matches: [false, false] });
  await assert.rejects(attempt.run(), /did not match/);
  assert.deepEqual(attempt.calls, [51, 52, 53]);
  assert.equal(attempt.plates.length, 1);
  assert.equal(attempt.composites.length, 2);
});

test('quota and provider errors in sprite generation or visual checking propagate as-is', async () => {
  const images = await fixtures();
  const providerError = Object.assign(new Error('Free artwork allowance expired'), { code: 'PHOENIX_WRITER_WAIT' });
  for (const [options, seeds, checks] of [
    [{ generateErrorSeed: 52 }, [51, 52], 0],
    [{ verdictErrorCheck: 1 }, [51, 52], 1],
    [{ matches: [false], generateErrorSeed: 53 }, [51, 52, 53], 1],
    [{ matches: [false], verdictErrorCheck: 2 }, [51, 52, 53], 2],
  ]) {
    const attempt = bind(images, { ...options, providerError });
    await assert.rejects(attempt.run(), (error) => error === providerError);
    assert.deepEqual(attempt.calls, seeds);
    assert.equal(attempt.composites.length, checks);
  }
});

test('backdrop repair and active rejection stay independent of the sprite budget', async () => {
  const images = await fixtures();
  const successful = bind(images, { clearBackdrops: [false, true], matches: [false, true] });
  await successful.run();
  assert.deepEqual(successful.calls, [51, 54, 52, 53]);
  assert.equal(successful.plates.length, 2);
  assert.equal(successful.composites.length, 2);
  assert.deepEqual(successful.composites[0].corner, successful.composites[1].corner);
  const blocked = bind(images, { clearBackdrops: [false, false] });
  await assert.rejects(blocked.run(), /still contains the moving subject/);
  assert.deepEqual(blocked.calls, [51, 54]);
  assert.equal(blocked.composites.length, 0);
});

test('a white paper footer cannot reach the composite, even when vision would approve the plate', async () => {
  const images = await fixtures();
  const successful = bind(images, { borderedBackdrops: [true, false] });
  await successful.run();
  assert.deepEqual(successful.calls, [51, 54, 52]);
  assert.equal(successful.plates.length, 1);
  const blocked = bind(images, { borderedBackdrops: [true, true] });
  await assert.rejects(blocked.run(), /still has a blank white margin/);
  assert.deepEqual(blocked.calls, [51, 54]);
  assert.equal(blocked.composites.length, 0);
});
