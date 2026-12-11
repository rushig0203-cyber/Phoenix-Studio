const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
require('./mock-css-modules.cjs');
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node', jsx: 'react-jsx' } });
require('tsconfig-paths').register({ baseUrl: path.resolve(__dirname, '..'), paths: { '@/*': ['src/*'] } });
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { creationWorkspace, insightReviewId, studioSection, STUDIO_SECTIONS } = require('../src/lib/studioNavigation');
test('section links restore the right screen and retain old bookmarks', () => {
  assert.deepEqual(STUDIO_SECTIONS, ['create', 'library', 'insights', 'settings']);
  for (const value of STUDIO_SECTIONS) assert.equal(studioSection('#' + value), value);
  assert.equal(studioSection('#jobs'), 'create');
  assert.equal(studioSection('#ideas'), 'create');
  assert.equal(studioSection('#storyboards'), 'create');
  assert.equal(studioSection('#channels'), 'settings');
  assert.equal(studioSection('#writing-settings'), 'settings');
  assert.equal(studioSection('#unknown'), 'create');
  for (const mode of ['clips', 'video']) {
    assert.equal(studioSection('#create?mode=' + mode), 'create');
    assert.equal(creationWorkspace('#create?mode=' + mode), mode);
  }
  for (const hash of ['#create', '#create?mode=unknown', '#library?mode=clips', '#jobs']) assert.equal(creationWorkspace(hash), 'reels');
  const review = 'f0cf5ddf-b713-4c12-a841-284cb07eadf0';
  assert.equal(studioSection('#insights?review=' + review), 'insights');
  assert.equal(insightReviewId('#insights?review=' + review), review);
  for (const hash of ['#library?review=' + review, '#insights?review=../secret', '#insights?review=not-an-id']) assert.equal(insightReviewId(hash), undefined);
});
test('home shows creation workflows followed by inline Jobs, with Library and channel settings kept separate', () => {
  const Dashboard = require('../src/app/dashboard/DashboardClient').default;
  const html = renderToStaticMarkup(React.createElement(Dashboard));
  assert.doesNotMatch(html, /What will you make today/);
  assert.match(html, /<div class="sr-only"><h1[^>]*>Create<\/h1>/);
  assert.match(html, /aria-label="Studio sections"/);
  assert.match(html, /aria-label="Creation workflows"/);
  assert.match(html, /href="#create\?mode=clips"/);
  assert.match(html, /href="#create\?mode=video"/);
  assert.doesNotMatch(html, /Studio health is not confirmed|No saved jobs yet|Queue is clear/);
  const nav = /<nav[^>]*aria-label="Studio sections"[\s\S]*?<\/nav>/.exec(html)[0];
  assert.doesNotMatch(nav, /href="#jobs"|>Jobs</);
  assert.match(nav, /href="#insights"/);
  assert.equal((html.match(/aria-label="Jobs and progress"/g) || []).length, 1);
  assert.match(html, /id="jobs"/);
  assert.match(html, /aria-current="page"/);
  assert.doesNotMatch(html, /href="#ideas"/);
  assert.match(html, /aria-label="Jobs and progress"/);
  assert.match(html, /<h2[^>]*>Jobs<\/h2>/);
  assert.ok(html.indexOf('aria-label="Creation workflows"') < html.indexOf('aria-label="Jobs and progress"'));
  assert.doesNotMatch(html, /aria-label="Review library"/);
  assert.doesNotMatch(html, /Creation preparation|Edit plan|Finish automatically|Rendering &amp; history|Your channels|Ideas for your next video/);
  assert.doesNotMatch(html, /Your local creative space|Free local mode|Studio \/|Choose one way to create|Phoenix handles preparation/);
  assert.match(html, /aria-hidden="true"[^>]*>P<\/span>Phoenix Studio/);
  assert.match(html, /<select[^>]*aria-label="Job status filter"/);
  for (const [value, label] of [['active', 'Active'], ['failed', 'Needs attention'], ['completed', 'Completed'], ['all', 'All jobs']]) {
    assert.match(html, new RegExp(`<option value="${value}"[^>]*>${label} · 0<\\/option>`));
  }
  assert.doesNotMatch(html, /<button[^>]*aria-pressed[^>]*>(?:Active|Needs attention|Completed|All jobs) ·/);
  const info = /<details[^>]*><summary[^>]*aria-label="About job progress and filters"[\s\S]*?<\/details>/.exec(html)?.[0];
  assert.ok(info, 'Jobs guidance stays accessible in a small info disclosure');
  assert.doesNotMatch(info, /^<details[^>]*\bopen(?:\s|=|>)/);
  assert.match(info, /Updates every three seconds[\s\S]*Active includes preparation and rendering/);
});

