const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node' } });
const { validateVoiceStudioSettings, voiceStudioCues } = require('../src/lib/voiceStudio');
const { storySpeechPlan, regroupKidsPhraseCues } = require('../src/lib/kidsSpeechTiming');
const { storySoundProfile, storyEffectsWav, fitStoryBed } = require('../src/lib/storySound');
const revision = '724fb5abbf5502583fb520898d45929e62f02c0b';

test('only an approved, pinned local VoiceStudio installation can be selected', () => {
  const settings = { enabled: true, licenseAccepted: true, python: path.resolve('runtime/python.exe'), modelDirectory: path.resolve('models', revision) };
  assert.deepEqual(validateVoiceStudioSettings(settings), settings);
  for (const change of [{ licenseAccepted: false }, { enabled: false }, { python: 'https://example.com/python.exe' }, { python: '//server/python.exe' }, { python: path.resolve('other.exe') }, { modelDirectory: path.resolve('models/main') }]) {
    assert.throws(() => validateVoiceStudioSettings({ ...settings, ...change }), /configuration is invalid/);
  }
});

const fixture = () => ({ source: 'voicestudio-phrase-boundaries', cues: [
  { text: 'Meera planted a seed.', start: 0, end: 2 },
  { text: 'हरी पत्ती निकली।', start: 2.07, end: 4 },
] });
const captions = ['Meera planted a seed.', 'हरी पत्ती निकली।'];

test('English and Hindi captions retain their own measured speech and silence boundaries', () => {
  const cues = voiceStudioCues(fixture(), captions, 4, 4);
  assert.equal(cues[1].start, 2.07);
  assert.equal(cues[0].end, 2);
  assert.deepEqual(cues.map(cue => cue.text), captions);
  assert.equal(voiceStudioCues(fixture(), captions, 4, 3.8)[1].end, 3.8);
});

test('wrong, overlapping, missing and non-finite phrase evidence never becomes caption timing', () => {
  for (const value of [null, {}, { ...fixture(), source: 'invented' }, { ...fixture(), cues: [] },
    { ...fixture(), cues: [{ text: captions[0], start: -1, end: 2 }, fixture().cues[1]] },
    { ...fixture(), cues: [fixture().cues[0], { text: captions[1], start: 1, end: 4 }] },
    { ...fixture(), cues: [fixture().cues[0], { text: 'Unrelated narration', start: 2.07, end: 4 }] },
    { ...fixture(), cues: [fixture().cues[0], { text: captions[1], start: 2.07, end: Infinity }] },
  ]) assert.throws(() => voiceStudioCues(value, captions, 4));
  assert.throws(() => voiceStudioCues(fixture(), captions, 3));
  assert.throws(() => voiceStudioCues(fixture(), captions, 4, NaN));
});

test('the one-shot adapter retains offline, one-thread and parent-exit containment', () => {
  const fs = require('node:fs');
  const adapter = fs.readFileSync(path.join(__dirname, '../src/lib/voiceStudio.ts'), 'utf8');
  const worker = fs.readFileSync(path.join(__dirname, 'synthesize-voicestudio.py'), 'utf8');
  assert.match(adapter, /HeavyWorkWaitError/);
  assert.match(adapter, /800 \* 1024 \* 1024/);
  assert.match(adapter, /HF_HUB_OFFLINE: "1"/);
  assert.match(adapter, /"--parent-pid", String\(process.pid\)/);
  assert.match(worker, /auto_download=False/);
  assert.match(worker, /intra_op_num_threads=1, inter_op_num_threads=1/);
  assert.match(worker, /psutil\.Process\(os\.getppid\(\)\)/);
  assert.match(worker, /os\._exit\(3\)/);
});

function utterances(plan) {
  let cursor = 0;
  return plan.phraseSizes.map(size => {
    const text = plan.captions.slice(cursor, cursor + size).join(' ');
    cursor += size;
    return text;
  });
}

test('subtitle wrapping never creates recordings for tight or and the', () => {
  const scenes = ['The lion lunged, and the ropes pulled tight.', 'He let the mouse go, and the mouse promised to return.'];
  const plan = storySpeechPlan(scenes);
  assert.deepEqual(utterances(plan), scenes);
  assert.equal(plan.captions.join(' '), scenes.join(' '));
  assert.ok(plan.captions.every(caption => caption.split(' ').length > 1));
  assert.ok(plan.captions.every(caption => !/\b(?:and|the|his|a|an|to|of)$/i.test(caption)));
  assert.ok(plan.phraseSizes.every(size => size > 1));
});

