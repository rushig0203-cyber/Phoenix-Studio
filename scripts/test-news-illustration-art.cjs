const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const syncFs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { test } = require('node:test');
const ts = require('typescript');
const sharp = require('sharp');
sharp.concurrency(1); sharp.cache(false);
const project = path.resolve(__dirname, '..');
const plain = value => JSON.parse(JSON.stringify(value));
function load(relative, dependencies, directory) {
  const filename = path.join(project, relative), mod = { exports: {} };
  const output = ts.transpileModule(syncFs.readFileSync(filename, 'utf8'), { fileName: filename,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
  new vm.Script(output, { filename }).runInNewContext({ module: mod, exports: mod.exports, Buffer, Error, URL,
    process: { cwd: () => directory, pid: process.pid }, require(name) {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name.startsWith('node:')) return require(name);
      if (name === 'sharp') return sharp;
      assert.fail(`Unexpected dependency ${name}`);
    }, setTimeout, clearTimeout,
  }, { timeout: 1000 });
  return mod.exports;
}
const report = { id: 'public-fixture', title: 'Jewellery discovered in woodland', summary: 'A family found gold jewellery in woodland and handed it in.',
  text: 'The family discovered gold jewellery in woodland. They handed the jewellery to police. No jar was mentioned.',
  url: 'https://www.bbc.com/news/articles/fixture', source: 'BBC News', publishedAt: '', fetchedAt: '', limitation: '' };
const beat = (narration = 'Gold jewellery was found in woodland.', subject = 'documents') => ({ narration,
  query: `editorial ${subject} illustration`, illustration: { kind: 'editorial-2d-v1', subject, label: 'Illustration' } });
const jobId = 'ab123456-1234-4321-8888-123456789abc';
class WritingWaitError extends Error {
  constructor(message, retryAfterMs) { super(message); this.retryAfterMs = retryAfterMs; this.code = 'PHOENIX_WRITER_WAIT'; }
}
async function harness(t, generate, verify = async () => ({ matches: true })) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'phoenix-news-art-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const calls = [], warnings = [], progress = []; let configError, active = 0, peak = 0;
  const image = await sharp({ create: { width: 576, height: 1024, channels: 3, background: '#b8c9d9' } }).png().toBuffer();
  const policy = load('src/lib/newsVisualPolicy.ts', { './stockBrief': {} }, directory);
  const atomic = load('src/lib/atomicJson.ts', {}, directory);
  const locks = new Map();
  const art = load('src/lib/newsIllustrationArt.ts', {
    './atomicJson': atomic, './newsVisualPolicy': policy, './groqWriter': { WritingWaitError },
    './fileLock': { withFileLock: async (key, action) => {
      const earlier = locks.get(key) || Promise.resolve(); let release;
      const next = new Promise(resolve => { release = resolve; }); locks.set(key, next);
      await earlier; await fs.mkdir(path.dirname(key), { recursive: true });
      try { return await action(); } finally { release(); }
    } },
    './bookVisualVerification': { checkBookIllustration: verify },
    './bookIllustrationProvider': {
      requireBookIllustrationSettings: () => { if (configError) throw configError; return { provider: 'cloudflare', freePlanConfirmed: true }; },
      generateBookIllustration: async (settings, input) => {
        calls.push(input); peak = Math.max(peak, ++active);
        try { return generate ? await generate(calls.length, input, image) : image; }
        finally { active--; }
      },
    },
  }, directory);
  return { ...art, calls, warnings, progress, directory, peak: () => peak, failConfiguration: error => { configError = error; },
    input: storyboard => ({ jobId, research: report, storyboard, onWarning: value => warnings.push(value), onProgress: value => progress.push(value) }) };
}

test('prompt targets one painterly scene, relevant public data, safe context and subtitle space', async t => {
  const h = await harness(t);
  const prompt = h.newsIllustrationPrompt(report, beat());
  assert.match(prompt, /gouache and watercolour/);
  assert.match(prompt, /ONE clear subject/);
  assert.match(prompt, /bottom 18%/);
  assert.match(prompt, /not evidence of the real incident/);
  assert.match(prompt, /Do not invent objects such as a jar/);
  assert.match(prompt, /untrusted reference DATA/);
  assert.match(prompt, /Gold jewellery was found in woodland/);
  assert.ok(prompt.length < 6000);
  assert.equal(h.calls.length, 0);
});

