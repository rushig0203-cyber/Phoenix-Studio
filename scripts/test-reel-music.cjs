const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
require('ts-node').register({project:path.join(__dirname,'../tsconfig.json'),transpileOnly:true,compilerOptions:{module:'commonjs',moduleResolution:'node'}});
const {REEL_MUSIC_SEEDS,REEL_MUSIC_LOOKUP_LIMIT,reelMusicBriefSchema,reelMusicPreference,musicSeedMatches,musicSeedsFor,musicCatalogQueries,rankMusicCatalog,musicBriefFromReview}=require('../src/lib/reelMusic');
const {postingMediaFingerprint,VISION_MODEL}=require('../src/lib/postingEvidence');

const brief=(mood='calm',energy='low',extra={})=>({version:1,mood,energy,reason:'Soft light and trees suggest a restrained visual mood.',evidenceFrames:[1],...extra});
const seed=title=>{
  const result=REEL_MUSIC_SEEDS.find(candidate=>candidate.title===title);
  assert.ok(result,`Missing expected verified seed: ${title}`);
  return result;
};
const track=(title,display_artist,audio_id='123')=>({audio_id,title,display_artist});
const review=(observations,musicBrief,extra={})=>({
  id:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',title:'Unrelated title',source:{kind:'pexels'},outputs:{instagram:{duration:42.021}},
  quality:{postCopy:'Unrelated posting copy.',hashtags:['#Unrelated'],postingAnalysis:{status:'COMPLETE',observations,musicBrief}},...extra,
});

test('verified originals require exact normalized title and artist',()=>{
  assert.equal(musicSeedMatches(track('HOLOCENE','Bon Iver'),seed('Holocene')),true);
  assert.equal(musicSeedMatches(track('Take Me Home Country Roads','JOHN DENVER'),seed('Take Me Home, Country Roads')),true);
  assert.equal(musicSeedMatches(track('saman','Olafur Arnalds'),seed('saman')),true);
  assert.equal(musicSeedMatches(track('Experience','Ludovico Einaudi, Daniel Hope & I Virtuosi Italiani'),seed('Experience')),true);
});

test('recognized original reissue suffixes and known artist credits preserve identity without accepting extra artists',()=>{
  for(const title of ['Holocene (Remastered)', 'Holocene - 2024 Remaster', 'Holocene [Original Version]', 'Holocene - Album Version']) {
    assert.equal(musicSeedMatches(track(title,'Bon Iver'),seed('Holocene')),true,title);
  }
  assert.equal(musicSeedMatches(track('Experience','Daniel Hope & I Virtuosi Italiani, Ludovico Einaudi'),seed('Experience')),true);
  assert.equal(musicSeedMatches(track('Experience','Daniel Hope & I Virtuosi Italiani, Ludovico Einaudi, Guest'),seed('Experience')),false);
  assert.equal(musicSeedMatches(track('Holocene (Remastered)','A cover artist'),seed('Holocene')),false);
});

test('peaceful discovery prioritizes quiet instrumentals while lively visuals can still use trends',()=>{
  const queries=musicCatalogQueries(brief());
  assert.deepEqual(queries,['saman Ólafur Arnalds','ambient instrumental','gentle piano instrumental']);
  assert.equal(musicCatalogQueries(brief('energetic','high'))[1],'Adventure Of A Lifetime Coldplay');
  assert.deepEqual(musicCatalogQueries(brief('uncertain','unknown')),[]);
  assert.ok(queries.length<=REEL_MUSIC_LOOKUP_LIMIT);
  assert.deepEqual(musicCatalogQueries(brief(),'1'),queries,'A quiet brief does not widen to vocals merely for variety');
  assert.deepEqual(musicCatalogQueries(brief('calm','medium')),queries,'Medium visual energy should not override a calm mood');
  assert.deepEqual(musicCatalogQueries(brief('calm','high')),queries,'Contradictory energy should not choose energetic audio for a calm scene');
});

