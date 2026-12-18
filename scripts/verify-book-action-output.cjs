// A complete original retelling of a public-domain fable, rendered offline.
// The isolated fixture has no owner settings, media, model or publishing access.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const project = fsSync.realpathSync(path.resolve(__dirname, '..'));
const execute = promisify(execFile);
const binary = kind => path.join(project, 'node_modules', '@' + kind + '-installer', process.platform + '-' + process.arch, kind + (process.platform === 'win32' ? '.exe' : ''));
const normalize = value => value.replace(/\s+/gu, ' ').trim();
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

async function probe(filename) {
  const result = await execute(binary('ffprobe'), ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', filename], { windowsHide: true, timeout: 20000, maxBuffer: 65536 });
  return JSON.parse(result.stdout);
}

async function rawFrame(filename, seconds) {
  const result = await execute(binary('ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-filter_threads', '1', '-threads', '1', '-ss', seconds.toFixed(6), '-i', filename,
    '-frames:v', '1', '-vf', 'scale=180:320', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { windowsHide: true, timeout: 30000, maxBuffer: 256000, encoding: 'buffer' });
  assert.equal(result.stdout.length, 180 * 320 * 3, 'Every saved shot must decode to an actual picture');
  return result.stdout;
}

function difference(left, right, rows = 320) {
  let amount = 0;
  for (let index = 0; index < 180 * rows * 3; index++) amount += Math.abs(left[index] - right[index]);
  return amount / (180 * rows * 3);
}

async function main() {
  assert.equal(process.platform, 'win32', 'The offline speech proof requires Windows');
  assert.equal(process.argv.length, 2, 'This fixed public proof does not accept media or provider arguments');
  const requested = process.env.PHOENIX_BOOK_PROOF_DIR;
  assert.ok(requested && path.isAbsolute(requested), 'Set a new absolute proof directory outside the project');
  const output = path.resolve(requested);
  assert.match(path.basename(output), /^phoenix-book-action-[A-Za-z0-9-]+$/);
  assert.ok(output !== project && !output.startsWith(project + path.sep), 'Proof data must stay outside the checkout');
  await fs.mkdir(output, { recursive: false });
  const runtime = path.join(output, 'fixture');
  await fs.mkdir(path.join(runtime, 'scripts'), { recursive: true });
  for (const filename of ['synthesize-local-voice.ps1', 'speech-timing.cs']) await fs.copyFile(path.join(project, 'scripts', filename), path.join(runtime, 'scripts', filename));
  process.env.PHOENIX_FFMPEG_PATH = binary('ffmpeg');
  process.env.PHOENIX_FFPROBE_PATH = binary('ffprobe');
  process.env.PHOENIX_KIDS_STOCK_BACKGROUNDS = '0';
  require(path.join(project, 'node_modules', 'ts-node')).register({ project: path.join(project, 'tsconfig.json'), transpileOnly: true,
    compilerOptions: { module: 'commonjs', moduleResolution: 'node' } });
  process.chdir(runtime);
  global.fetch = async () => { throw new Error('The offline Crow proof must not call any provider'); };
  const load = name => require(path.join(project, 'src', 'lib', name + '.ts'));
  const { automaticBookStory } = load('automaticBookStories');
  const { renderKidsVideo } = load('kidsRenderer');
  const { tryWithLocalRenderSlot, heavyWorkStatus } = load('renderResources');
  const { selectStockRecording, stockRecordingMetadata } = load('stockMusicLibrary');
  const { parseSrt, validateTimedCaptions } = load('timedCaptions');
  const story = automaticBookStory('crow-pitcher');
  assert.ok(story && story.scenes.length === 5);
  assert.deepEqual(story.scenes.flatMap(scene => scene.performance.actions), ['inspect', 'pick', 'drop', 'rise', 'drink']);
  const id = 'ae8a9692-bb64-4b73-b4cc-97ca95f79fc0';
  const bed = selectStockRecording('warm', id, [], false, [], true);
  const track = stockRecordingMetadata(bed);
  const musicDirectory = path.join(runtime, 'assets', 'music', 'lofi-cc0-v1');
  await fs.mkdir(musicDirectory, { recursive: true });
  await fs.copyFile(path.join(project, 'assets', 'music', 'lofi-cc0-v1', track.filename), path.join(musicDirectory, track.filename));
  const script = story.scenes.map(scene => scene.narration).join(' ');
  let rendered;
  const existing = process.env.PHOENIX_BOOK_RENDER_DIR;
  if (existing) {
    assert.ok(path.isAbsolute(existing), 'An existing render directory must be absolute');
    rendered = { file: path.join(existing, 'final.mp4') };
  } else {
    const admitted = await tryWithLocalRenderSlot(() => renderKidsVideo(id, {
      topic: story.title, script, bookStoryId: story.id, bookScenes: story.scenes, bookMusicBed: bed,
      creationType: 'children-story', duration: 60, autoDuration: true, aspect: '9:16', language: 'English',
      voice: 'local-windows-voice', publishingFormat: 'youtube-short',
    }, async (percent, message) => console.log(percent + '% ' + message)), 'Offline book quality verification');
    assert.ok(admitted.acquired, 'Normal heavy-work admission unavailable: ' + JSON.stringify(await heavyWorkStatus()));
    rendered = admitted.value;
    assert.equal(rendered.visualMode, 'book-action');
    assert.equal(rendered.script, script);
    assert.equal(normalize(rendered.captions.join(' ')), script);
    assert.ok(rendered.musicRecording && rendered.musicRecording.credit.licence === 'CC0-1.0');
  }
  const directory = path.dirname(rendered.file);
  const media = await probe(rendered.file), seconds = Number(media.format.duration);
  const picture = media.streams.find(stream => stream.codec_type === 'video');
  assert.deepEqual([picture.width, picture.height, picture.codec_name], [720, 1280, 'h264']);
  assert.ok(media.streams.some(stream => stream.codec_type === 'audio' && stream.codec_name === 'aac'));
  assert.ok(seconds > 10 && seconds < 55, 'The actual story decides its ending without padding to the requested minute');
  assert.equal(normalize(await fs.readFile(path.join(directory, 'narration.txt'), 'utf8')), script);
  const timing = JSON.parse(await fs.readFile(path.join(directory, 'audio-timing.json'), 'utf8'));
  assert.equal(timing.tempoFactor, 1);
  assert.ok(Math.abs(seconds - timing.sourceSeconds) <= .12);
  assert.ok(['speech-engine-word-onsets', 'voicestudio-waveform-estimates', 'voicestudio-phrase-boundaries'].includes(timing.captionTiming));
  assert.ok(['speech-engine-word-onsets', 'voicestudio-phrase-boundaries'].includes(timing.visualSceneTiming));
  const captions = parseSrt(await fs.readFile(path.join(directory, 'captions.srt'), 'utf8'));
  validateTimedCaptions(captions, seconds, script);
  assert.match(captions.at(-1).text, /crow drank\.$/);
  assert.ok(seconds - captions.at(-1).end <= .2, 'The finished video stops at the final spoken line');
  const assStyle = (await fs.readFile(path.join(directory, 'captions.ass'), 'utf8')).split(/\r?\n/).find(line => line.startsWith('Style: Caption,')).split(',');
  assert.equal(assStyle[15], '1', 'Subtitles must use plain text styling');
  assert.equal(assStyle[16], '0', 'Subtitles must have no outline');
  const effects = JSON.parse(await fs.readFile(path.join(directory, 'book-effects.json'), 'utf8'));
  assert.ok(effects.some(event => event.kind === 'pebble') && effects.some(event => event.kind === 'splash'));
  assert.ok(effects.every(event => event.at > 0 && event.at < seconds));
  const musicFile = path.join(directory, 'book-music.flac');
  const musicProbe = await probe(musicFile);
  assert.ok(Math.abs(Number(musicProbe.format.duration) - seconds) < .12, 'The music covers the same complete edit');
  const playlist = await fs.readFile(path.join(directory, 'scenes.txt'), 'utf8');
  const shots = [...playlist.matchAll(/^file '(book-action-\d+\.mp4)'\r?\nduration (\d+\.\d+)$/gm)];
  assert.equal(shots.length, story.scenes.length);
  assert.ok(Math.abs(shots.reduce((total, shot) => total + Number(shot[2]), 0) - seconds) <= .12);
  const sharp = require(path.join(project, 'node_modules', 'sharp'));
  sharp.concurrency(1);
  sharp.cache({ memory: 8, files: 0, items: 2 });
  const tiles = [], changes = [];
  let offset = 0;
  for (const [index, shot] of shots.entries()) {
    const filename = path.join(directory, shot[1]), span = Number(shot[2]);
    const marker = JSON.parse(await fs.readFile(filename + '.json', 'utf8'));
    assert.equal(marker.sha, hash(await fs.readFile(filename)), 'The reviewed shot and cached bytes must agree');
    assert.equal(marker.source, index);
    assert.deepEqual(marker.actions, story.scenes[index].performance.actions);
    const frames = [];
    for (const fraction of [.08, .54, .88]) frames.push(await rawFrame(filename, span * fraction));
    const motion = Math.max(difference(frames[0], frames[1]), difference(frames[1], frames[2]));
    const background = Math.max(difference(frames[0], frames[1], 25), difference(frames[1], frames[2], 25));
    assert.ok(motion > .5, 'Each decoded shot must contain real visible changes');
    assert.ok(background < Math.max(.3, motion * .15), 'The top background stays fixed while the subject acts');
    changes.push({ scene: story.scenes[index].title, actions: marker.actions, pictureDifference: +motion.toFixed(3), backgroundDifference: +background.toFixed(3) });
    for (const [row, fraction] of [.15, .7].entries()) {
      const frame = await rawFrame(rendered.file, Math.min(seconds - .05, offset + span * fraction));
      tiles.push({ input: frame, raw: { width: 180, height: 320, channels: 3 }, left: index * 180, top: row * 320 });
    }
    offset += span;
  }
  await sharp({ create: { width: 900, height: 640, channels: 3, background: '#242930' } }).composite(tiles).jpeg({ quality: 88 }).toFile(path.join(output, 'book-action-frames.jpg'));
  sharp.cache(false);
  await fs.copyFile(rendered.file, path.join(output, 'book-action.mp4'));
  await fs.copyFile(path.join(directory, 'captions.srt'), path.join(output, 'book-action-captions.srt'));
  const proof = { title: story.title, source: story.sourceUrl, duration: seconds, script,
    scenes: changes, measuredSpeech: true, captions: captions.length, tempoFactor: timing.tempoFactor,
    captionTiming: timing.captionTiming, sceneTiming: timing.visualSceneTiming, effects,
    music: existing ? { file: 'book-music.flac', sha256: hash(await fs.readFile(musicFile)) } : rendered.musicRecording.credit,
    sourceMode: existing ? 'existing full render inspected' : 'production renderer in isolated offline fixture',
    note: 'Decoded motion and timing checks. These checks do not replace viewing and listening to the finished story.' };
  await fs.writeFile(path.join(output, 'book-action-proof.json'), JSON.stringify(proof, null, 2));
  console.log(JSON.stringify({ output, duration: seconds, shots: shots.length, captions: captions.length, motionChecks: changes }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