test('recommendation logic and its loading state remain available independently of Create a Video', () => {
  const { creationRecommendations } = require('../src/lib/creationRecommendations');
  const first = creationRecommendations(), next = creationRecommendations(first.memory);
  assert.equal(first.ideas.length, 6);
  assert.equal(new Set(first.ideas.map(idea => idea.category)).size, 6);
  assert.ok(next.ideas.every(idea => !first.ideas.some(prior => prior.topicKey === idea.topicKey)));
  const html = renderToStaticMarkup(React.createElement(require('../src/components/RecommendedIdeas').default, { onChoose: () => {} }));
  assert.match(html, /More ideas/);
  assert.match(html, /Finding ideas from your saved videos/);
  assert.match(html, /aria-busy="true"/);
  assert.doesNotMatch(html, /Use idea:/, 'Do not flash unrelated catalogue ideas before saved context arrives');
  assert.match(html, /Your saved videos and feedback guide these ideas/);
  assert.match(html, /Select an idea, then click Create video/);
});

test('Create a Video defaults to a book excerpt while old bookmarks still open their custom idea', () => {
  const Creation = require('../src/components/AICreation').default;
  const callbacks = { onClose() {}, onStarted() {} };
  const book = renderToStaticMarkup(React.createElement(Creation, callbacks));
  assert.match(book, /Book or story title/);
  assert.match(book, /Or paste an excerpt/);
  assert.match(book, /Create book video/);
  assert.doesNotMatch(book, /Describe your video|Narration &amp; visual brief/);
  const idea = renderToStaticMarkup(React.createElement(Creation, { ...callbacks, initialTopic: 'How otters swim' }));
  assert.match(idea, /How otters swim/);
  assert.match(idea, /Narration &amp; visual brief/);
  assert.match(idea, /Review the finished video before posting/);
  for (const html of [book, idea]) {
    assert.doesNotMatch(html, /Explore suggestions|Recommended ideas|More ideas|Other categories|News reports|Choose a story idea|Publishing format|Length per video/);
  }
  const source = require('node:fs').readFileSync(path.join(__dirname,'../src/components/AICreation.tsx'),'utf8');
  assert.match(source,/autoDuration: true/);
  assert.match(source,/open=\{ideaOpen\}/);
  assert.doesNotMatch(source,/open=\{!topic\.trim\(\)\}/,'Typing the first letter must not close the prompt');
});