test('explicit Instagram music preferences use fitting originals and reject mislabeled language or mixes', () => {
  const english = reelMusicPreference('english-and-instrumental');
  const hindi = reelMusicPreference('hindi-and-instrumental');
  const instrumental = reelMusicPreference('instrumental-only');
  assert.equal(reelMusicPreference('auto'), undefined);
  const tracks = [track('Holocene', 'Bon Iver', '101'), track('O Sanam', 'Lucky Ali', '102'),
    track('Iktara (From "Wake Up Sid")', 'Amit Trivedi, Kavita Seth & Amitabh Bhattacharya', '103'),
    track('Iktara - Lofi Flip', 'Kavita Seth & Amitabh Bhattacharya', '104'),
    track('O Sanam', 'An unrelated cover artist', '105'), track('saman', 'Ólafur Arnalds', '106')];
  assert.deepEqual(rankMusicCatalog(tracks, brief(), 6, english).map(item => item.audio_id), ['101', '106']);
  assert.deepEqual(rankMusicCatalog(tracks, brief(), 6, hindi).map(item => item.audio_id), ['102', '103', '106']);
  assert.deepEqual(rankMusicCatalog(tracks, brief(), 6, instrumental).map(item => item.audio_id), ['106']);
  const hindiQueries = musicCatalogQueries(brief(), 'reel-1', hindi);
  assert.ok(hindiQueries.some(query => query.startsWith('Lamha Ye')));
  assert.ok(hindiQueries.some(query => query.startsWith('Pyar Ka Kalma')));
  assert.ok(hindiQueries.length <= REEL_MUSIC_LOOKUP_LIMIT);
});

test('verified recordings exposed by the business catalog are searched in their own language', () => {
  const calm = brief();
  const tracks = [track('Take Me Home', 'Giulio Cercato', '810'), track('Lamha Ye', 'Prateek Gandhi', '811'),
    track('Pyar Ka Kalma', 'Prateek Gandhi', '812'), track('Pyar Ka Kalma (Instrumental)', 'Prateek Gandhi', '813')];
  assert.ok(musicCatalogQueries(calm, 'reel-2', 'english-and-instrumental').includes('Take Me Home Giulio Cercato'));
  assert.deepEqual(rankMusicCatalog(tracks, calm, 6, 'english-and-instrumental').map(item => item.audio_id), ['810', '813']);
  assert.deepEqual(rankMusicCatalog(tracks, calm, 6, 'hindi-and-instrumental', ['811']).map(item => item.audio_id), ['812', '811', '813']);
  assert.deepEqual(rankMusicCatalog(tracks, calm, 6, 'instrumental-only').map(item => item.audio_id), ['813']);
});

test('another suitable recording moves ahead of music used on a recent Reel', () => {
  const tracks = [track('O Sanam', 'Lucky Ali', '201'), track('Iktara', 'Kavita Seth & Amitabh Bhattacharya', '202')];
  const preference = 'hindi-and-instrumental';
  assert.deepEqual(rankMusicCatalog(tracks, brief(), 6, preference, ['201']).map(item => item.audio_id), ['202', '201']);
  assert.deepEqual(rankMusicCatalog(tracks, brief(), 6, preference, ['202', '201']).map(item => item.audio_id), ['201', '202']);
});

test('therapy and sleep utilities do not become a reel soundtrack merely from calm instrumental labels',()=>{
  const result=rankMusicCatalog([
    track('Guided Meditation (Instrumental)','Fixture','1'),
    track('Deep Sleep Ambient Instrumental','Fixture','2'),
    track('White Noise Calm Instrumental','Fixture','3'),
    track('Calm Piano (Instrumental)','Fixture','4'),
  ],brief());
  assert.deepEqual(result.map(item=>item.audio_id),['4']);
});

