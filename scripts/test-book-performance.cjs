const assert=require('node:assert/strict');
const {test}=require('node:test');
require('ts-node').register({transpileOnly:true,compilerOptions:{module:'commonjs',moduleResolution:'node'}});
const {localBookScenes,directBookScenes}=require('../src/lib/bookPerformance');
const {automaticBookStory}=require('../src/lib/automaticBookStories');
const {pitcherPose}=require('../src/lib/pitcherAnimation');
const {actionSceneSlices}=require('../src/lib/bookActionFrames');
const story="A thirsty crow found a pitcher with water too low to reach. The crow picked up a pebble with its beak. It dropped the pebble into the pitcher. It brought more pebbles until the water rose. At last the crow drank the water.";
test('the source is kept in order with one explicit performance per spoken scene',()=>{
  const scenes=localBookScenes(story);
  assert.ok(scenes);
  assert.equal(scenes.map(s=>s.narration).join(' '),story);
  assert.deepEqual(scenes.flatMap(s=>s.performance.actions),['inspect','pick','drop','rise','drink']);
  assert.equal(automaticBookStory('crow-pitcher').scenes.at(-1).performance.actions.at(-1),'drink');
});
test('unsupported middle detour is omitted before sound, cuts, captions and copy are made',()=>{
  const text=story.replace("It dropped","It remembered a curious dream about a distant city. It dropped");
  const scenes=localBookScenes(text);
  assert.ok(scenes);
  assert.equal(scenes.length,5);
  assert.ok(!scenes.map(s=>s.narration).join(' ').includes('dream'));
  assert.deepEqual(scenes.map(s=>s.performance.source),[0,1,3,4,5]);
});
test('a temporary quota is not an unsupported scene and cannot remove the ending',()=>{
  const scenes=localBookScenes(story);
  assert.equal(directBookScenes(scenes).at(-1).narration,'At last the crow drank the water.');
  const missingEnd=scenes.slice(0,-1);
  assert.throws(()=>directBookScenes(missingEnd),/meaning|draft/);
  assert.equal(localBookScenes('The crow picked up a pebble. It dropped it into a pitcher.'),undefined);
});
test('negated action is excluded without inventing it as motion',()=>{
  const scenes=localBookScenes(story.replace('The crow picked','The crow never flew to the far mountain. The crow picked'));
  assert.ok(scenes);
  assert.ok(!scenes.some(s=>s.narration.includes('never flew')));
});
test('Hindi source keeps the actual spoken words and the same narrative sequence',()=>{
  const text='एक प्यासा कौवा एक घड़े के पास आया। कौवे ने चोंच में एक कंकड़ उठा लिया। उसने कंकड़ को घड़े में डाल दिया। धीरे धीरे पानी ऊपर बढ़ गया। अंत में कौवे ने पानी पी लिया।';
  const scenes=localBookScenes(text);
  assert.ok(scenes);
  assert.equal(scenes.map(s=>s.narration).join(' '),text);
  assert.equal(scenes.at(-1).performance.actions.at(-1),'drink');
});
test('the bird changes its bill and the released pebble falls without changing the camera',()=>{
  const a=pitcherPose('drop',.45,4,.13),b=pitcherPose('drop',.68,4,.13),c=pitcherPose('drop',.91,4,.13);
  assert.notEqual(a.art,b.art);
  assert.notEqual(b.pebbleY,a.pebbleY);
  assert.ok(c.level>a.level);
  const drink=pitcherPose('drink',.5,3,1),rest=pitcherPose('drink',0,3,1);
  assert.notEqual(drink.tipY,rest.tipY);
  const start=pitcherPose('rise',0,5,.28),end=pitcherPose('rise',.999,5,.28);
  assert.ok(end.level-start.level>.7);
});
test('action slices cover every retained scene without gaps and start with the correct recorded cue',()=>{
  const scene=automaticBookStory('crow-pitcher').scenes[2];
  const slices=actionSceneSlices(scene,{start:3,end:9,text:scene.narration});
  assert.equal(slices[0].start,3);assert.equal(slices.at(-1).end,9);
  for(let i=1;i<slices.length;i++)assert.equal(slices[i].start,slices[i-1].end);
});