test('publishing settings exposes working connections and automatic caption guidance, not unused browser-only controls', () => {
  const html = renderToStaticMarkup(React.createElement(require('../src/app/dashboard/settings/page').default));
  assert.match(html,/Publishing settings/); assert.match(html,/Writer connection/);
  assert.match(html,/Automatic captions and content quality/); assert.match(html,/Review the latest video/);
  assert.doesNotMatch(html,/Save all changes|Caption defaults|Writing style|Voice ducking|\$0 · Ollama/);
  assert.doesNotMatch(html,/Save writer/,'Writer setup fetches and renders only when opened');
  const fs=require('node:fs');
  const source=fs.readFileSync(path.join(__dirname,'../src/app/dashboard/settings/page.tsx'),'utf8');
  assert.doesNotMatch(source,/phoenix-studio-settings|localStorage/,'Unused old browser values are preserved, not misrepresented as render settings');
  const connections=fs.readFileSync(path.join(__dirname,'../src/components/ChannelConnections.tsx'),'utf8');
  assert.match(connections,/text-\[#1e2719\]/); assert.match(connections,/text-\[#26331f\]/);
  assert.doesNotMatch(connections,/bg-\[#18191d\] p-5 text-white|text-emerald-300/);
});

test('prompt-first routing is conservative and completion navigation ignores historical results', () => {
  const { creationIntent, completedTransitions } = require('../src/lib/creationIntent');
  assert.equal(creationIntent('A bedtime story for children'), "Children's short story");
  assert.equal(creationIntent('A nursery rhyme about kindness'), "Children's song");
  assert.equal(creationIntent('Customer service tips'), 'Business video');
  assert.equal(creationIntent('Explain international border negotiations'), 'General video');
  const job = { id: 'one', kind: 'source', status: 'COMPLETED' };
  assert.deepEqual(completedTransitions(new Map(), [job]), []);
  assert.deepEqual(completedTransitions(new Map([['source:one', 'RUNNING']]), [job]), [job]);
  assert.deepEqual(completedTransitions(new Map([['source:one', 'COMPLETED']]), [job]), []);
  assert.deepEqual(completedTransitions(new Map([['ai:one', 'RUNNING']]), [job]), []);
  assert.deepEqual(completedTransitions(new Map([['source:one', 'RUNNING']]), [{ ...job, status: 'FAILED' }]), []);
});
test('preparation cards offer retry/cancel only, with no editing or approval gate', () => {
  const Preparation = require('../src/components/CreationDrafts').default;
  const html = renderToStaticMarkup(React.createElement(Preparation, { onRefresh: async () => {}, drafts: [{ id: 'fixture', status: 'FAILED', stage: 'Could not find footage', error: 'No suitable asset', input: { topic: 'My video', duration: 60, aspect: '9:16' } }] }));
  assert.match(html, /Retry/);
  assert.match(html, /Delete/);
  assert.doesNotMatch(html, /Preparing videos|Preparation needs attention/);
  assert.match(html, /Why this job failed/);
  assert.doesNotMatch(html, /Edit plan|Finish automatically|Approve &amp; render|textarea/);
});

test('routine health stays in Settings while actionable warnings remain visible', () => {
  const Health = require('../src/components/StudioHealth').default;
  const health = { worker: { state: 'healthy' }, resources: { busy: false, waitingForMemory: false, freeMiB: 800, reason: 'Heavy-work slot available' }, build: '.next-test', services: { writerProvider: 'groq', writer: { state: 'configured', detail: 'Free plan confirmed' }, renderer: { state: 'ready', detail: 'Ready' } } };
  const render = detailed => renderToStaticMarkup(React.createElement(Health, { health, detailed }));
  assert.equal(render(false), '');
  health.resources.busy = true;
  assert.equal(render(false), '', 'ordinary processing is not a service warning');
  assert.match(render(true), /Local diagnostics/);
  assert.match(render(true), /Writing settings/);
  health.worker.state = 'offline';
  assert.match(render(false), /Lumina is offline/);
  assert.match(render(false), /href="#settings"/);
  assert.doesNotMatch(render(false), /Local diagnostics|Writing settings/);
  health.worker.state = 'healthy'; health.resources.waitingForMemory = true;
  assert.match(render(false), /waiting for available memory/);
  health.resources.waitingForMemory = false; health.services.writer.state = 'blocked';
  assert.match(render(false), /script writer needs attention/);
  health.services.writer.state = 'configured'; health.services.renderer.state = 'offline';
  assert.match(render(false), /renderer needs attention/);
});