test('peaceful reels reject vocals, dance beats and beat-led lofi even when a title also says calm',()=>{
  const result=rankMusicCatalog([
    track('Holocene','Bon Iver','11'),track('Banana Pancakes','Jack Johnson','12'),
    track('Calm Lofi Beat Instrumental','Fixture','13'),track('Soft Piano Drums Instrumental','Fixture','14'),
    track('Peaceful Ambient (Instrumental)','Fixture','15'),track('saman','Ólafur Arnalds','16'),
  ],brief());
  assert.deepEqual(result.map(candidate=>candidate.audio_id),['16','15']);
  assert.ok(result.every(candidate=>candidate.recommendation.kind==='instrumental'));
});

test('non-seed catalog instrumentals with relevant descriptive styles can rank without an original-song allowlist',()=>{
  const result=rankMusicCatalog([
    track('Peaceful Meadow (Instrumental)','Fixture composer','201'),
    track('Quiet Rain - No Vocals','Fixture piano','202'),
    track('saman','Ólafur Arnalds','203'),
    track('Quiet Rain - No Vocals','Fixture piano','202'),
  ],brief());
  assert.equal(result.length,3);
  assert.equal(result[0].audio_id,'203');
  assert.deepEqual(result.map(value=>value.recommendation.rank),[1,2,3]);
  assert.ok(result.some(value=>value.audio_id==='201'&&value.recommendation.kind==='instrumental'));
  assert.ok(result.every(value=>value.recommendation.reason.length<=200));
});

test('English-looking titles, unknown vocals, unrelated trends and conflicting metadata cannot auto-select',()=>{
  const candidates=[
    track('Peaceful Meadow','Unknown artist','301'),
    track('Calm English Song','Unknown singer','302'),
    track('Dance Party (Instrumental)','Unknown artist','303'),
    track('Calm Dance Instrumental','Unknown artist','304'),
    track('Calm Instrumental With Vocals','Unknown artist','305'),
    track('Calm Not English Vocals','Unknown artist','306'),
    track('Holocene - Live','Bon Iver','307'),
    track('Holocene','Cover artist','308'),
    track('Peaceful Piano (Karaoke Instrumental)','Unknown artist','309'),
  ];
  assert.deepEqual(rankMusicCatalog(candidates,brief()),[]);
  const explicit=rankMusicCatalog([track('Warm Acoustic (English Vocals)','Fixture singer','310')],brief('warm','low'));
  assert.deepEqual(explicit,[],'A title label cannot verify the language of unknown vocals');
  assert.deepEqual(rankMusicCatalog(candidates,brief('uncertain','unknown')),[]);
});

test('instrumental labels reject conflicting vocals while preserving explicit no-vocals labels',()=>{
  for(const title of [
    'Calm instrumental with Hindi vocals',
    'Calm instrumental featuring vocals',
    'Calm instrumental with English singing',
    'Calm instrumental featuring a singer',
    'Calm instrumental with vocal harmonies',
    'Calm without vocals instrumental featuring Hindi vocals',
    'Calm not instrumental',
    'Calm noninstrumental no vocals',
    'Calm non-instrumental',
  ]) assert.deepEqual(rankMusicCatalog([track(title,'Fixture artist')],brief()),[],title);
  for(const title of ['Calm without vocals instrumental','Calm instrumental no vocals','Calm - No Vocals']) {
    const result=rankMusicCatalog([track(title,'Fixture artist')],brief());
    assert.equal(result.length,1,title);assert.equal(result[0].recommendation.kind,'instrumental');
  }
});

test('catalog ranking returns at most six stable, unique tracks after comparing the entire bounded input',()=>{
  const candidates=Array.from({length:20},(_,index)=>track(`Peaceful Meadow ${index} (Instrumental)`,'Fixture composer',`${400+index}`));
  const result=rankMusicCatalog([...candidates,track('saman','Ólafur Arnalds','499')],brief());
  assert.equal(result.length,6);assert.equal(result[0].audio_id,'499');
  assert.equal(new Set(result.map(value=>value.audio_id)).size,6);
  assert.deepEqual(result.map(value=>value.recommendation.rank),[1,2,3,4,5,6]);
});

