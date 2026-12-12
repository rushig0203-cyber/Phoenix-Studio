const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const krishna = require('../src/lib/krishnaStory.ts');
const text = node => Array.isArray(node) ? node.map(text).join(' ') : node && typeof node === 'object' ? text(node.props?.children) : node == null ? '' : String(node);
const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...nodes(node.props?.children)] : [];
function pure(relative,dependencies={}){
  const filename=path.join(root,relative),mod={exports:{}};
  const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{fileName:filename,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new vm.Script(code,{filename}).runInNewContext({module:mod,exports:mod.exports,require(key){assert.ok(Object.hasOwn(dependencies,key));return dependencies[key];}});
  return mod.exports;
}
const intent = pure('src/lib/creationIntent.ts', { './krishnaStory': krishna });
const draftId = '12345678-1234-4234-8234-123456789abc';
function harness(name, fetch, props = {}) {
  const slots = [], effects = [], pending = [], requests = [], started = [];
  let at, tree, closed = 0;
  const hooks = {
    useState(initial) { const i = at++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useRef(initial) { const i = at++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; },
    useEffect(work, deps) { const i = at++, old = effects[i]; if (!old || deps.some((v, n) => v !== old.deps[n])) pending.push(() => { old?.cleanup?.(); effects[i] = { deps, cleanup: work() }; }); },
  };
  const dependencies = { react: hooks, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    'lucide-react': {}, '@/components/ui/button': { Button: 'button' },
    './StudioActivity': { default: 'StudioActivity' },
    './NewsIdeas': { default: 'NewsIdeas' },
    '@/lib/krishnaStory': krishna,
    '@/lib/bookLimits': pure('src/lib/bookLimits.ts'),
    '@/lib/creationIntent': intent,
    '@/lib/publishingFormats': { publishingProfile: () => ({ defaultDuration: 75 }) } };
  const mod = { exports: {} }, filename = path.join(root, `src/components/${name}.tsx`);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  new vm.Script(code, { filename }).runInNewContext({ module: mod, exports: mod.exports, crypto: require('node:crypto').webcrypto,
    AbortController, AbortSignal, Error, TextDecoder, fetch: async (url, init) => { requests.push({ url, ...init }); return fetch(url, init); },
    require(key) { assert.ok(Object.hasOwn(dependencies, key), key); return dependencies[key]; },
  });
  const h = { requests, started, get closed() { return closed; }, get tree() { return tree; }, get text() { return text(tree); },
    render() { at = 0; tree = mod.exports.default({ onClose() { closed++; }, onStarted: (message, bookDraftId) => started.push({ message, bookDraftId }), onChoose() {}, ...props }); for (const fn of pending.splice(0)) fn(); },
    async flush() { for (let i = 0; i < 30; i++) { await Promise.resolve(); h.render(); } },
    submit() { nodes(tree).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} }); },
    unmount() { for (const effect of effects) effect?.cleanup?.(); },
  }; h.render(); return h;
}
function chooseSource(h, source) {
  nodes(h.tree).find(node => node.type === 'button' && text(node) === source).props.onClick();
  h.render();
}

function useOwnExcerpt(h, open = true) {
  nodes(h.tree).find(node => node.type === 'details' && text(node).startsWith('Use your own excerpt')).props.onToggle({ currentTarget: { open } });
  h.render();
}