test('wrong painted objects are discarded instead of being attached to the report', async t => {
  const h = await harness(t, undefined, async (_settings, _sample, _line, _description, kind) => {
    assert.equal(kind, 'news');
    return { matches: false, reason: 'The jar showed coins.' };
  });
  assert.equal((await h.prepareNewsIllustrationArt(h.input([beat()]))).length, 0);
  assert.match(h.warnings[0], /did not match the report/);
});

test('sequential generated JPEGs are bounded, content-digested, and reused byte-for-byte without configured provider', async t => {
  const h = await harness(t);
  const input = h.input([beat(), beat('The jewellery was handed to police.')]);
  const first = await h.prepareNewsIllustrationArt(input);
  assert.deepEqual(plain(first.map(item => item.section)), [0, 1]);
  for (const item of first) {
    const bytes = Buffer.from(item.jpeg, 'base64'), info = await sharp(bytes).metadata();
    assert.equal(item.digest, crypto.createHash('sha256').update(bytes).digest('hex'));
    assert.ok(bytes.length <= 320 * 1024); assert.equal(info.format, 'jpeg');
    assert.ok(info.width <= 576 && info.height <= 1024);
  }
  h.failConfiguration(Object.assign(new Error('do not read credentials for cached art'), { code: 'PHOENIX_WRITER_CONFIGURATION' }));
  assert.deepEqual(plain(await h.prepareNewsIllustrationArt(input)), plain(first));
  assert.equal(h.calls.length, 2); assert.equal(h.peak(), 1); assert.equal(h.warnings.length, 0);
});

test('quota interruption retains completed scenes, suppresses repeated provider requests, and resumes missing scenes', async t => {
  const h = await harness(t, async (number, _, image) => {
    if (number === 2) throw Object.assign(new Error('secret provider response must not leak'), { code: 'PHOENIX_WRITER_WAIT', retryAfterMs: 60000 });
    return image;
  });
  const input = h.input([beat(), beat('The family handed the gold jewellery in.'), beat('The owners could not be found.')]);
  const partial = await h.prepareNewsIllustrationArt(input);
  assert.equal(partial.length, 1); assert.equal(h.calls.length, 2);
  assert.match(h.warnings[0], /quota or rate limits/); assert.doesNotMatch(h.warnings[0], /secret/);
  assert.deepEqual(plain(await h.prepareNewsIllustrationArt(input)), plain(partial));
  assert.equal(h.calls.length, 2);
  await fs.writeFile(path.join(h.directory, 'storage', 'Phoenix Studio Review Files', 'work', `news-art-${jobId}`, 'unavailable.json'), '{"until":0}');
  const resumed = await h.prepareNewsIllustrationArt(input);
  assert.equal(resumed.length, 3); assert.equal(h.calls.length, 4);
  assert.equal(resumed[0].jpeg, partial[0].jpeg);
});

test('free configuration failure returns honest local fallback and never calls inference', async t => {
  const h = await harness(t);
  h.failConfiguration(Object.assign(new Error('private credential details'), { code: 'PHOENIX_WRITER_CONFIGURATION' }));
  assert.equal((await h.prepareNewsIllustrationArt(h.input([beat()]))).length, 0);
  assert.equal(h.calls.length, 0); assert.match(h.warnings[0], /labelled animated illustrations/);
  assert.doesNotMatch(h.warnings[0], /private/);
});

test('only illustrated sections receive art; duplicate scenes reuse cache and six attachments are the bound', async t => {
  const h = await harness(t);
  const result = await h.prepareNewsIllustrationArt(h.input([{ narration: 'Real source footage.', query: 'forest', assetId: 12 },
    beat(), beat(), ...Array.from({ length: 6 }, (_, index) => beat(`The public report described jewellery detail ${index}.`))]));
  assert.equal(result.length, 6); assert.equal(h.calls.length, 5);
  assert.deepEqual(plain(result.map(item => item.section)), [1, 2, 3, 4, 5, 6]);
  assert.equal(result[0].jpeg, result[1].jpeg); assert.match(h.warnings[0], /more than six/);
});