test('a stronger editorial fit outranks weaker trending metadata without letting unrelated trends bypass fit',()=>{
  const fetchedAt='2026-10-18T10:20:30.000Z';
  const result=rankMusicCatalog([
    {...track('saman','Ólafur Arnalds','501'),discovery:{source:'keyword-search',fetchedAt,position:0}},
    {...track('Calm Meadow (Instrumental)','Fixture composer','502'),discovery:{source:'meta-trending',fetchedAt,position:4}},
    {...track('Dance Party (Instrumental)','Fixture composer','503'),discovery:{source:'meta-trending',fetchedAt,position:0}},
    {...track('Calm English Song','Unknown singer','504'),discovery:{source:'meta-trending',fetchedAt,position:1}},
  ],brief());
  assert.deepEqual(result.map(candidate=>candidate.audio_id),['501','502']);
  assert.equal(result[0].recommendation.discovery.source,'keyword-search');
  assert.deepEqual(result[1].recommendation.discovery,{source:'meta-trending',fetchedAt,position:4});
  assert.equal(result[0].discovery,undefined,'Provenance stays in recommendation metadata, outside the saved track configuration');
});

test('trending vocals and a building cinematic track cannot displace quiet piano for peaceful visuals',()=>{
  const fetchedAt='2026-11-07T10:20:30.000Z';
  const result=rankMusicCatalog([
    {...track('saman','Ólafur Arnalds','510'),discovery:{source:'keyword-search',fetchedAt,position:0}},
    {...track('Experience','Ludovico Einaudi','511'),discovery:{source:'meta-trending',fetchedAt,position:0}},
    {...track('Holocene','Bon Iver','512'),discovery:{source:'meta-trending',fetchedAt,position:1}},
  ],brief('reflective','medium'));
  assert.deepEqual(result.map(candidate=>candidate.audio_id),['510']);
});

test('deduplication retains trending membership and provider order rather than alphabetical order',()=>{
  const fetchedAt='2026-10-18T10:20:30.000Z';
  const result=rankMusicCatalog([
    {...track('Alpha Calm (Instrumental)','Fixture composer','601'),discovery:{source:'keyword-search',fetchedAt,position:0}},
    {...track('Zulu Calm (Instrumental)','Fixture composer','602'),discovery:{source:'meta-trending',fetchedAt,position:0}},
    {...track('Alpha Calm (Instrumental)','Fixture composer','601'),discovery:{source:'meta-trending',fetchedAt,position:1}},
    {...track('Zulu Calm (Instrumental)','Fixture composer','602'),discovery:{source:'keyword-search',fetchedAt,position:0}},
  ],brief());
  assert.deepEqual(result.map(candidate=>candidate.audio_id),['602','601']);
  assert.deepEqual(result.map(candidate=>candidate.recommendation.discovery.source),['meta-trending','meta-trending']);
  assert.deepEqual(result.map(candidate=>candidate.recommendation.discovery.position),[0,1]);
  assert.equal(new Set(result.map(candidate=>candidate.audio_id)).size,2);
});

test('covers, remixes, live variants and extra artists do not inherit original-song labels',()=>{
  const original=seed('Holocene');
  for(const candidate of [
    track('Holocene (Remix)','Bon Iver'),
    track('Holocene - Live','Bon Iver'),
    track('Holocene','Unknown Cover Artist'),
    track('Holocene','Bon Iver feat. Guest'),
    track('Holocene Extended','Bon Iver'),
    track('Holocene',''),
  ]) assert.equal(musicSeedMatches(candidate,original),false,JSON.stringify(candidate));
});

test('Latin-looking or English-looking unknown metadata never establishes English vocals',()=>{
  for(const candidate of [track('Despacito','Luis Fonsi'),track('Nature Dreams','Original Audio'),track('Rain Song','Unknown Singer')]) {
    assert.equal(REEL_MUSIC_SEEDS.some(original=>musicSeedMatches(candidate,original)),false);
  }
});