test('empty Create gives an actionable inline message instead of silently failing native form validation', async () => {
  const h = harness('AICreation', () => assert.fail('Invalid input must not reach the server'));
  useOwnExcerpt(h);
  h.submit(); await h.flush();
  assert.match(h.text, /Paste or upload at least 25 words/);
  chooseSource(h, 'From an idea');
  h.submit(); await h.flush();
  assert.match(h.text, /Describe your video in at least 3 characters/);
  assert.equal(h.requests.length, 0);
  assert.equal(nodes(h.tree).find(n => n.type === 'form').props.noValidate, true);
});
test('book creation keeps pasted text intact and sends only a passage within the limit', async () => {
  const { BOOK_EXCERPT_MAX_CHARS } = pure('src/lib/bookLimits.ts');
  const h = harness('AICreation', async () => Response.json({ draftIds: ['12345678-1234-4234-8234-123456789abc'], count: 1 }));
  useOwnExcerpt(h);
  nodes(h.tree).find(node => node.type === 'input' && node.props.type !== 'file').props.onChange({ target: { value: 'The Old Gate' } }); h.render();
  const excerpt = () => nodes(h.tree).find(node => node.type === 'textarea');
  const submitButton = () => nodes(h.tree).find(node => node.type === 'button' && node.props.type === 'submit');
  const oversized = 'a'.repeat(BOOK_EXCERPT_MAX_CHARS) + '.';
  excerpt().props.onChange({ target: { value: oversized } }); h.render();
  assert.equal(excerpt().props.maxLength, undefined);
  assert.equal(excerpt().props.value, oversized);
  assert.equal(excerpt().props['aria-invalid'], true);
  assert.equal(submitButton().props.disabled, true);
  h.submit(); await h.flush();
  assert.equal(h.requests.length, 0);

  const passage = 'A raven opens the old wooden gate. '.repeat(170) + 'The gate finally closes.';
  assert.ok(passage.length > 5000);
  excerpt().props.onChange({ target: { value: passage } }); h.render();
  assert.equal(submitButton().props.disabled, false);
  h.submit(); await h.flush();
  const request = JSON.parse(h.requests[0].body);
  assert.equal(request.bookExcerpt, passage);
  assert.equal(request.topic, 'The Old Gate');
});

test('an oversized book text file preserves the previously entered passage', async () => {
  const { BOOK_EXCERPT_MAX_CHARS } = pure('src/lib/bookLimits.ts');
  const h = harness('AICreation', () => assert.fail('Picking a file must not start a video'));
  useOwnExcerpt(h);
  const excerpt = () => nodes(h.tree).find(node => node.type === 'textarea');
  const original = 'A raven opens the old wooden gate. The gate finally closes.';
  excerpt().props.onChange({ target: { value: original } }); h.render();
  const fileInput = () => nodes(h.tree).find(node => node.type === 'input' && node.props.type === 'file');
  const importFile = (name, source) => {
    const bytes = new TextEncoder().encode(source);
    fileInput().props.onChange({ currentTarget: { files: [{ name, size: bytes.length, arrayBuffer: async () => bytes.buffer }] } });
    return h.flush();
  };
  await importFile('too-long.txt', 'a'.repeat(BOOK_EXCERPT_MAX_CHARS + 1));
  assert.equal(excerpt().props.value, original);
  assert.match(h.text, /Use up to [\d,]+ characters per story/);
  const passage = 'A raven opens the old wooden gate. '.repeat(170) + 'The gate finally closes.';
  await importFile('the-old-gate.md', passage);
  assert.equal(excerpt().props.value, passage);
  assert.doesNotMatch(h.text, /Choose a complete passage of up to/);
});

test('Create a Video opens the book form and preserves both inputs across mode switches', () => {
  const h = harness('AICreation', () => assert.fail('Switching forms must not request suggestions or start a job'));
  const field = () => nodes(h.tree).find(node => node.type === 'textarea');
  const edit = value => { field().props.onChange({ target: { value } }); h.render(); };
  const removedSuggestions = /Explore suggestions|Other categories|More ideas|News reports|Choose a story idea|Starter examples/;
  const excerptSection = () => nodes(h.tree).find(node => node.type === 'details' && text(node).startsWith('Use your own excerpt'));
  assert.equal(excerptSection().props.open, false);
  useOwnExcerpt(h);
  assert.match(h.text, /Or paste an excerpt/);
  assert.doesNotMatch(h.text, removedSuggestions);
  edit('A book opens on an empty stage and closes on the last scene.');
  chooseSource(h, 'From an idea');
  assert.match(h.text, /Describe your video/);
  assert.doesNotMatch(h.text, removedSuggestions);
  edit('Wild horses cross a shallow river.');
  chooseSource(h, 'From a book');
  assert.equal(excerptSection().props.open, true);
  assert.equal(field().props.value, 'A book opens on an empty stage and closes on the last scene.');
  chooseSource(h, 'From an idea');
  assert.equal(field().props.value, 'Wild horses cross a shallow river.');
  assert.equal(h.requests.length, 0);
});

