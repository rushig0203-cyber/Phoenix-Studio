const { test, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const project = path.resolve(__dirname, '..');
const originalCwd = process.cwd(), originalFetch = global.fetch, originalModel = process.env.OLLAMA_MODEL;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phoenix-editorial-tests-'));
require('ts-node').register({ project: path.join(project, 'tsconfig.json'), transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node' } });
require('tsconfig-paths').register({ baseUrl: project, paths: { '@/*': ['src/*'] } });
require('./mock-model-admission.cjs');
process.chdir(root);
const settings = require('../src/lib/writingSettings.ts');
mock.method(settings, 'readWritingSettings', () => ({ provider: 'ollama', model: process.env.OLLAMA_MODEL || 'fixture:local', freePlanConfirmed: false }));
const editor = require(path.join(project, 'src/lib/stockEditorial.ts'));
const { createStockScript } = require(path.join(project, 'src/lib/generation.ts'));
const legacyScript = 'Replace a vague task with a small action you can actually finish. Suppose your list says organize the kitchen, but you keep walking past it because the job feels too big. Choose just one drawer and name what you will do there. Write put the loose spoons into the tray instead of organize everything. Open that drawer and move those spoons, leaving the other cupboards for another time. Now you can tell whether the action is finished by looking at the empty space beside the tray. If another object needs a home, write that as a separate action instead of silently expanding this one. A small next step does not solve the whole kitchen. It gives you a clear place to begin and a visible stopping point for today.';
const script = legacyScript.replace('If another object needs a home, write that as a separate action instead of silently expanding this one. A small next step does not solve the whole kitchen. ', '');
const brief = { topic: 'Turn a vague task into a next action', duration: 45, script, feedbackRevision: 'review-one' };
const criteria = ['topicAnswer', 'directOpening', 'consistentFacts', 'causalOrder', 'specificTakeaway', 'filmableActions'];
const verdict = (changes = {}) => Object.fromEntries(criteria.map(criterion => [criterion, { passed: true, evidence: 'Choose just one drawer', reason: 'The example identifies one specific action and preserves the same setting.', ...changes[criterion] }]));
function responses(items) {
  let count = 0;
  global.fetch = async (url, init) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/generate');
    assert.equal(JSON.parse(init.body).options.num_thread, 2);
    assert.ok(count < items.length, 'Unexpected additional model call');
    const item = items[count++];
    if (item instanceof Error) throw item;
    return Response.json({ response: JSON.stringify(item) });
  };
  return () => count;
}
after(() => { global.fetch = originalFetch; if (originalModel === undefined) delete process.env.OLLAMA_MODEL; else process.env.OLLAMA_MODEL = originalModel; process.chdir(originalCwd); fs.rmSync(root, { recursive: true, force: true }); });

test('posting copy uses a complete narration hook and skips generic production notes', () => {
  assert.equal(editor.stockPostCopy('According to BBC News, the report was published Friday. These visuals are illustrative. Shop owners have two days to clear the market. It starts again next week.', 'Market'), 'Shop owners have two days to clear the market.');
  assert.equal(editor.stockPostCopy('This video shows a process. Okay.', 'Market'), 'Market');
});

test('the ending review examines the actual final payoff rather than unrelated earlier evidence', async () => {
  let prompt = '';
  global.fetch = async (_, init) => { prompt = JSON.parse(init.body).prompt; return Response.json({ response: JSON.stringify(verdict()) }); };
  assert.equal((await editor.editStockNarration(brief)).script, script);
  assert.match(prompt, /inspect the final substantive sentence itself/);
  assert.match(prompt, /trail into a dependent clause, repeat an earlier point/);
  assert.match(prompt, /do not invent resolution/);
});

test('approval retains grounded findings and caches only the same model/policy/feedback', async () => {
  const count = responses([verdict(), verdict()]); const history = [];
  const result = await editor.editStockNarration(brief, async () => {}, async attempt => history.push(attempt));
  assert.equal(history.length, 1); assert.equal(history[0].script, script);
  assert.equal(result.editorial.findings.length, 6);
  await editor.editStockNarration({ ...brief, editorial: result.editorial });
  assert.equal(count(), 1);
  await editor.editStockNarration({ ...brief, editorial: result.editorial, feedbackRevision: 'review-two' });
  assert.equal(count(), 2);
  const before = editor.editorialFingerprint(brief);
  process.env.OLLAMA_MODEL = 'test-model'; assert.notEqual(editor.editorialFingerprint(brief), before);
  if (originalModel === undefined) delete process.env.OLLAMA_MODEL; else process.env.OLLAMA_MODEL = originalModel;
});

test('fabricated evidence cannot approve a script and the failed attempt is saved', async () => {
  const invalid = verdict({ topicAnswer: { evidence: 'This phrase was never spoken.' } });
  const count = responses([invalid, invalid]);
  const history = [];
  await assert.rejects(editor.editStockNarration(brief, async () => {}, async attempt => history.push(attempt)), /invented evidence/);
  assert.equal(count(), 2); assert.equal(history.length, 2); assert.match(history[0].error, /topicAnswer/); assert.equal(history[0].script, script);
});

test('invalid causal-order review is corrected once without rewriting narration', async () => {
  const history = [], prompts = [], stages = [];
  const invalid = verdict({ causalOrder: { evidence: 'Invented combined quotation.' } });
  global.fetch = async (_, init) => {
    const body = JSON.parse(init.body); prompts.push(body.prompt);
    return Response.json({ response: JSON.stringify(prompts.length === 1 ? invalid : verdict()) });
  };
  const result = await editor.editStockNarration(brief, async stage => stages.push(stage), async attempt => history.push(attempt));
  assert.equal(prompts.length, 2); assert.match(prompts[1], /causalOrder/);
  assert.match(prompts[1], /Correct the REVIEW only/);
  assert.equal(result.script, script); assert.equal(result.editorial.revised, false);
  assert.equal(history.length, 2); assert.match(history[0].error, /non-verbatim/);
  assert.equal(history[1].findings.length, 6);
  assert.ok(stages.some(stage => stage.includes('Correcting the editor response once')));
});

test('review shape, quote length and missing evidence are repaired with specific feedback', async () => {
  for (const [change, feedback] of [
    [{ evidence: '' }, /nonempty/],
    [{ evidence: 'x'.repeat(221) }, /220 characters/],
    [{ reason: 'x' }, /3–350/],
    [{ passed: 'yes' }, /boolean/],
  ]) {
    let calls = 0;
    global.fetch = async (_, init) => {
      calls++;
      if (calls === 2) assert.match(JSON.parse(init.body).prompt, feedback);
      return Response.json({ response: JSON.stringify(calls === 1 ? verdict({ causalOrder: change }) : verdict()) });
    };
    assert.equal((await editor.editStockNarration(brief)).script, script);
    assert.equal(calls, 2);
  }
});

test('incomplete review JSON has one bounded correction', async () => {
  let calls = 0;
  global.fetch = async () => Response.json({ response: ++calls === 1 ? '{"unfinished":' : JSON.stringify(verdict()) });
  assert.equal((await editor.editStockNarration(brief)).script, script);
  assert.equal(calls, 2);
});

test('evidence IDs resolve only to actual bounded narration excerpts', async () => {
  const excerpts = editor.editorialExcerpts(script);
  for (const quote of Object.values(excerpts)) { assert.ok(script.includes(quote)); assert.ok(quote.length <= 220); }
  const count = responses([verdict(Object.fromEntries(criteria.map(key => [key, { evidence: 'E1' }])))]);
  const result = await editor.editStockNarration(brief);
  assert.equal(count(), 1);
  assert.ok(result.editorial.findings.every(item => item.evidence === excerpts.E1));
  const unknown = verdict({ causalOrder: { evidence: 'E999999' } });
  const rejected = responses([unknown, unknown]);
  await assert.rejects(editor.editStockNarration(brief), /reference is not in/);
  assert.equal(rejected(), 2);
  const long = editor.editorialExcerpts('a'.repeat(500) + '.');
  assert.ok(Object.values(long).every(quote => quote.length <= 200));
});

test('oversized generated rewrite receives one length correction and a full re-review', async () => {
  const bad = verdict({ specificTakeaway: { passed: false, evidence: '', reason: 'The promised ending is missing.' } });
  const tooLong = script + ' ' + Array(30).fill('extra').join(' ') + '.';
  const count = responses([bad, { script: tooLong }, { script }, verdict()]);
  const result = await editor.editStockNarration(brief);
  assert.equal(count(), 4); assert.equal(result.script, script);
  const bounded = responses([bad, { script: tooLong }, { script: tooLong }, verdict()]);
  await assert.rejects(editor.editStockNarration(brief), /words/);
  assert.equal(bounded(), 4, 'no endless length repairs or silent truncation');
});

test('a complete concise generated script with all semantic checks passing gets a shorter plan, not filler or another model call', async () => {
  const input = { ...brief, duration: 75, scriptOrigin: 'local-model', creationType: 'general' };
  const count = responses([verdict()]);
  const stages = [], completed = [];
  const result = await editor.editStockNarration(input, async stage => stages.push(stage), async()=>{}, async(checkpoint, saved)=>{
    assert.equal(checkpoint, undefined); completed.push(saved);
  });
  const words = script.match(/\b[\p{L}\p{N}'-]+\b/gu).length;
  const duration = Math.floor(words / 2.2);
  assert.equal(count(), 1); assert.equal(result.script, script); assert.equal(input.duration, 75);
  assert.equal(completed.length, 1); assert.equal(completed[0].duration, duration);
  assert.ok(duration >= 20 && duration < 75);
  assert.equal(result.editorial.fingerprint, editor.editorialFingerprint({ ...input, duration }));
  assert.ok(result.editorial.findings.every(item=>item.passed));
  assert.ok(stages.some(stage=>stage.includes('instead of padding')));
  assert.ok(result.editorial.checks.some(check=>check.includes('final speech duration is measured')));
});

test('an automatically timed stock creation can keep a coherent shorter story', async () => {
  const short = 'Choose just one drawer to organize. Move the spoons into a tray, then close that drawer. The clear surface gives you a visible stopping point.';
  const count = responses([verdict()]);
  const saved = [];
  const result = await editor.editStockNarration({ ...brief, duration: 60, autoDuration: true, script: short, scriptOrigin: 'local-model' }, undefined, undefined, async (_checkpoint, completed) => {
    if (completed) saved.push(completed);
  });
  assert.equal(count(), 1);
  assert.equal(result.script, short);
  assert.equal(saved[0].duration, Math.ceil(short.split(' ').length / 2.2));
});

test('fresh generated nature narration is rewritten within the footage budget before visual planning', async () => {
  const short = "A crab moves sideways across the sand. Its legs project out from the sides of its body instead of pointing forward. Their joints let it push and pull across the ground with short steps. That is why sideways travel suits the way many crabs are built.";
  const long = short + " The body stays low while the legs work together against the sand. One side pushes as the other pulls, which shifts the crab across the ground. When the crab reaches a stone, it can step around it without swinging its whole body around first.";
  const input = { ...brief, topic: 'Why many crabs walk sideways', duration: 35, autoDuration: true, generatedNature: true, script: long, scriptOrigin: 'local-model' };
  const evidence = verdict(Object.fromEntries(criteria.map(key => [key, { evidence: 'E1' }])));
  const prompts = [], completed = [];
  const replies = [evidence, { script: short }, evidence];
  global.fetch = async (_, init) => {
    prompts.push(JSON.parse(init.body).prompt);
    return Response.json({ response: JSON.stringify(replies.shift()) });
  };
  await editor.editStockNarration(input, undefined, undefined, async (_checkpoint, result) => { if (result) completed.push(result); });
  assert.equal(prompts.length, 3);
  assert.match(prompts[1], /Use 25–75 words/);
  assert.equal(completed[0].script, short, 'the complete revised narration is saved, not a trimmed prefix');
  assert.equal(completed[0].duration, Math.ceil(short.split(/\s+/).length / 2.2));

  for (const change of [{ scriptOrigin: 'owner' }, { scriptApproved: true }]) {
    const count = responses([evidence]);
    assert.equal((await editor.editStockNarration({ ...input, ...change })).script, long);
    assert.equal(count(), 1);
  }
});

test('concise adaptation cannot override a failed meaning check, incomplete ending, owner approval or children duration', async () => {
  const bad = verdict({ topicAnswer: { passed:false, evidence:'', reason:'The actual opening promise has not been answered.' } });
  let calls = responses([bad, {script}, {script}, bad]);
  await assert.rejects(editor.editStockNarration({ ...brief, duration:75, scriptOrigin:'local-model' }), /opening promise/);
  assert.equal(calls(), 4);
  for (const change of [{scriptApproved:true}, {creationType:'children-story'}, {creationType:'children-song'}, {scriptOrigin:'owner'}, {script:script.slice(0,-1)}]) {
    calls = responses([verdict(), {script:change.script||script}, {script:change.script||script}, verdict()]);
    await assert.rejects(editor.editStockNarration({ ...brief, duration:75, scriptOrigin:'local-model', ...change }), /words|complete ending/);
    assert.equal(calls(),4);
  }
});

test('concise adaptation keeps enough narration for the independent natural-speed stock duration floor', async () => {
  const short = script.split(/\s+/).slice(0,50).join(' ') + '.';
  const count = responses([verdict(), {script:short}, {script:short}, verdict()]);
  await assert.rejects(editor.editStockNarration({ ...brief, duration:75, script:short, scriptOrigin:'local-model' }), /words/);
  assert.equal(count(),4);
});

test('concise duration is persisted by generation before later visual planning and cached approval needs no writer', async () => {
  const input = { ...brief, duration:75, scriptOrigin:'local-model', creationType:'general', language:'English', aspect:'9:16' };
  const count = responses([verdict()]); const saved = [];
  const result = await createStockScript(input, async()=>saved.push(JSON.parse(JSON.stringify(input))));
  assert.equal(result,script); assert.equal(count(),1);
  assert.equal(input.requestedDuration,75); assert.ok(input.duration < 75 && input.duration >=20);
  const checkpoint = saved.find(item=>item.editorial);
  assert.ok(checkpoint); assert.equal(checkpoint.duration,input.duration); assert.equal(checkpoint.requestedDuration,75);
  assert.equal(checkpoint.editorialCheckpoint,undefined);
  assert.equal((await createStockScript(input)),script); assert.equal(count(),1);
});

test('shared preparation sizes the exact footage to the accepted concise narration, not the old request', async t => {
  const storyboard = require('../src/lib/stockStoryboard.ts');
  const catalog = require('../src/lib/stockCatalog.ts');
  const { prepareStockCreation } = require('../src/lib/stockPreparation.ts');
  const input = { ...brief, duration:75, scriptOrigin:'local-model', creationType:'general', language:'English', aspect:'9:16' };
  const count = responses([verdict()]); const snapshots = [];
  t.mock.method(storyboard,'createStockStoryboard',async saved => {
    assert.ok(saved.duration < 75); assert.equal(saved.requestedDuration,75);
    const words = saved.script.split(/\s+/), middle = Math.ceil(words.length/2);
    return [words.slice(0,middle),words.slice(middle)].map(part=>({narration:part.join(' '),query:'organizing drawer'}));
  });
  t.mock.method(catalog,'searchFootage',async()=>[101,102].map(id=>({id,duration:30,width:720,height:1280,sourcePage:`https://www.pexels.com/video/organizing-drawer-${id}/`,creator:'Fixture',previewUrl:'https://images.pexels.com/fixture.jpeg',downloadUrl:`https://videos.pexels.com/${id}.mp4`})));
  const result = await prepareStockCreation(input,[],async saved=>snapshots.push(structuredClone(saved)));
  assert.equal(count(),1); assert.equal(result.input.script,script);
  assert.equal(result.input.requestedDuration,75); assert.equal(result.input.duration,Math.floor(script.match(/\b[\p{L}\p{N}'-]+\b/gu).length/2.2));
  assert.deepEqual(result.input.storyboard.map(beat=>beat.assetId),[101,102]);
  assert.ok(snapshots.some(saved=>saved.editorial && saved.duration===result.input.duration));
  assert.equal(result.scenes.map(scene=>scene.narration).join(' '),script);
});

test('generation re-entry saves its displayed duration together with the concise request before further work', async () => {
  const source = fs.readFileSync(path.join(project,'src/lib/generation.ts'),'utf8');
  const start = source.slice(source.indexOf('async function startStockJob('),source.indexOf('async function retryOrFail('));
  assert.ok(start.includes('prepareStockCreation'));
  const code = require('typescript').transpileModule(start,{compilerOptions:{target:require('typescript').ScriptTarget.ES2022}}).outputText;
  const updates = [], saved = {duration:45,requestedDuration:75,script};
  const context = {
    existingReadyOutput:async()=>false,generatorReachable:async()=>true,requireStockStoryboardRenderer:async()=>{},
    updateJob:async(id,update)=>updates.push({id,...update}),
    prepareStockCreation:async(_input,_scenes,checkpoint)=>{await checkpoint(saved,[],'Narration accepted');throw new Error('Fixture stops before rendering');},
  };
  require('node:vm').runInNewContext(code,context);
  await assert.rejects(context.startStockJob({id:'fixture'},{duration:75}),/Fixture stops/);
  const checkpoint = updates.find(update=>update.requestJson);
  assert.equal(checkpoint.duration,45); assert.equal(checkpoint.requestedDuration,75);
  assert.equal(JSON.parse(checkpoint.requestJson).duration,45);
});

test('stock submission retains the local voice and its measured-speech protocol instead of substituting Edge', async () => {
  const source=fs.readFileSync(path.join(project,'src/lib/generation.ts'),'utf8');
  const start=source.slice(source.indexOf('async function startStockJob('),source.indexOf('async function retryOrFail('));
  const code=require('typescript').transpileModule(start,{compilerOptions:{target:require('typescript').ScriptTarget.ES2022}}).outputText;
  const updates=[],requests=[],preflights=[],input={topic:'Park path',duration:25,voice:'local-windows-voice',script:'A green path.',storyboard:[{narration:'A green path.',query:'green park',assetId:1}]};
  const context={
    existingReadyOutput:async()=>false,generatorReachable:async()=>true,requireStockStoryboardRenderer:async(...args)=>preflights.push(args),
    prepareStockCreation:async()=>({input}),updateJob:async(_id,update)=>updates.push(update),retainExternalRender:async()=>{},
    NEWS_PAINTED_VISUAL_POLICY:require('../src/lib/newsVisualPolicy.ts').NEWS_PAINTED_VISUAL_POLICY,
    stockSearchTerms:()=>['green park'],stockVoiceRate:()=>1,STOCK_PLAYBACK_POLICY:'native-speed-v1',LOCAL_STOCK_VOICE_PROTOCOL:'windows-speech-events-v1',
    process:{env:{}},providerUrl:()=>new URL('http://127.0.0.1:8080/api/v1/videos'),providerHeaders:()=>({}),AbortSignal,
    fetch:async(_url,options)=>{requests.push(JSON.parse(options.body));return {ok:true,json:async()=>({data:{task_id:'fixture-local-speech'}})};},
  };
  require('node:vm').runInNewContext(code,context);await context.startStockJob({id:'fixture'},input);
  assert.equal(preflights[0][2],true);assert.equal(requests[0].voice_name,'local-windows-voice');
  assert.equal(requests[0].phoenix_local_voice_protocol,'windows-speech-events-v1');
  assert.equal(updates.at(-1).providerTaskId,'fixture-local-speech');
});

test('provider, configuration and quota errors are never retried as review corrections', async () => {
  const writer = require('../src/lib/writingModel.ts');
  const { WritingWaitError, WritingConfigurationError } = require('../src/lib/groqWriter.ts');
  const original = writer.generateWritingModel;
  try {
    for (const failure of [new Error('Transport failed'), new WritingWaitError('Quota wait', 60000), new WritingConfigurationError('Settings changed')]) {
      for (const duringRepair of [false, true]) {
        let calls = 0;
        writer.generateWritingModel = async () => {
          calls++;
          if (duringRepair && calls === 1) return Response.json({ response: JSON.stringify(verdict({ causalOrder: { evidence: '' } })) });
          throw failure;
        };
        await assert.rejects(editor.editStockNarration(brief), error => error === failure);
        assert.equal(calls, duringRepair ? 2 : 1);
      }
    }
  } finally { writer.generateWritingModel = original; }
});

test('corrected review still rejects genuine meaning failures', async () => {
  const invalid = verdict({ causalOrder: { evidence: '' } });
  const bad = verdict({ causalOrder: { passed: false, evidence: '', reason: 'Actions do not follow their prerequisites.' } });
  const count = responses([invalid, bad, { script }, bad]);
  await assert.rejects(editor.editStockNarration(brief), /Actions do not follow/);
  assert.equal(count(), 4);
});

test('a meaning failure triggers exactly one rewrite then blocks if still unresolved', async () => {
  const bad = verdict({ topicAnswer: { passed: false, evidence: '', reason: 'The promised action is missing.' } });
  const count = responses([bad, { script }, bad]); const history = [];
  await assert.rejects(editor.editStockNarration(brief, async () => {}, async attempt => history.push(attempt)), /promised action is missing/);
  assert.equal(count(), 3); assert.equal(history.length, 2);
});

test('subjective visual advice remains a visible warning after the bounded rewrite', async () => {
  const warning = verdict({ filmableActions: { passed: false, evidence: 'It gives you a clear place to begin', reason: 'This line may need an explanatory graphic rather than illustrative stock.' } });
  const count = responses([warning, { script }, warning]);
  const result = await editor.editStockNarration(brief);
  assert.equal(count(), 3); assert.equal(result.editorial.warnings.length, 1);
  assert.match(result.editorial.warnings[0], /explanatory graphic/);
});

test('literal rainy weather and rocket science are not banned topics', () => {
  assert.deepEqual(editor.editorialIssues('A rainy day leaves drops on the window. Rocket science studies propulsion.'), []);
});

test('engagement bait is a visible editorial issue while a concrete question is allowed', () => {
  assert.match(editor.editorialIssues("You won't believe this. Watch until the end.").join(' '), /engagement bait/);
  assert.deepEqual(editor.editorialIssues('Why does this shadow get longer? The light reaches the ground from a lower angle.'), []);
});

test('honest visual provenance is allowed without hiding actual production instructions', () => {
  assert.deepEqual(editor.editorialIssues('BBC News reports continuing talks. The visuals are illustrative stock footage, not images of the reported event.'), []);
  assert.match(editor.editorialIssues('The visuals are illustrative stock footage; the camera shows a skyline.').join(' '), /production instructions/);
  assert.match(editor.editorialIssues('Use stock footage of an office for this narration.').join(' '), /production instructions/);
});

test('business writing retains feasible visuals and the reviewer evaluates the promised payoff with real evidence', async () => {
  const outline = {
    viewerQuestion: 'How can a repair update give a customer a useful next step?', audience: 'Repair shop owners',
    angles: [
      { angle: 'Compare a vague update with an actionable update', value: 'Give the customer a clear status and next check.' },
      { angle: 'Explain why an expected date needs a condition', value: 'Keep the message honest when a part is delayed.' },
      { angle: 'Show the information to gather before calling', value: 'Separate known facts from an estimate.' },
    ], selectedAngle: 0, structure: 'comparison', opening: 'A vague task is easier to act on when its next action is named.',
    beats: [
      { point: 'Name the specific situation instead of making a broad promise.', visual: 'Hands writing a repair note in a notebook.' },
      { point: 'Give one next action and the condition it depends on.', visual: 'A mechanic checks a replacement component.' },
      { point: 'State when the next update will happen.', visual: 'A person making an illustrative phone call.' },
    ], payoff: 'A useful update gives a status, next action and next check.', avoid: ['Do not claim the catalogue actor is the actual customer.'],
  };
  const prompts = [];
  global.fetch = async (_url, init) => {
    const body = JSON.parse(init.body); prompts.push(body.prompt);
    if (prompts.length === 1) return Response.json({ response: JSON.stringify(outline) });
    if (prompts.length === 2) {
      assert.match(body.prompt, /specific customer or working problem/);
      assert.match(body.prompt, /do not claim personal travel, testing, ownership or experience/);
      assert.match(body.prompt, /visualConstraints/);
      assert.ok(body.prompt.includes(outline.beats[0].visual));
      return Response.json({ response: script });
    }
    assert.match(body.prompt, /without treating them as evidence/);
    assert.match(body.prompt, /first sentence/);
    assert.match(body.prompt, /exact opening promise/);
    assert.match(body.prompt, /real-person quotations/);
    return Response.json({ response: JSON.stringify(verdict()) });
  };
  const input = { topic: 'Repair updates with a clear next action', duration: 45, creationType: 'business' };
  assert.equal(await createStockScript(input), script);
  assert.equal(prompts.length, 3);
  assert.equal(input.editorial.version, 7);
  assert.ok(input.editorial.findings.every(finding => script.includes(finding.evidence)));
  assert.notEqual(editor.editorialFingerprint(brief), editor.editorialFingerprint({ ...brief, creationType: 'business' }));
});

test('a short first crab narration is saved before the existing editor repairs it', async () => {
  const firstDraft = 'Crabs often walk sideways because their legs bend outward.';
  const corrected = 'Crabs often walk sideways because their legs bend outward. Watch how the legs on one side pull while the other side pushes. That sideways step follows the direction their legs can move most easily.';
  const outline = {
    viewerQuestion: 'Why do many crabs walk sideways?', audience: 'Wildlife viewers',
    angles: [
      { angle: 'Connect the leg shape to the sideways step', value: 'Explain the movement viewers see on screen.' },
      { angle: 'Follow one crab crossing a sandy patch', value: 'Keep the movement easy to watch.' },
      { angle: 'Look at the legs on both sides', value: 'Show how the sides work together.' },
    ],
    selectedAngle: 0, structure: 'explanation',
    opening: 'Crabs often walk sideways because their legs bend outward.',
    beats: [
      { point: 'The crab takes a sideways step.', visual: 'A crab walking sideways on sand.' },
      { point: 'One side pushes as the other pulls.', visual: 'Same kind of crab, legs visible as it steps.' },
      { point: 'The direction follows the leg movement.', visual: 'A crab continuing sideways across sand.' },
    ],
    payoff: 'Leg movement makes the sideways step easy.',
    avoid: ['Do not claim all crabs walk sideways.'],
  };
  const evidence = Object.fromEntries(criteria.map(key => [key, { evidence: 'Crabs often walk sideways' }]));
  let calls = 0;
  global.fetch = async (_, init) => {
    const body = JSON.parse(init.body);
    const call = ++calls;
    if (call === 1) return Response.json({ response: JSON.stringify(outline) });
    if (call === 2) {
      assert.match(body.prompt, /at least 25/);
      return Response.json({ response: firstDraft });
    }
    if (call === 4) {
      assert.match(body.prompt, /Rewrite this narration/);
      assert.ok(body.prompt.includes(firstDraft));
      return Response.json({ response: JSON.stringify({ script: corrected }) });
    }
    assert.ok([3, 5].includes(call), 'Expected one edit and a new editorial check');
    return Response.json({ response: JSON.stringify(verdict(evidence)) });
  };
  const input = { topic: 'Why many crabs walk sideways', duration: 35, autoDuration: true, creationType: 'general' };
  const snapshots = [];
  const result = await createStockScript(input, async stage => snapshots.push({ stage, script: input.script }));
  assert.equal(result, corrected);
  assert.ok(snapshots.some(state => state.script === firstDraft && /Narration saved/.test(state.stage)));
  assert.equal(input.editorial.revised, true);
  assert.equal(calls, 5);
});

test('the bounded rewrite retains selected feedback and fingerprints its actual rules', async () => {
  const previous=global.fetch;
  const guidanceRules=['Each beat adds new information; remove repeated motivational filler.'];
  const bad=verdict({specificTakeaway:{passed:false,evidence:'',reason:'The ending does not answer the opening.'}});
  let calls=0;
  global.fetch=async(_,init)=>{
    const body=JSON.parse(init.body); calls++;
    if(calls===1){assert.ok(body.prompt.includes(guidanceRules[0]));return Response.json({response:JSON.stringify(bad)});}
    if(calls===2){assert.ok(body.prompt.includes(guidanceRules[0]));return Response.json({response:JSON.stringify({script})});}
    return Response.json({response:JSON.stringify(verdict())});
  };
  try {
    const result=await editor.editStockNarration({...brief,guidanceRules});
    assert.equal(result.editorial.revised,true);assert.equal(calls,3);
    assert.notEqual(editor.editorialFingerprint(brief),editor.editorialFingerprint({...brief,guidanceRules}));
  } finally {global.fetch=previous;}
});

test('generation checkpoints retain rejected model narration and history on failure', async () => {
  const bad = verdict({ consistentFacts: { passed: false, evidence: '', reason: 'The setup contradicts the claimed outcome.' } });
  responses([bad, { script }, bad]);
  const input = { ...brief, scriptOrigin: 'local-model', creationType: 'general' };
  const snapshots = [];
  await assert.rejects(createStockScript(input, async () => snapshots.push(structuredClone(input))), /contradicts/);
  assert.equal(input.editorialAttempts.length, 2);
  assert.equal(snapshots.at(-1).editorialAttempts.length, 2);
  assert.equal(snapshots.at(-1).script, script);
});

test('owner narration never enters automatic rewriting', async () => {
  global.fetch = async () => { throw new Error('Owner text must not be sent for rewriting'); };
  const input = { ...brief, script: legacyScript, scriptOrigin: 'owner', creationType: 'general' };
  assert.equal(await createStockScript(input), legacyScript);
  assert.equal(input.editorialAttempts, undefined);
});
test('automatic dog narration rejects camera inventories and first-person directions, preserving explicit filmmaking',()=>{
  const topic='A dog exploring the park';
  for(const line of [
    'The video opens with a close‑up of the dog’s excited face.',
    'The camera, mounted on a harness, shifts to a first‑person view.',
    'The camera tilts to capture the thump of paws against the seat.',
    'This shows how a GoPro or phone on a harness can turn a walk into an adventure.',
    'You will learn how to film a dog exploring the park.',
  ]) assert.match(editor.editorialIssues(line,topic,'general').join(' '),/production instructions/,line);
  assert.deepEqual(editor.editorialIssues('A curious dog pauses to sniff the leaves before moving on.',topic,'general'),[]);
  assert.deepEqual(editor.editorialIssues('The camera pans slowly to keep the dog in view.','How to film a dog exploring the park','general'),[]);
  assert.deepEqual(editor.editorialIssues('The camera pans across two friends.','Two friends share a ball','children-story'),[]);
});
test('local camera guard blocks generated narration even when the model review passes',async()=>{
  const cameraScript=script.replace('Replace a vague task with a small action you can actually finish.','The video opens with a close-up of a dog exploring the park.');
  const count=responses([verdict(),{script:cameraScript},verdict()]);
  await assert.rejects(editor.editStockNarration({...brief,topic:'A dog exploring the park',creationType:'general',script:cameraScript}),/production instructions/);
  assert.equal(count(),3,'One rewrite and re-review, without accepting the repeated camera script');
});
test('explicit owner camera narration is retained without automatic editorial requests',async()=>{
  const ownerScript=legacyScript.replace('Replace a vague task with a small action you can actually finish.','The video opens with a close-up of a dog exploring the park.');
  global.fetch=async()=>assert.fail('Owner text must not be sent to a provider');
  const input={...brief,topic:'A dog exploring the park',creationType:'general',script:ownerScript,scriptOrigin:'owner'};
  assert.equal(await createStockScript(input),ownerScript);assert.equal(input.editorialAttempts,undefined);
});

test('quota waits resume each editorial phase without repeating completed provider work', async () => {
  const writer = require('../src/lib/writingModel.ts'), original = writer.generateWritingModel;
  const { WritingWaitError } = require('../src/lib/groqWriter.ts');
  const bad = verdict({ specificTakeaway: { passed: false, evidence: '', reason: 'The promised ending is missing.' } });
  const oversized = script + ' ' + Array(35).fill('extra').join(' ') + '.';
  try {
    for (const phase of ['rewrite', 'length-correction', 'final-review']) {
      const input = { ...brief }, calls = [], history = [];
      let outputs = phase === 'rewrite' ? [bad, new WritingWaitError('quota', 60000)]
        : phase === 'length-correction' ? [bad, {script: oversized}, new WritingWaitError('quota', 60000)]
        : [bad, {script}, new WritingWaitError('quota', 60000)];
      writer.generateWritingModel = async body => {
        calls.push(body.prompt);
        assert.ok(outputs.length, 'No unplanned repeated stage is allowed');
        const value = outputs.shift(); if(value instanceof Error) throw value;
        return Response.json({response:JSON.stringify(value)});
      };
      const attempt = async value => {history.push(value); input.editorialAttempts = [...history];};
      const checkpoint = async value => {input.editorialCheckpoint = value; if(value) input.script = value.script;};
      await assert.rejects(editor.editStockNarration(input, async()=>{}, attempt, checkpoint), WritingWaitError);
      assert.equal(input.editorialCheckpoint.phase, phase);
      const before = calls.length;
      outputs = phase === 'rewrite' ? [{script}, verdict()] : phase === 'length-correction' ? [{script}, verdict()] : [verdict()];
      const result = await editor.editStockNarration(input, async()=>{}, attempt, checkpoint);
      assert.equal(result.script, script); assert.equal(result.editorial.revised, true);
      assert.equal(calls.length - before, phase === 'final-review' ? 1 : 2);
      assert.equal(input.editorialCheckpoint, undefined);
      if(phase==='length-correction') assert.match(calls[before], /Correct only the length/);
      if(phase==='final-review') assert.match(calls[before], /Act as a careful script editor/);
    }
  } finally { writer.generateWritingModel = original; }
});

test('retained preliminary findings require exact context, six real findings and current local guards', async () => {
  const history=[]; responses([verdict()]);
  await editor.editStockNarration(brief, async()=>{}, async attempt=>history.push(attempt));
  const saved=structuredClone(history[0]);
  const cached=responses([]);
  assert.equal((await editor.editStockNarration({...brief,editorialAttempts:[saved]})).script,script);assert.equal(cached(),0);
  for(const mutate of [
    input=>{input.duration=46;}, input=>{input.feedbackRevision='new';},input=>{input.guidanceRules=['Different rule'];},
    input=>{input.script=script+' Read the result aloud.';},input=>{input.editorialAttempts[0].error='failed';},
    input=>{input.editorialAttempts[0].findings=[];},input=>{input.editorialAttempts[0].findings[0].evidence='Invented quotation';},
    input=>{input.editorialAttempts[0].findings[0].severity='warning';},
    input=>{input.editorialAttempts[0].findings=[null];},
    input=>{input.editorialAttempts=[null];},
  ]) {
    const input={...brief,editorialAttempts:[structuredClone(saved)]}; mutate(input);
    const count=responses([verdict()]); await editor.editStockNarration(input); assert.equal(count(),1);
  }
  const short='Name a small task and stop. '+script.split(' ').slice(0,40).join(' ')+'.';
  const input={...brief,script:short};
  const forged={...saved,script:short,fingerprint:editor.editorialFingerprint(input)};
  forged.findings=forged.findings.map(item=>({...item,evidence:'Name a small task'}));
  const count=responses([{script},verdict()]);
  assert.equal((await editor.editStockNarration({...input,editorialAttempts:[forged]})).script,script);
  assert.equal(count(),2,'local length failure is recomputed even with matching saved model findings');
});

test('malformed review correction survives quota without starting another initial review', async () => {
  const writer=require('../src/lib/writingModel.ts'),original=writer.generateWritingModel;
  const {WritingWaitError,WritingOutputValidationError}=require('../src/lib/groqWriter.ts');
  try {
    for(const invalid of [verdict({causalOrder:{evidence:''}}),new WritingOutputValidationError('fixed category')]){
      const input={...brief},history=[],prompts=[];
      let values=[invalid,new WritingWaitError('quota',60000)];
      writer.generateWritingModel=async body=>{
        prompts.push(body.prompt);assert.ok(values.length);const value=values.shift();
        if(value instanceof Error)throw value;return Response.json({response:JSON.stringify(value)});
      };
      const save=async checkpoint=>{input.editorialCheckpoint=checkpoint;};
      const attempt=async value=>{history.push(value);input.editorialAttempts=history;};
      await assert.rejects(editor.editStockNarration(input,async()=>{},attempt,save),WritingWaitError);
      assert.equal(input.editorialCheckpoint.phase,'initial-review');assert.ok(input.editorialCheckpoint.reviewCorrection);
      values=[verdict()];
      const result=await editor.editStockNarration(input,async()=>{},attempt,save);
      assert.equal(result.script,script);assert.equal(prompts.length,3);assert.match(prompts[2],/Correct the REVIEW only/);
    }
  } finally {writer.generateWritingModel=original;}
});

test('generation saves revised narration and invalidates stale visuals before a quota wait', async () => {
  const writer=require('../src/lib/writingModel.ts'),original=writer.generateWritingModel;
  const {WritingWaitError}=require('../src/lib/groqWriter.ts');
  const revised=script.replace('loose spoons','clean spoons'), snapshots=[];
  const input={...brief,scriptOrigin:'local-model',creationType:'general',storyboard:[{marker:'old'}],stockPreparation:{marker:'old'},visualTerms:['old'],visualTermsOrigin:'local-model'};
  const bad=verdict({topicAnswer:{passed:false,evidence:'',reason:'The topic needs a clearer action.'}});
  let values=[bad,{script:revised},new WritingWaitError('quota',60000)];
  writer.generateWritingModel=async()=>{assert.ok(values.length);const value=values.shift();if(value instanceof Error)throw value;return Response.json({response:JSON.stringify(value)});};
  try {
    await assert.rejects(createStockScript(input,async()=>snapshots.push(structuredClone(input))),WritingWaitError);
    assert.equal(input.script,revised);assert.equal(input.editorialCheckpoint.phase,'final-review');
    assert.equal(input.storyboard,undefined);assert.equal(input.stockPreparation,undefined);assert.equal(input.visualTerms,undefined);
    assert.ok(snapshots.some(snapshot=>snapshot.script===revised&&snapshot.editorialCheckpoint?.phase==='length-correction'));
    values=[verdict()];assert.equal(await createStockScript(input,async()=>snapshots.push(structuredClone(input))),revised);assert.equal(input.editorialCheckpoint,undefined);
    assert.ok(snapshots.some(snapshot=>snapshot.editorial?.revised===true&&!snapshot.editorialCheckpoint),'phase removal and approved verdict are persisted together');
  } finally {writer.generateWritingModel=original;}
});

test('a completed final review survives an interrupted final checkpoint write', async()=>{
  const history=[],input={...brief};
  responses([verdict({topicAnswer:{passed:false,evidence:'',reason:'A clearer action is required.'}}),{script},verdict()]);
  await assert.rejects(editor.editStockNarration(input,async()=>{},async attempt=>{
    history.push(attempt);input.editorialAttempts=[...history];
  },async checkpoint=>{
    if(!checkpoint)throw new Error('Disk interrupted');
    input.editorialCheckpoint=checkpoint;input.script=checkpoint.script;
  }),/Disk interrupted/);
  assert.equal(input.editorialCheckpoint.phase,'final-review');
  const count=responses([]);
  const resumed=await editor.editStockNarration(input);
  assert.equal(resumed.editorial.revised,true);assert.equal(count(),0,'validated final evidence is retained, not requested again');
});

test('generated narration uses a concise word budget without changing the owner budget', () => {
  const briefPolicy = require('../src/lib/stockBrief.ts');
  assert.deepEqual(briefPolicy.stockScriptWordRange(20), { min: 38, max: 50 });
  assert.deepEqual(briefPolicy.stockScriptWordRange(45), { min: 86, max: 113 });
  assert.deepEqual(briefPolicy.stockScriptWordRange(45, true), { min: 106, max: 140 });
  assert.equal(briefPolicy.stockScriptTargetWords(45), 99);
  assert.equal(briefPolicy.stockNarrationError(script, 45), null);
  assert.match(briefPolicy.stockNarrationError(legacyScript, 45), /words/);
  assert.equal(briefPolicy.stockNarrationError(legacyScript, 45, true), null);
  assert.equal(editor.stockVoiceRate(script, 45), 1, 'Shorter narration is not slowed to pad the requested seconds');
});

test('timed caption validation detects a missing or reordered ending without guessing timings', () => {
  const { validateTimedCaptions } = require('../src/lib/timedCaptions.ts');
  const complete = [{ start: 0, end: 1.2, text: "Don't add filler." }, { start: 1.2, end: 2, text: 'Keep the ending.' }];
  assert.equal(validateTimedCaptions(complete, 2.2, 'Don’t add filler. Keep the ending.'), complete);
  assert.throws(() => validateTimedCaptions(complete.slice(0, 1), 2.2, "Don't add filler. Keep the ending."), /complete narration.*ending/);
  assert.throws(() => validateTimedCaptions([{ ...complete[0], text: 'Keep the ending.' }, { ...complete[1], text: "Don't add filler." }], 2.2, "Don't add filler. Keep the ending."), /complete narration/);
  assert.equal(validateTimedCaptions(complete.slice(0, 1), 2.2).length, 1, 'Other workflows keep the original timing-only contract');
  assert.throws(() => validateTimedCaptions(complete, 1.4, "Don't add filler. Keep the ending."), /outside the video/);
});