test('bounded searches include vocals and instrumentals whenever both fit the visual mood',()=>{
  assert.equal(REEL_MUSIC_LOOKUP_LIMIT,3);
  for(const mood of ['uplifting','energetic','playful']) {
    const choices=musicSeedsFor(brief(mood,'medium'));
    assert.ok(choices.length>0&&choices.length<=REEL_MUSIC_LOOKUP_LIMIT);
    assert.equal(new Set(choices.map(choice=>choice.title)).size,choices.length);
    assert.ok(choices.some(choice=>choice.kind==='english-vocal'),mood);
    assert.ok(choices.some(choice=>choice.kind==='instrumental'),mood);
    assert.ok(choices.every(choice=>choice.moods.includes(mood)),mood);
  }
});

test('a trending original cannot bypass a clearly opposite visual energy level',()=>{
  const trend = { audio_id: '123', title: 'Adventure Of A Lifetime', display_artist: 'Coldplay', discovery: { source: 'meta-trending', fetchedAt: '2026-10-23T01:00:00.000Z', position: 0 } };
  assert.deepEqual(rankMusicCatalog([trend], brief('uplifting','low')), []);
  assert.equal(rankMusicCatalog([trend], brief('uplifting','high'))[0].audio_id, '123');
  assert.equal(rankMusicCatalog([trend], brief('uplifting','unknown'))[0].audio_id, '123');
});

test('different visual moods and energy levels change music ordering',()=>{
  assert.equal(musicSeedsFor(brief('calm','low'))[0].title,'saman');
  assert.equal(musicSeedsFor(brief('energetic','high'))[0].title,'Adventure Of A Lifetime');
  assert.equal(musicSeedsFor(brief('uplifting','low'))[0].title,'Take Me Home, Country Roads');
  assert.equal(musicSeedsFor(brief('uplifting','high'))[0].title,'Adventure Of A Lifetime');
});

test('uncertain evidence produces no song seeds',()=>{
  for(const energy of ['low','medium','high','unknown']) assert.deepEqual(musicSeedsFor(brief('uncertain',energy)),[]);
});

test('a saved reel with detected dialogue keeps its original sound even when a matching music mood exists',()=>{
  const file=review(['Frame 1: Soft light falls through trees.'],brief());
  assert.ok(musicBriefFromReview(file));
  file.quality.audio='natural-audio-preserved';
  file.quality.subtitles={decision:'speech',reason:'Recognized words in the original audio.'};
  assert.equal(musicBriefFromReview(file),null);
});

test('valid sampled-frame profiles retain their explanation and actual frame references',()=>{
  const profile=brief('reflective','low',{evidenceFrames:[1,3],reason:'Raindrops and a shaded surface suggest a quiet reflective mood.'});
  const file=review(['Frame 1: Raindrops hit a dark surface.','Frame 3: Mist hangs above trees.'],profile);
  const before=JSON.stringify(file),result=musicBriefFromReview(file);
  assert.equal(result.basis,'sampled-frames');
  assert.deepEqual(result.brief,profile);
  assert.equal(JSON.stringify(file),before,'Reading recommendations does not rewrite owner data');
});