test('creation shows shared activity while pending and preserves a retryable service error', async () => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const h = harness('AICreation', () => pending, { initialTopic: 'Otters swimming in a river' });
  h.submit(); h.render();
  assert.ok(nodes(h.tree).some(node => node.type === 'StudioActivity' && node.props.label === 'Preparing video'));
  assert.equal(nodes(h.tree).find(node => node.type === 'button' && node.props.type === 'submit').props.disabled, true);
  resolve(Response.json({ error: 'Renderer unavailable' }, { status: 503 })); await h.flush();
  assert.match(h.text, /Renderer unavailable/);
  assert.equal(nodes(h.tree).filter(node => node.type === 'StudioActivity').length, 0);
  assert.equal(nodes(h.tree).find(node => node.type === 'textarea').props.value, 'Otters swimming in a river');
  assert.equal(nodes(h.tree).find(node => node.type === 'button' && node.props.type === 'submit').props.disabled, false);
});
test('one click selects a book automatically and keeps the same request ID after an uncertain response', async () => {
  let attempts = 0;
  const h = harness('AICreation', async () => ++attempts === 1
    ? Response.json({ error: 'Temporary failure' }, { status: 503 })
    : Response.json({ draftIds: [draftId], count: 1 }));
  const buttons = nodes(h.tree).filter(node => node.type === 'button' && node.props.type === 'submit');
  assert.equal(buttons.length, 1);
  assert.equal(text(buttons[0]), 'Create book video');
  assert.equal(buttons[0].props.disabled, false);
  h.submit(); h.submit(); await h.flush();
  assert.equal(h.requests.length, 1);
  assert.equal(h.started.length, 0);
  h.submit(); await h.flush();
  assert.equal(h.requests.length, 2);
  const { requestId } = JSON.parse(h.requests[0].body);
  assert.ok(requestId);
  for (const request of h.requests) {
    assert.equal(request.url, '/api/generations');
    assert.deepEqual(JSON.parse(request.body), { autoBook: true, requestId });
  }
  assert.equal(h.started.length, 1);
  assert.equal(h.started[0].bookDraftId, draftId);
  assert.equal(h.closed, 0);
});

test('a title-free book excerpt queues once and keeps Create open to follow the returned draft', async () => {
  const h = harness('AICreation', async () => Response.json({ draftIds: [draftId], count: 1 }));
  const passage = 'A raven finds the gate closed when it comes home. It lifts the old latch with its beak, walks inside, and lets the gate fall shut.';
  useOwnExcerpt(h);
  nodes(h.tree).find(node => node.type === 'textarea').props.onChange({ target: { value: passage } }); h.render();
  useOwnExcerpt(h, false);
  assert.equal(text(nodes(h.tree).find(node => node.type === 'button' && node.props.type === 'submit')), 'Create from excerpt');
  h.submit(); h.submit(); await h.flush();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].url, '/api/generations');
  assert.ok(h.requests[0].signal);
  const { requestId, ...payload } = JSON.parse(h.requests[0].body);
  assert.ok(requestId);
  assert.deepEqual(payload, { topic: 'Book excerpt', bookExcerpt: passage });
  assert.equal(h.started.length, 1);
  assert.equal(h.started[0].bookDraftId, draftId);
  assert.match(h.started[0].message, /queued/);
  assert.equal(h.closed, 0);
});

