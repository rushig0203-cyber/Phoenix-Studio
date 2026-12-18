const assert=require('node:assert/strict');
const {test}=require('node:test');
require('ts-node').register({transpileOnly:true,compilerOptions:{module:'commonjs',moduleResolution:'node'}});
const {newsAction,retainedNewsActions}=require('../src/lib/newsAction');
const {newsArticleText}=require('../src/lib/newsResearch');
const research=text=>({id:'fixture',title:'Report',summary:'',text,source:'BBC News',url:'https://www.bbc.com/news/articles/example',fetchedAt:new Date().toISOString(),publishedAt:'',limitation:''});
const beat=narration=>({narration,query:'editorial documents illustration',illustration:{kind:'editorial-2d-v1',subject:'documents',label:'Illustration'}});
test('an explanatory time span must be present in the source, including word and digit forms',()=>{
 const r=research('The children found gold jewellery in a jar. No owner claimed it during six months. The family could keep the jewellery.');
 assert.equal(newsAction(r,beat('After 6 months no owner claimed the rings.'),1).kind,'calendar');
 assert.equal(newsAction(r,beat('After 7 months no owner claimed the rings.'),1),undefined);
});
test('each recipe needs the report subject, never incidental motion or an unrelated action',()=>{
 const r=research('A student sent 500 job applications and found no job. She eventually found work at home.');
 assert.equal(newsAction(r,beat('Five hundred applications brought no job, BBC News reports.'),0).kind,'applications');
 assert.equal(newsAction(r,beat('Curtains moved in the wind.'),1),undefined);
 assert.equal(newsAction(r,beat('A server outage disrupted access.'),2),undefined);
});
test('unsupported optional middle context is cut together, with the ending and qualifications protected',()=>{
 const r=research('A student sent 500 job applications and found no job. She found work at home.');
 const first=beat('A student sent 500 job applications, BBC News reports.');
 const middle=beat('The campus has a large garden.');
 const last=beat('She finally found work back home.');
 assert.deepEqual(retainedNewsActions(r,[first,middle,last]),[first,last]);
 assert.throws(()=>retainedNewsActions(r,[first,beat('However, officials denied responsibility.'),last]),/qualifications/);
 assert.throws(()=>retainedNewsActions(r,[first,middle]),/outcome/);
 assert.throws(()=>retainedNewsActions(r,[middle,last]),/opening/);
});
test('long report extraction preserves complete closing outcome and brief corrections',()=>{
 const lead='The student sent 500 job applications and found no work.';
 const ending='In the end she returned home and secured a job.';
 const correction='Correction: The school denied that employment was guaranteed.';
 const body=[lead,...Array.from({length:150},(_,i)=>'The report described context number '+i+' and the application process in detail to explain the circumstances.'),correction,ending];
 const actual=newsArticleText('<article>'+body.map(p=>'<p>'+p+'</p>').join('')+'</article>');
 assert.ok(actual.length<=9000);
 assert.ok(actual.startsWith(lead));
 assert.ok(actual.endsWith(ending));
 assert.ok(actual.includes(correction));
 assert.match(actual,/\[…\]/);
});