test('English honorifics and Hindi sentences retain words, order and scene boundaries', () => {
  for (const scenes of [
    ['Mr. Parker picked up the lantern. Mrs. Patel held the gate.', 'They carried it inside and set it beside the door.'],
    ['एक प्यासा कौआ घड़े के पास आया और पानी तक पहुँचने की कोशिश करने लगा।', 'उसने एक कंकड़ उठाया और घड़े में डाल दिया।', 'पानी ऊपर आया, और कौए ने अपनी प्यास बुझाई।'],
  ]) {
    const plan = storySpeechPlan(scenes, 7);
    assert.equal(plan.captions.join(' '), scenes.join(' '));
    assert.ok(plan.captions.every(line => line.length <= 50));
    assert.ok(!plan.captions.some(line => /(?:Mr|Mrs|Dr)\.$/.test(line)));
    const timed = plan.captions.map((text,i) => ({text,start:i,end:i+.9,duration:.9}));
    assert.deepEqual(regroupKidsPhraseCues(scenes,timed).map(c => c.text), scenes);
    for (const line of utterances(plan)) assert.ok(line.length <= 240);
  }
});

test('long sentences are bounded at clauses while preserving the complete final words', () => {
  const sentence = 'The little mouse watched the lion from the edge of the grass, and when the lion slowly raised his enormous paw above the dusty ground, the mouse stepped back and waited until there was a safe path towards home.';
  const plan = storySpeechPlan([sentence]);
  assert.equal(utterances(plan).join(' '), sentence);
  assert.ok(plan.phraseSizes.length >= 2);
  assert.ok(utterances(plan).every(line => line.length <= 240));
  assert.ok(utterances(plan).every(line => line.split(' ').length >= 4));
  assert.match(plan.captions.at(-1), /home\.$/);
});

test('story sound follows action, atmosphere and Hindi narration instead of a fixed warm setting', () => {
  assert.equal(storySoundProfile('The lion lunged while the mouse escaped from the net.').mood, 'journey');
  assert.equal(storySoundProfile('A quiet night under the moon.').mood, 'reflective');
  assert.equal(storySoundProfile('कौआ तूफान से भागा।').mood, 'journey');
  assert.equal(storySoundProfile('शांत रात में चाँद चमक रहा था।').mood, 'reflective');
  assert.equal(storySoundProfile('They gave their friend a flower.').mood, 'warm');
});

test('effects are confined to actual scene contacts and leave the rest of the timeline silent', () => {
  const quiet = storyEffectsWav(2, []);
  const action = storyEffectsWav(2, [{kind:'pebble',at:1}]);
  assert.equal(action.subarray(0,4).toString(), 'RIFF');
  assert.equal(action.readUInt32LE(24),24000);
  assert.equal(action.length, quiet.length);
  assert.deepEqual(action.subarray(44, 44 + 48000), quiet.subarray(44, 44 + 48000));
  assert.ok(action.subarray(44 + 48000).some(v => v !== 0));
  assert.deepEqual(action.subarray(44 + 70000), quiet.subarray(44 + 70000));
  for (const event of [{kind:'snap',at:-1},{kind:'pebble',at:2},{kind:'flutter',at:NaN}]) {
    assert.throws(() => storyEffectsWav(2,[event]), /outside/);
  }
});

test('music matching can move the instrumental but never mutates the saved selection or speech cuts', () => {
  const { selectStockRecording } = require('../src/lib/stockMusicLibrary');
  const manifest = require('../assets/music/lofi-cc0-v1/manifest.json');
  const bed = selectStockRecording('warm','speech-proof',[],true,[],true), before = {...bed};
  const cuts = [1.8,5.1,9.4], original = [...cuts];
  const fitted = fitStoryBed(bed,cuts);
  assert.equal(fitted.trackId, bed.trackId);
  assert.deepEqual(bed,before);
  assert.deepEqual(cuts,original);
  assert.ok(manifest.recordings.find(track=>track.id===bed.trackId).onsets.seconds.includes(fitted.offsetSeconds));
});