test('typing the Hindi Krishna title submits the same words and requests natural timing', async () => {
  const h = harness('AICreation', async () => Response.json({ draftIds: ['12345678-1234-4234-8234-123456789abc'], count: 1 }));
  chooseSource(h, 'From an idea');
  nodes(h.tree).find(n => n.type === 'textarea').props.onChange({ target: { value: krishna.HINDI_KRISHNA_STORY_TITLE } }); h.render();
  assert.match(h.text, new RegExp(krishna.HINDI_KRISHNA_STORY_TITLE));
  h.submit(); await h.flush();
  const request = JSON.parse(h.requests[0].body);
  assert.equal(request.topic, krishna.HINDI_KRISHNA_STORY_TITLE);
  assert.equal(request.creationType, 'children-story');
  assert.equal(request.autoDuration, true);
  assert.equal(h.started.length, 1);
});
test('creation failures keep the idea visible and never invent a queued job', async () => {
  for (const response of [Response.json({}), Response.json({ error: 'Renderer unavailable' }, { status: 503 })]) {
    const h = harness('AICreation', async () => response);
    chooseSource(h, 'From an idea');
    nodes(h.tree).find(n => n.type === 'textarea').props.onChange({ target: { value: 'Dogs playing in the garden' } }); h.render();
    h.submit(); await h.flush();
    assert.equal(h.started.length, 0); assert.match(h.text, /confirmation was unreadable|Renderer unavailable/);
    assert.ok(nodes(h.tree).some(n => n.type === 'textarea' && n.props.value === 'Dogs playing in the garden'));
  }
});

test('an exact uncertain creation retry keeps its key but a newly selected topic gets a new request',async()=>{
  const h=harness('AICreation',async()=>Response.json({error:'Fixture unavailable'},{status:503}));
  chooseSource(h, 'From an idea');
  const choose=topic=>{nodes(h.tree).find(n=>n.type==='textarea').props.onChange({target:{value:topic}});h.render();};
  choose('Otters swimming in a river');h.submit();await h.flush();
  h.submit();await h.flush();
  const first=JSON.parse(h.requests[0].body),retry=JSON.parse(h.requests[1].body);
  assert.equal(retry.topic,first.topic);assert.equal(retry.requestId,first.requestId);
  choose('Why stone bridges have arches');h.submit();await h.flush();
  const changed=JSON.parse(h.requests[2].body);
  assert.equal(changed.topic,'Why stone bridges have arches');assert.notEqual(changed.requestId,first.requestId);
  assert.equal(h.started.length,0);
});

test('a changed custom topic keeps writing visible and only sends writing edited for that topic', async () => {
  const h = harness('AICreation', async () => Response.json({ error: 'Fixture unavailable' }, { status: 503 }));
  chooseSource(h, 'From an idea');
  const field = label => nodes(nodes(h.tree).find(node => node.type === 'label' && text(node).startsWith(label))).find(node => node.type === 'textarea');
  const edit = (label, value) => { field(label).props.onChange({ target: { value } }); h.render(); };
  edit('Your idea', 'Otters swimming in a river');
  edit('Your narration', 'Earlier river narration.');
  edit('Visual search brief', 'river otter swimming');
  edit('Your idea', 'Why stone bridges have arches');
  assert.equal(field('Your narration').props.value, 'Earlier river narration.');
  assert.equal(field('Visual search brief').props.value, 'river otter swimming');
  assert.match(h.text, /Previous custom writing is saved/);
  h.submit(); await h.flush();
  let request = JSON.parse(h.requests.at(-1).body);
  assert.equal(request.topic, 'Why stone bridges have arches');
  assert.equal(request.script, undefined);
  assert.equal(request.visualTerms, undefined);
  edit('Your narration', 'A new explanation about the bridge.');
  edit('Visual search brief', 'stone bridge arch');
  h.submit(); await h.flush();
  request = JSON.parse(h.requests.at(-1).body);
  assert.equal(request.script, 'A new explanation about the bridge.');
  assert.deepEqual(request.visualTerms, ['stone bridge arch']);
});