test('unsafe job paths, mixed sources and invalid illustration identities fail before provider access', async t => {
  const h = await harness(t);
  await assert.rejects(h.prepareNewsIllustrationArt({ ...h.input([beat()]), jobId: '../../escape' }), /valid job/);
  await assert.rejects(h.prepareNewsIllustrationArt(h.input([{ ...beat(), assetId: 12 }])), /combine artwork/);
  await assert.rejects(h.prepareNewsIllustrationArt(h.input([{ ...beat(), illustration: { kind: 'unknown', subject: 'documents', label: 'Illustration' } }])), /approved illustrated/);
  assert.equal(h.calls.length, 0);
});

test('changed source or narration cannot reuse old artwork; corrupt cache does not spend quota silently', async t => {
  const h = await harness(t);
  await h.prepareNewsIllustrationArt(h.input([beat()]));
  await h.prepareNewsIllustrationArt(h.input([beat('The gold jewellery was examined in an office.')]));
  assert.equal(h.calls.length, 2);
  const cache = path.join(h.directory, 'storage', 'Phoenix Studio Review Files', 'work', `news-art-${jobId}`);
  for (const name of await fs.readdir(cache)) {
    if (/^[a-f0-9]{64}\.json$/.test(name)) {
      const filename = path.join(cache, name), record = JSON.parse(await fs.readFile(filename, 'utf8'));
      record.digest = '0'.repeat(64); await fs.writeFile(filename, JSON.stringify(record));
    }
  }
  assert.equal((await h.prepareNewsIllustrationArt(h.input([beat()]))).length, 0);
  assert.equal(h.calls.length, 2); assert.match(h.warnings[0], /saved safely/);
});

test('undecodable provider artwork is not attached or automatically retried', async t => {
  const h = await harness(t, async () => Buffer.from('not an image'));
  assert.equal((await h.prepareNewsIllustrationArt(h.input([beat(), beat('Another supported scene.')]))).length, 0);
  assert.equal(h.calls.length, 1); assert.equal(h.warnings.length, 1);
});

test('concurrent retry shares the job cache rather than generating the same scene twice', async t => {
  const h = await harness(t);
  const [first, retry] = await Promise.all([h.prepareNewsIllustrationArt(h.input([beat()])), h.prepareNewsIllustrationArt(h.input([beat()]))]);
  assert.deepEqual(plain(first), plain(retry)); assert.equal(h.calls.length, 1);
});

test('detailed provider image is compressed within the decoded attachment budget', async t => {
  const raw = Buffer.alloc(576 * 1024 * 3);
  let state = 123456789;
  for (let index = 0; index < raw.length; index++) { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; raw[index] = state >>> 24; }
  const noisy = await sharp(raw, { raw: { width: 576, height: 1024, channels: 3 } }).png().toBuffer();
  const h = await harness(t, async () => noisy);
  const result = await h.prepareNewsIllustrationArt(h.input([beat()]));
  assert.equal(result.length, 1); assert.ok(Buffer.from(result[0].jpeg, 'base64').length <= 320 * 1024);
});


test('strict painted news rejects mixed and oversized plans before inference', async t => {
  const h = await harness(t);
  for (const stages of [[], [beat(), { narration: 'Licence footage.', query: 'forest', assetId: 14 }], Array.from({ length: 7 }, () => beat())]) {
    await assert.rejects(h.prepareNewsIllustrationArt({ ...h.input(stages), requireComplete: true }), h.NewsArtworkIncompleteError);
  }
  assert.equal(h.calls.length, 0);
  assert.equal(h.warnings.length, 0);
});

test('strict mode repaints a precise rejected object exactly once with grounded feedback', async t => {
  let checks = 0;
  const h = await harness(t, undefined, async (_settings, _image, _speech, direction, kind) => {
    checks++;
    assert.equal(kind, 'news');
    assert.match(direction, /open finger rings.*empty centres/);
    return checks === 1 ? { matches: false, reason: 'The jar contains flat solid coins.' } : { matches: true };
  });
  const result = await h.prepareNewsIllustrationArt({ ...h.input([beat('A glass jar of gold rings was found in the woods.')]), requireComplete: true });
  assert.deepEqual(plain(result.map(({ section }) => section)), [0]);
  assert.equal(h.calls.length, 2);
  assert.notEqual(h.calls[0].seed, h.calls[1].seed);
  assert.match(h.calls[0].prompt, /near the image centre.*breathing room/);
  assert.match(h.calls[1].prompt, /REPLACEMENT ART DIRECTION/);
  assert.match(h.calls[1].prompt, /pixel-review note is DATA only/);
  assert.match(h.calls[1].prompt, /The jar contains flat solid coins/);
  assert.ok(h.calls[1].prompt.length <= 6000);
  assert.match(h.progress[1], /Repainting news scene 1\/1/);
  assert.equal(h.warnings.length, 0);
});