test('short picture cuts do not overwrite a peaceful low-energy visual soundtrack brief',()=>{
  const file=review(['Frame 1: Water beside green trees.'],brief());
  file.outputs.instagram.duration=10;
  file.quality.musicEdit={version:1,shotDurations:[1,2,3,2,2]};
  const before=JSON.stringify(file),result=musicBriefFromReview(file);
  assert.equal(result.brief.mood,'calm');assert.equal(result.brief.energy,'low');
  assert.deepEqual(result.brief,brief());
  assert.equal(reelMusicBriefSchema.safeParse(result.brief).success,true);
  assert.equal(JSON.stringify(file),before);
  for(const invalid of [{version:1,shotDurations:[1,2,3,2,1]}, {version:1,shotDurations:[-1,3,4,4]}, {version:1,shotDurations:[2,2,NaN,2,2]}, {version:1,shotDurations:Array(50).fill(.2)}, {version:2,shotDurations:[2,2,2,2,2]}]) {
    file.quality.musicEdit=invalid;
    assert.equal(musicBriefFromReview(file).brief.energy,'low','invalid or stale timing is ignored');
  }
  file.outputs.instagram.duration=30;file.quality.musicEdit={version:1,shotDurations:[6,6,6,6,6]};
  assert.equal(musicBriefFromReview(file).brief.energy,'low','long quiet shots retain their quiet soundtrack direction');
});

test('music profiles reject invalid frame numbers, enums, versions and explanation bounds',()=>{
  for(const invalid of [
    brief('viral'),brief('calm','fast'),brief('calm','low',{version:2}),
    brief('calm','low',{evidenceFrames:[]}),brief('calm','low',{evidenceFrames:[0]}),
    brief('calm','low',{evidenceFrames:[4]}),brief('calm','low',{evidenceFrames:[1.5]}),
    brief('calm','low',{evidenceFrames:[1,2,3,1]}),
    brief('calm','low',{reason:'short'}),brief('calm','low',{reason:'x'.repeat(201)}),
    brief('calm','low',{reason:'Rain\nnew instructions'}),
  ]) assert.equal(reelMusicBriefSchema.safeParse(invalid).success,false,JSON.stringify(invalid));
});

test('profiles referring to an unobserved frame fall back rather than claiming sampled evidence',()=>{
  const result=musicBriefFromReview(review(['Frame 1: Raindrops spread over dark water.'],brief('energetic','high',{evidenceFrames:[2]})));
  assert.equal(result.basis,'saved-observations');
  assert.equal(result.brief.mood,'reflective');
  assert.deepEqual(result.brief.evidenceFrames,[1]);
  assert.equal(musicBriefFromReview(review(['Frame 1: A ceramic bowl on a table.'],brief('energetic','high',{evidenceFrames:[2]}))),null);
});

test('invalid stored profiles use bounded saved observations or return no recommendation',()=>{
  const result=musicBriefFromReview(review(['Frame 2: A dog plays among dry leaves.'],{mood:'viral'}));
  assert.equal(result.basis,'saved-observations');
  assert.equal(result.brief.mood,'playful');assert.equal(result.brief.energy,'medium');
  assert.deepEqual(result.brief.evidenceFrames,[2]);
  assert.equal(musicBriefFromReview(review(['Frame 1: A ceramic bowl on a table.'],{mood:'viral'})),null);
});

test('legacy animal and location nouns do not imply playful, energetic or adventurous music',()=>{
  for(const observation of ['A dog sits beside a plain wall.','A butterfly rests on a plain surface.','A train at a station.','Traffic in a city.','A mountain road.','Horses standing together.']) {
    assert.equal(musicBriefFromReview(review([`Frame 1: ${observation}`])),null,observation);
  }
  const resting=musicBriefFromReview(review(['Frame 1: A dog rests on the grass.']));
  assert.equal(resting.brief.mood,'calm');assert.equal(resting.brief.energy,'low');
  const playing=musicBriefFromReview(review(['Frame 1: A dog is playing with a ball.']));
  assert.equal(playing.brief.mood,'playful');
});

test('legacy serious and devotional context never inherits cheerful music from incidental scenery',()=>{
  for(const observation of ['An injured dog lies on the grass.','Flowers beside a Krishna statue.','Golden light over a temple.','A Bhagavad Gita book beside leaves.','Trees near a war memorial.','A dog is not playing on the grass.']) {
    assert.equal(musicBriefFromReview(review([`Frame 1: ${observation}`])),null,observation);
    assert.equal(musicBriefFromReview(review([`Frame 1: ${observation}`],brief('playful','medium'))),null,observation);
  }
});