test('Hindi generation can create fresh lyrics while a recording still needs active matching words',async()=>{
  const h=harness('AICreation',async url=>url==='/api/singing/status'?Response.json({available:true,reason:'Fixture'}):url==='/api/song-audio'?Response.json({id:'recording-fixture',filename:'fixture.wav',duration:12}):Response.json({error:'Fixture unavailable'},{status:503}));
  chooseSource(h, 'From an idea');
  const choose = topic => {
    const ideaLabel = nodes(h.tree).find(node => node.type === 'label' && text(node).startsWith('Your idea'));
    nodes(ideaLabel).find(node => node.type === 'textarea').props.onChange({ target: { value: topic } });
    h.render();
  };
  const songIdeas = ['A nursery song about rabbits', 'A nursery song about rain'];
  choose(songIdeas[0]); await h.flush();
  const label=prefix=>nodes(h.tree).find(node=>node.type==='label'&&text(node).startsWith(prefix));
  nodes(label('Song language')).find(node=>node.type==='select').props.onChange({target:{value:'Hindi'}});h.render();
  nodes(h.tree).find(node=>node.type==='input'&&node.props.type==='checkbox').props.onChange({target:{checked:true}});h.render();
  const lyrics=()=>nodes(label('Lyrics, one line')).find(node=>node.type==='textarea');
  assert.notEqual(lyrics().props.required,true);
  assert.equal(nodes(label('Musical direction')).find(node=>node.type==='textarea').props.value,'');
  lyrics().props.onChange({target:{value:'मेरे नए गीत के बोल'}});h.render();choose(songIdeas[1]);
  assert.equal(lyrics().props.value,'मेरे नए गीत के बोल');
  assert.equal(nodes(h.tree).find(node=>node.type==='button'&&node.props.type==='submit').props.disabled,false);
  h.submit();await h.flush();let request=JSON.parse(h.requests.filter(request=>request.url==='/api/generations').at(-1).body);
  assert.equal(request.script,'');assert.equal(request.language,'Hindi');
  lyrics().props.onChange({target:{value:'बारिश वाले गीत के नए बोल'}});h.render();
  assert.equal(nodes(h.tree).find(node=>node.type==='button'&&node.props.type==='submit').props.disabled,false);
  h.submit();await h.flush();request=JSON.parse(h.requests.filter(request=>request.url==='/api/generations').at(-1).body);
  assert.equal(request.topic,songIdeas[1]);assert.equal(request.script,'बारिश वाले गीत के नए बोल');assert.equal(request.language,'Hindi');
  nodes(label('Song source')).find(node=>node.type==='select').props.onChange({target:{value:'recording'}});h.render();
  nodes(label('Sung audio')).find(node=>node.type==='input').props.onChange({target:{files:[{name:'fixture.wav',type:'audio/wav'}]}});await h.flush();
  assert.equal(lyrics().props.required,true);
  assert.equal(nodes(h.tree).find(node=>node.type==='button'&&node.props.type==='submit').props.disabled,false);
  choose(songIdeas[0]);
  assert.equal(nodes(h.tree).find(node=>node.type==='button'&&node.props.type==='submit').props.disabled,true,'An existing recording cannot use lyrics left inactive by a different topic');
});
test('manual Krishna titles preserve an intentionally chosen series',async()=>{
  const h=harness('AICreation',async()=>Response.json({draftIds:['12345678-1234-4234-8234-123456789abc'],count:10}),{initialKind:"Children's short story",initialTopic:'Krishna and a lost flute'});
  const quantity=()=>nodes(nodes(h.tree).find(node=>node.type==='label'&&text(node).startsWith('Output quantity'))).find(node=>node.type==='select');
  quantity().props.onChange({target:{value:'10'}});h.render();
  nodes(h.tree).find(node=>node.type==='textarea').props.onChange({target:{value:'Krishna'}});h.render();
  assert.equal(quantity().props.value,10);
  nodes(h.tree).find(node=>node.type==='textarea').props.onChange({target:{value:krishna.KRISHNA_STORY_TITLE}});h.render();
  assert.equal(quantity().props.value,10);
  h.submit();await h.flush();const request=JSON.parse(h.requests.at(-1).body);
  assert.equal(request.topic,krishna.KRISHNA_STORY_TITLE);assert.equal(request.batchCount,10);
});
test('News queues one selected report and Book remains the default', async () => {
  const item = { id: 'a'.repeat(32), title: 'Airport pauses flights after an outage', summary: 'Fixture', url: 'https://www.bbc.co.uk/news/articles/example', publishedAt: '2026-11-08' };
  const h = harness('AICreation', async () => Response.json({ draftIds: [draftId], count: 1 }));
  assert.match(h.text, /Create book video/);
  chooseSource(h, 'News');
  h.submit();
  await h.flush();
  assert.equal(h.requests.length, 0);
  const panel = nodes(h.tree).find(node => node.type === 'NewsIdeas');
  panel.props.onChoose(item);
  h.render();
  assert.match(h.text, /Selected report ·\s+Airport pauses flights after an outage/);
  assert.doesNotMatch(h.text, /Visual search brief|Use your own excerpt/);
  h.submit();
  await h.flush();
  assert.equal(h.requests.length, 1);
  const { requestId, ...body } = JSON.parse(h.requests[0].body);
  assert.match(requestId, /^[a-f0-9-]+$/);
  assert.deepEqual(body, { newsId: item.id, topic: item.title, creationType: 'general', autoDuration: true });
  assert.match(h.started[0].message, /News video queued/);
});