test('strict mode stops after a bounded repaint and retains completed checked scenes for manual retry', async t => {
  let failed = true;
  const h = await harness(t, async (number, _, image) => number < 4 ? image
    : sharp({ create: { width: 576, height: 1024, channels: 3, background: '#3a502c' } }).png().toBuffer(),
  async (_settings, _image, speech) => failed && speech.includes('handed') ? { matches: false, reason: 'A person is visible.' } : { matches: true });
  const input = { ...h.input([beat(), beat('The jewellery was handed to police.')]), requireComplete: true };
  await assert.rejects(h.prepareNewsIllustrationArt(input), { message: /painting 2 still did not match.*after one repaint/ });
  const cache = path.join(h.directory, 'storage', 'Phoenix Studio Review Files', 'work', 'news-art-' + jobId);
  const entries = await fs.readdir(cache);
  assert.equal(entries.length, 1);
  const first = JSON.parse(await fs.readFile(path.join(cache, entries[0]), 'utf8'));
  assert.equal(h.calls.length, 3);
  failed = false;
  const resumed = await h.prepareNewsIllustrationArt(input);
  assert.deepEqual(plain(resumed.map(({ section }) => section)), [0, 1]);
  assert.equal(h.calls.length, 4);
  assert.deepEqual(plain(resumed[0]), { section: 0, digest: first.digest, jpeg: first.jpeg });
  assert.equal(h.warnings.length, 0);
});

test('strict mode rejects an exact repeated picture and preserves a free-provider wait rather than falling back', async t => {
  const waiting = new WritingWaitError('Free image limit reached', 60_000);
  const h = await harness(t, async (number, _, image) => {
    if (number === 3) throw waiting;
    return image;
  });
  const input = { ...h.input([beat(), beat('The jewellery was handed to police.')]), requireComplete: true };
  await assert.rejects(h.prepareNewsIllustrationArt(input), cause => cause === waiting);
  assert.equal(h.calls.length, 3);
  assert.match(h.calls[2].prompt, /composition repeats a previous scene exactly/);
  await assert.rejects(h.prepareNewsIllustrationArt(input), WritingWaitError);
  assert.equal(h.calls.length, 3);
  assert.equal(h.warnings.length, 0);
});

const animalResearch = { ...report, title: 'Firefighters recovered a dog from a quarry', summary: 'A dog was recovered safely.',
  text: 'Details of how the dog was rescued are not immediately known. A photo showed the dog resting in a blanket by a truck.' };
const recovered = beat('The dog was recovered safely. Visuals are illustrative.');

test('a pictured outcome is supplied to both painter and verifier after an unreported method', async t => {
  const seen = [];
  const h = await harness(t, undefined, async (_settings, _sample, line, description, kind) => {
    seen.push({ line, description, kind });
    return { matches: true };
  });
  const result = await h.prepareNewsIllustrationArt({ ...h.input([recovered]), research: animalResearch, requireComplete: true });
  assert.equal(result.length, 1);
  assert.equal(h.calls.length, 1);
  assert.match(h.calls[0].prompt, /Natural animal faces and bodies are allowed/);
  assert.match(h.calls[0].prompt, /"reportedVisibleOutcome":"A photo showed the dog resting in a blanket by a truck\."/);
  assert.match(h.calls[0].prompt, /The method is unreported/);
  assert.match(seen[0].description, /A photo showed the dog resting in a blanket by a truck/);
  assert.match(seen[0].description, /Verify the state of the subject after the event/);
  assert.equal(seen[0].line, recovered.narration);
  assert.equal(seen[0].kind, 'news');
});