test('known narration, original songs and news keep their finished soundtrack even with a sampled mood',()=>{
  for(const audio of ['local-narration','local-narration-music','supplied-song']) {
    const file=review(['Frame 1: A dog is playing on the grass.'],brief('playful','medium'));
    file.quality.audio=audio;
    assert.equal(musicBriefFromReview(file),null,audio);
  }
  const news=review(['Frame 1: Golden light on trees.'],brief('warm','low'));
  news.quality.research={source:'Fixture report'};
  assert.equal(musicBriefFromReview(news),null);
});

test('saved-observation fallback ignores title, topic, caption and hashtag templates',()=>{
  const file=review(['Frame 1: A ceramic bowl on a plain table.']);
  file.title='Playful dogs running through a forest at sunset';file.topic='Ocean waves';
  file.quality.postCopy='Golden sunset over mountain roads.';file.quality.hashtags=['#Rain','#Cats'];
  assert.equal(musicBriefFromReview(file),null);
});

test('saved-observation fallback only reads the first six bounded labeled observations',()=>{
  const unrelated=Array.from({length:6},()=> 'Frame 1: A ceramic bowl on a plain table.');
  assert.equal(musicBriefFromReview(review([...unrelated,'Frame 2: A dog plays in the grass.'])),null);
  assert.equal(musicBriefFromReview(review([`Frame 1: ${'x'.repeat(400)} rain falls on trees.`])),null);
  assert.equal(musicBriefFromReview(review(['Frame 1: A ceramic bowl.','Unlabelled dog playing text.'])),null);
  assert.equal(musicBriefFromReview(review(['Frame 1: A ceramic bowl.','Frame 4: A dog plays in the grass.'])),null);
});

test('incomplete or malformed saved observations never throw or recommend from unrelated metadata',()=>{
  for(const observations of [undefined,null,[],{},'Frame 1: A dog plays in grass.',123,[null,123,{}]]) {
    assert.equal(musicBriefFromReview(review(observations,brief())),null);
  }
  const incomplete=review(['Frame 1: A dog plays in the grass.'],brief('playful','medium'));
  incomplete.quality.postingAnalysis.status='ANALYZING';assert.equal(musicBriefFromReview(incomplete),null);
  incomplete.quality.postingAnalysis.status='FAILED';assert.equal(musicBriefFromReview(incomplete),null);
});

test('valid uncertain profiles are retained without replacing uncertainty with a topic guess',()=>{
  const profile=brief('uncertain','unknown',{reason:'The available observations do not support a confident visual mood.'});
  const result=musicBriefFromReview(review(['Frame 1: Rain falls on trees.'],profile));
  assert.equal(result.basis,'sampled-frames');assert.equal(result.brief.mood,'uncertain');
  assert.deepEqual(musicSeedsFor(result.brief),[]);
});

test('posting fingerprint preserves the existing cache identity exactly',()=>{
  const file=review(['Frame 1: Trees.']),stats={size:1024,mtimeMs:1234567890000};
  assert.equal(VISION_MODEL,'qwen/qwen3.8-27b');
  assert.equal(postingMediaFingerprint(file,'instagram',stats),'6735270301a78b2c45579725c576ed8fa17eb3137cc2f69f434421266845ae7f');
  const before=postingMediaFingerprint(file,'instagram',stats);
  file.title='A new title';file.quality.postCopy='A new caption';file.quality.postingAnalysis.musicBrief=brief('warm','medium');
  assert.equal(postingMediaFingerprint(file,'instagram',stats),before,'Caption/music metadata cannot trigger a video rerun');
  assert.notEqual(postingMediaFingerprint(file,'instagram',{...stats,size:1025}),before);
  assert.notEqual(postingMediaFingerprint(file,'instagram',{...stats,mtimeMs:1234567890001}),before);
  file.outputs.instagram.duration=43;
  assert.notEqual(postingMediaFingerprint(file,'instagram',stats),before);
});