test('news failures are visible and retryable, without losing earlier valid reports', async () => {
  let calls = 0;
  const item = { id: 'a', title: 'Verified fixture report', summary: 'Fixture', url: 'https://www.bbc.co.uk/news/articles/example', publishedAt: '2026-10-30' };
  const h = harness('NewsIdeas', async () => ++calls === 1 ? Response.json({ items: [item] }) : Response.json({ items: [] }));
  const click = () => nodes(h.tree).find(n => n.type === 'button').props.onClick();
  click(); click(); await h.flush(); assert.equal(calls, 1); assert.match(h.text, /Verified fixture report/);
  click(); await h.flush(); assert.equal(calls, 2); assert.match(h.text, /No recent usable reports/); assert.match(h.text, /Verified fixture report/);
  assert.equal(nodes(h.tree).find(n => n.type === 'button').props.disabled, false); h.unmount();
});

test('Refresh reports requests fresh source data and changes the visible batch without changing a selection',async()=>{
  const items=Array.from({length:16},(_,at)=>({id:String(at),title:`Report ${at}`,summary:'Fixture',url:'https://www.bbc.co.uk/news/articles/example',publishedAt:'2026-11-08'}));
  const h=harness('NewsIdeas',async()=>Response.json({items}));
  const click=()=>nodes(h.tree).find(n=>n.type==='button').props.onClick();
  click();await h.flush();
  assert.equal(nodes(h.tree).filter(n=>n.type==='article').length,8);assert.ok(h.text.includes('Report 0'));
  click();await h.flush();
  assert.equal(h.requests[1].url,'/api/news-ideas?refresh=1');
  assert.equal(nodes(h.tree).filter(n=>n.type==='article').length,8);assert.ok(h.text.includes('Report 8'));
  assert.ok(!nodes(h.tree).filter(n=>n.type==='h5').some(n=>text(n)==='Report 0'));
  h.unmount();
});