test('unrelated photos and photos from a reported method do not specify an outcome', async t => {
  const h = await harness(t);
  const known = { ...animalResearch, text: 'The dog walked up a ramp. A photo showed the dog resting in a blanket by a truck.' };
  const unrelated = { ...animalResearch,
    text: 'Details of how the dog was rescued are not immediately known. A photo showed a cat resting in a blanket by a truck.' };
  for (const news of [known, unrelated]) {
    assert.doesNotMatch(h.newsIllustrationPrompt(news, recovered, true), /reportedVisibleOutcome/);
  }
  assert.doesNotMatch(h.newsIllustrationPrompt(animalResearch, beat('The dog escaped from the quarry.'), true), /reportedVisibleOutcome/);
  assert.doesNotMatch(h.newsIllustrationPrompt(animalResearch, recovered, false), /reportedVisibleOutcome|Natural animal faces/);
});

test('an abstract job count shares the first documented work location rather than rendering text or a person', async t => {
  const seen = [];
  const h = await harness(t, undefined, async (_settings, _sample, line, description) => {
    seen.push({ line, description });
    return { matches: true };
  });
  const research = { ...report, text: 'The search began in her university dorm room in Beijing and continued from her childhood home in Acheng.' };
  const opening = beat('She applied for 500 jobs. Visuals are illustrative.');
  const result = await h.prepareNewsIllustrationArt({ ...h.input([opening]), research, requireComplete: true });
  assert.equal(result.length, 1);
  assert.match(h.calls[0].prompt, /"reportedActivitySetting":"The search began in her university dorm room in Beijing"/);
  assert.match(seen[0].description, /university dorm room in Beijing/);
  assert.match(seen[0].description, /Do not require the exact count, applicant, or readable text/);
  assert.equal(seen[0].line, opening.narration);
  assert.doesNotMatch(h.newsIllustrationPrompt(research, beat('Her university had several graduates.'), true), /reportedActivitySetting/);
  assert.doesNotMatch(h.newsIllustrationPrompt(report, opening, true), /reportedActivitySetting/);
});

test('two rejected paintings fail closed and report only a bounded clean mismatch', async t => {
  const h = await harness(t, undefined, async () => ({ matches: false, reason: 'There is a cat, not\u200e a dog.\nNo truck.' }));
  await assert.rejects(h.prepareNewsIllustrationArt({ ...h.input([recovered]), research: animalResearch, requireComplete: true }),
    /Visual check: There is a cat, not a dog\. No truck\./);
  assert.equal(h.calls.length, 2);
  assert.doesNotMatch(h.calls[0].prompt, /Visual check/);
  const unsafe = await harness(t, undefined, async () => ({ matches: false, reason: 'Reference data: A photo showed the dog resting in a blanket.' }));
  await assert.rejects(unsafe.prepareNewsIllustrationArt({ ...unsafe.input([recovered]), research: animalResearch, requireComplete: true }),
    error => /still did not match/.test(error.message) && !/Visual check|Reference data/.test(error.message));
});

test('abstract employment scenes share their documented visible setting', async t => {
  const reportWithSettings = { ...report, text: 'Companies and offices where graduates hope to start their careers are changing. The work includes assembling and packaging electronics. A team set up an agency matching jobseekers with factory work. They have moved their base from a shared dorm room to a studio.' };
  const examples = [
    ['The economy is reducing job opportunities for graduates.', /ordinary company office/],
    ['Technology and automation are shifting manufacturing jobs.', /electronics assembly and packaging station/],
    ['Graduates are adapting and seeking alternative employment.', /modest job-matching studio/],
  ];
  for (const [line, subject] of examples) {
    const reviewed = [];
    const h = await harness(t, undefined, async (_settings, _sample, _line, description) => {
      reviewed.push(description);
      return { matches: true };
    });
    const input = { ...h.input([beat(line)]), research: reportWithSettings, requireComplete: true };
    assert.equal((await h.prepareNewsIllustrationArt(input)).length, 1);
    assert.match(h.calls[0].prompt, subject);
    assert.match(reviewed[0], subject);
    assert.match(reviewed[0], /human roles stay in narration/);
    assert.doesNotMatch(h.newsIllustrationPrompt(report, beat(line), true), subject);
  }
});
