const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

// Inert JSX, isolated hooks, mocked fetch and manual intervals. Type-only
// channel/review/publishing imports disappear during transpilation: no provider,
// credential store, app server, media decoder, network or real timer is loaded.
const project = path.resolve(__dirname, '..');
function compiled(relative) {
  const filename = path.join(project, relative);
  return { filename, source: ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
      esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText };
}
const componentSource = compiled('src/components/ReviewPublishActions.tsx');
const activitySource = compiled('src/components/StudioActivity.tsx');
const platformIconSource = compiled('src/components/PlatformIcon.tsx');
const postingSource = compiled('src/lib/posting.ts');
const postingPolicySource = compiled('src/lib/postingCopyPolicy.ts');
const providersSource = compiled('src/lib/stockProviders.ts');
const storyIdeasSource = compiled('src/lib/instagramStoryIdeas.ts');
const locationSuggestionsSource = compiled('src/lib/instagramLocationSuggestions.ts');
const instagramAudioSource = compiled('src/lib/instagramAudio.ts');
const instagramTagsSource = compiled('src/lib/instagramTags.ts');
const text = node => node == null || typeof node === 'boolean' ? '' : Array.isArray(node) ? node.map(text).join('')
  : typeof node === 'object' ? text(node.props?.children) : String(node);
function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== 'object' || !tree.props) return [];
  return [tree, ...nodes(tree.props.children)];
}
const response = (value, status = 200) => ({ ok: status >= 200 && status < 300, async json() { return value; } });
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const sampleFile = (extra = {}) => ({
  id: 'review video/one', title: 'Saved review video', status: 'READY', audience: 'general',
  updatedAt: '2026-10-03T00:00:00Z', source: { kind: 'local', filename: 'fixture.mp4' },
  outputs: {
    youtube: { width: 1920, height: 1080, duration: 12 },
    instagram: { width: 1080, height: 1920, duration: 12 },
  },
  quality: { postCopy: 'Saved caption', hashtags: ['#fixture', '#video'], captions: [] },
  ...extra,
});
const channel = (platform, extra = {}) => ({
  platform, configured: true, connected: true, state: 'connected', oauthAvailable: false,
  name: platform === 'youtube' ? 'Owned YouTube channel' : '@owned_instagram',
  accountId: `fixture-${platform}`, connectionRevision: `revision-${platform}`,
  publishReady: true, ...extra,
});
const job = (extra = {}) => ({
  id: 'saved-upload', fileId: 'review video/one', platform: 'youtube', accountName: 'Saved YouTube destination',
  status: 'COMPLETE', percent: 100, detail: 'Upload is complete.', privacy: 'private', canContinue: false,
  ...extra,
});
const recommendationResult = (extra = {}) => ({
  preference: 'english-and-instrumental', basis: 'sampled-frames', mood: 'calm', energy: 'low',
  reason: 'Sampled frames show still water and trees, suggesting a calm visual mood.', ...extra,
});

function uiHarness(options = {}) {
  let active, nextInterval = 0, selectedPlatform;
  const requests = [], intervals = new Map(), cleared = [], deadlines = [], copied = [], downloads = [];
  const document = { hidden: false, createElement(tag) {
    assert.equal(tag, 'a', 'The handoff creates only a local download link');
    if (options.downloadUnavailable) throw new Error('Download unavailable');
    return { href: '', download: '', click() { downloads.push({ href: this.href, download: this.download }); } };
  } };
  let file = options.file || sampleFile();
  const endpoint = `/api/review-files/${encodeURIComponent(file.id)}/publish`;
  const channels = options.channels || [channel('youtube'), channel('instagram')];
  const savedJobs = options.jobs || [];
  const hooks = {
    useState(initial) {
      assert.ok(active, 'State hooks require an isolated renderer');
      const renderer = active, index = renderer.index++;
      if (!Object.hasOwn(renderer.slots, index)) renderer.slots[index] = typeof initial === 'function' ? initial() : initial;
      return [renderer.slots[index], next => {
        const value = typeof next === 'function' ? next(renderer.slots[index]) : next;
        if (!Object.is(value, renderer.slots[index])) { renderer.slots[index] = value; root.dirty = true; }
      }];
    },
    useCallback(callback, dependencies) {
      assert.ok(active, 'Callback hooks require an isolated renderer');
      const index = active.index++, prior = active.slots[index];
      if (!prior || dependencies.some((dep, i) => !Object.is(dep, prior.dependencies[i]))) active.slots[index] = { callback, dependencies };
      return active.slots[index].callback;
    },
    useRef(initial) {
      assert.ok(active, 'Ref hooks require an isolated renderer');
      const index = active.index++;
      if (!Object.hasOwn(active.slots, index)) active.slots[index] = { current: initial };
      return active.slots[index];
    },
    useEffect(callback, dependencies) {
      assert.ok(active, 'Effect hooks require an isolated renderer');
      const index = active.index++, previous = active.effects[index];
      const deps = dependencies ? Array.from(dependencies) : undefined;
      if (!previous || !deps || !previous.deps || deps.length !== previous.deps.length || deps.some((dep, i) => !Object.is(dep, previous.deps[i]))) {
        active.pending.push({ index, callback, deps });
      }
    },
  };
  const jsx = (type, props, key) => ({ type, props, key });
  const dependencies = {
    react: hooks,
    './PostingProgressContext': { usePostingProgress: () => options.sharedProgress || null },
    '@/lib/rumbleWindow': { openRumbleUpload: () => { options.onOpenRumble?.({ copied, downloads }); return !options.popupBlocked; },
      rumbleDashboardLink: { href: 'https://rumble.com/account/dashboard', target: 'phoenix-rumble-dashboard', rel: 'noopener noreferrer' },
      rumbleUploadLink: { href: 'https://rumble.com/upload', target: 'phoenix-rumble-upload', rel: 'noopener noreferrer' } },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: Symbol('MockFragment') },
  };
  const shared = {
    // The real posting helper validates catalogue URLs before stripping footers.
    // Node VM contexts do not include this browser global by default.
    document, AbortController, URL, TextEncoder,
    navigator: { clipboard: { async writeText(value) {
      if (options.clipboardUnavailable) throw new Error('Clipboard unavailable');
      copied.push(value);
    } } },
    AbortSignal: {
      timeout(duration) { deadlines.push(duration); return new AbortController().signal; },
      any(signals) {
        const controller = new AbortController();
        for (const signal of signals) {
          if (signal.aborted) { controller.abort(signal.reason); break; }
          signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
        }
        return controller.signal;
      },
    },
    setInterval(callback, duration) {
      const id = ++nextInterval;
      intervals.set(id, { callback, duration });
      return id;
    },
    clearInterval(id) { cleared.push(id); intervals.delete(id); },
    fetch(url, init = {}) {
      const request = { url, ...init, method: init.method || 'GET' };
      requests.push(request);
      const storyCheck = url.startsWith(`${endpoint}?check=story&connectionRevision=`);
      const locationCheck = url.startsWith(`${endpoint}?check=location&q=`);
      const audioCheck = url.startsWith(`${endpoint}?check=audio&q=`);
      const recommendationCheck = url.startsWith(`${endpoint}?check=audio-recommendations&connectionRevision=`);
      const defaultsCheck = url.startsWith(`${endpoint}?check=posting-defaults&connectionRevision=`);
      const revealCheck = url.startsWith(`/api/review-files/${encodeURIComponent(file.id)}/reveal?target=`);
      if (revealCheck) {
        assert.equal(request.method,'POST');assert.equal(request.body,undefined);
        return Promise.resolve(options.reveal ? options.reveal(request,requests) : response({revealed:true}));
      }
      assert.ok(url === '/api/channels' || url === endpoint || storyCheck || locationCheck || audioCheck || recommendationCheck || defaultsCheck, `Unexpected isolated UI endpoint: ${url}`);
      if (request.method === 'GET') {
        const result = options.read?.(request, requests);
        return Promise.resolve(result === undefined ? response(url === '/api/channels' ? { channels } : storyCheck ? { story: options.story || { ready: false, reason: 'Stories unavailable in this fixture.' } } : defaultsCheck ? { defaults: options.defaults === undefined ? { userTags: [] } : options.defaults } : locationCheck ? { locations: options.locations || [] } : recommendationCheck ? { audio: options.audio || [], recommendation: options.recommendation === undefined ? recommendationResult() : options.recommendation } : audioCheck ? { audio: options.audio || [] } : { jobs: savedJobs }) : result);
      }
      assert.equal(request.method, 'POST', 'UI never authorizes, deletes or mutates channel configuration');
      assert.equal(url, endpoint);
      assert.ok(options.post, 'Only tests of an explicitly confirmed submission may supply a mocked POST response');
      return Promise.resolve(options.post(request, requests));
    },
  };
  function load(compiledSource) {
    const loaded = { exports: {} };
    const context = vm.createContext({ ...shared, module: loaded, exports: loaded.exports, require(name) {
      if (!Object.hasOwn(dependencies, name)) throw new Error(`Unexpected isolated publishing UI import: ${name}`);
      return dependencies[name];
    } });
    new vm.Script(compiledSource.source, { filename: compiledSource.filename }).runInContext(context, { timeout: 1000 });
    return loaded.exports;
  }
  dependencies['./postingCopyPolicy'] = dependencies['@/lib/postingCopyPolicy'] = load(postingPolicySource);
  dependencies['./stockProviders'] = dependencies['@/lib/stockProviders'] = load(providersSource);
  dependencies['@/lib/posting'] = load(postingSource);
  dependencies['@/lib/instagramStoryIdeas'] = load(storyIdeasSource);
  dependencies['@/lib/instagramLocationSuggestions'] = load(locationSuggestionsSource);
  dependencies['@/lib/instagramAudio'] = load(instagramAudioSource);
  dependencies['@/lib/instagramTags'] = load(instagramTagsSource);
  dependencies['./StudioActivity'] = load(activitySource);
  dependencies['./PlatformIcon'] = load(platformIconSource);
  const Component = load(componentSource).default;
  const renderer = { index: 0, slots: [], effects: [], pending: [], dirty: true, mounted: true, tree: undefined };
  const root = renderer, children = new Map();
  function cleanup(instance) {
    instance.mounted = false;
    for (const effect of instance.effects) effect?.cleanup?.();
  }
  function resolve(tree, location, visited) {
    if (Array.isArray(tree)) return tree.map((node, index) => resolve(node, `${location}/${node?.key ?? index}`, visited));
    if (!tree || typeof tree !== 'object' || !tree.props) return tree;
    if (typeof tree.type === 'function') {
      visited.add(location);
      let instance = children.get(location);
      if (!instance) {
        instance = { index: 0, slots: [], effects: [], pending: [], mounted: true };
        children.set(location, instance);
      }
      instance.index = 0; instance.pending = []; active = instance;
      let rendered;
      try { rendered = tree.type(tree.props); }
      finally { active = undefined; }
      const resolved = resolve(rendered, `${location}/rendered`, visited);
      for (const effect of instance.pending) {
        instance.effects[effect.index]?.cleanup?.();
        instance.effects[effect.index] = { deps: effect.deps, cleanup: effect.callback() };
      }
      return resolved;
    }
    return { ...tree, props: { ...tree.props, children: resolve(tree.props.children, `${location}/children`, visited) } };
  }
  function render() {
    if (!renderer.mounted) return;
    for (let pass = 0; renderer.dirty; pass++) {
      assert.ok(pass < 20, 'Mock effects settle without an update loop');
      renderer.dirty = false; renderer.index = 0; renderer.pending = [];
      active = renderer;
      let rendered;
      try { rendered = Component({ file, finalReview: options.finalReview }); }
      finally { active = undefined; }
      const visited = new Set();
      renderer.tree = resolve(rendered, 'root', visited);
      for (const [location, instance] of children) {
        if (!visited.has(location)) { cleanup(instance); children.delete(location); }
      }
      for (const effect of renderer.pending) {
        renderer.effects[effect.index]?.cleanup?.();
        renderer.effects[effect.index] = { deps: effect.deps, cleanup: effect.callback() };
      }
    }
  }
  render();
  const selectedScope = () => selectedPlatform && nodes(renderer.tree).find(node => node.type === 'section' && node.props['aria-label'] === `${selectedPlatform} upload confirmation`) || renderer.tree;
  const h = {
    get file() { return file; }, endpoint, requests, intervals, cleared, deadlines, copied, downloads, document, render,
    updateFile(next) { file = next; renderer.dirty = true; render(); },
    get tree() { return renderer.tree; }, get text() { return text(renderer.tree); },
    get posts() { return requests.filter(request => request.method === 'POST' && request.url === endpoint); },
    get reveals() { return requests.filter(request => request.url.includes('/reveal?target=')); },
    async flush() { for (let pass = 0; pass < 50; pass++) { render(); await Promise.resolve(); } render(); },
    unmount() {
      cleanup(renderer);
      for (const instance of children.values()) cleanup(instance);
    },
    panel(name) { return nodes(renderer.tree).find(node => node.type === 'section' && node.props['aria-label'] === `${name} upload confirmation`); },
    button(label, scope) { const named = node => node.type === 'button' && (node.props['aria-label'] || text(node)) === label; const matches = nodes(scope || selectedScope()).filter(named); return matches.find(node => node.props.type === 'submit') || matches[0] || (!scope && nodes(renderer.tree).find(named)); },
    progress(destination) { return nodes(renderer.tree).find(node => node.props['data-posting-platform'] === destination); },
    control(label, type, scope = selectedScope()) {
      const parent = nodes(scope).find(node => node.type === 'label' && text(node).startsWith(label));
      return parent && nodes(parent).find(node => node.type === type);
    },
    confirmation() { return h.control('I have reviewed this video', 'input'); },
    form(scope = selectedScope()) { return nodes(scope).find(node => node.type === 'form'); },
    click(label, scope) {
      const target = h.button(label, scope);
      assert.ok(target, `Expected button: ${label}`);
      assert.equal(Boolean(target.props.disabled), false, `User can click ${label}`);
      target.props.onClick();
    },
    choose(label) {
      if (!h.button(label)) { h.click('Post / export'); render(); }
      const chooser = nodes(renderer.tree).find(node => node.props['aria-label'] === 'Choose a platform');
      const target = nodes(chooser).find(node => node.type === 'button' && (node.props['aria-label'] || text(node)) === label);
      assert.ok(target, `Expected platform: ${label}`); assert.equal(Boolean(target.props.disabled), false);
      target.props.onClick();
      selectedPlatform = /YouTube/.test(label) ? 'YouTube' : /Facebook/.test(label) ? 'Facebook Page' : /Instagram|Story/.test(label) ? 'Instagram' : undefined;
    },
    change(control, value) {
      assert.ok(control, 'Expected a visible form control');
      assert.equal(Boolean(control.props.disabled), false, 'User can edit this control');
      control.props.onChange({ target: control.props.type === 'checkbox' ? { checked: value } : { value } });
    },
    submit(form = h.form()) {
      assert.ok(form, 'Expected a visible form');
      let prevented = false;
      form.props.onSubmit({ preventDefault() { prevented = true; } });
      assert.equal(prevented, true, 'Form submits through the explicit UI handler');
    },
    tick() {
      assert.equal(intervals.size, 1, 'Only one upload progress poll is active');
      intervals.values().next().value.callback();
    },
  };
  return h;
}

test('each YouTube channel keeps its own upload and a final Post uses only the selected channel', async t => {
  const primary = channel('youtube', { name: 'First channel' });
  const secondary = channel('youtube', { slot: 'secondary', name: 'Second channel', accountId: 'other-youtube', destinationKey: 'second-youtube-key', connectionRevision: 'revision-second' });
  const jobs = [job({ id: 'first-youtube', accountId: primary.accountId, accountName: primary.name })];
  const h = uiHarness({ channels: [primary, secondary], jobs, post(request) {
    const body = JSON.parse(request.body);
    assert.equal(body.connectionRevision, secondary.connectionRevision);
    assert.equal(body.platform, 'youtube');
    assert.equal(body.confirm, true);
    const accepted = job({ id: 'second-youtube', destinationKey: secondary.destinationKey, accountName: secondary.name, status: 'QUEUED', detail: 'Second channel is queued.' });
    jobs.push(accepted);
    return response({ job: accepted });
  } });
  t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  assert.match(h.text, /First channel · primary channel · Done/);
  assert.equal(h.form(), undefined, 'A finished upload blocks duplicates only on its own channel');
  h.change(h.control('Posting account', 'select'), secondary.accountId); await h.flush();
  assert.match(h.text, /Destination: Second channel/);
  assert.equal(h.posts.length, 0, 'Selecting a different channel does not publish');
  h.submit(); await h.flush();
  assert.match(h.text, /Second channel is queued/);
  assert.match(h.text, /First channel · primary channel · Done/);
  assert.equal(h.progress('youtube').props['aria-description'], 'Second channel · Queued');
  h.change(h.control('Posting account', 'select'), primary.accountId); await h.flush();
  assert.doesNotMatch(h.text, /Second channel is queued/);
  assert.match(h.text, /Second channel · second channel · Queued/);
  assert.equal(h.posts.length, 1);
});

test('switching Instagram accounts clears the previous account Story choice and reads options for the selected revision', async t => {
  const primary = channel('instagram');
  const secondary = channel('instagram', { slot: 'secondary', name: '@second_instagram', accountId: 'other-ig', connectionRevision: 'revision-other-ig' });
  const h = uiHarness({
    channels: [primary, secondary], story: { ready: true, reason: 'Business confirmed.' },
    post: () => response({ job: job({ platform: 'instagram', accountId: secondary.accountId, accountName: secondary.name }) }),
  });
  t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  h.change(h.control('Also publish one matching Story', 'input'), true); await h.flush();
  const oldForm = h.form();
  h.change(h.control('Posting account', 'select'), secondary.accountId); await h.flush();
  h.submit(oldForm); await h.flush();
  assert.equal(h.posts.length, 0, 'A retained submit handler cannot route an old approval to another account');
  assert.match(h.text, /Destination: @second_instagram/);
  assert.equal(h.control('Also publish one matching Story', 'input').props.checked, false);
  assert.ok(h.requests.some(request => request.url.includes('?check=story&connectionRevision=revision-other-ig')));
  assert.ok(h.requests.some(request => request.url.includes('?check=posting-defaults&connectionRevision=revision-other-ig')));
  h.submit(); await h.flush();
  assert.equal(h.posts.length, 1);
  const body = JSON.parse(h.posts[0].body);
  assert.equal(body.connectionRevision, 'revision-other-ig');
  assert.equal(body.companionStory, false);
});

test('a removed second channel cannot silently fall back to the primary account', async t => {
  const primary = channel('youtube');
  const secondary = channel('youtube', { slot: 'secondary', name: 'Removed channel', accountId: 'removed-youtube', connectionRevision: 'revision-removed' });
  const channels = [primary, secondary];
  const h = uiHarness({ channels }); t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  h.change(h.control('Posting account', 'select'), secondary.accountId); await h.flush();
  channels.pop();
  h.click('Check status'); await h.flush();
  assert.equal(h.control('Posting account', 'select').props.value, '');
  assert.equal(h.button('Post to YouTube').props.disabled, true);
  h.submit(); await h.flush();
  assert.equal(h.posts.length, 0);
});

test('a primary channel that needs attention remains the default until the second is chosen', async t => {
  const primary = channel('youtube', { connected: false, publishReady: false, state: 'needs_attention', publishReason: 'Reconnect First channel.' });
  const secondary = channel('youtube', { slot: 'secondary', name: 'Ready second channel', accountId: 'ready-youtube', connectionRevision: 'revision-ready' });
  const h = uiHarness({ channels: [primary, secondary], finalReview: true }); t.after(() => h.unmount());
  await h.flush();
  assert.equal(h.control('Posting account', 'select').props.value, primary.accountId);
  assert.equal(h.button('Post to YouTube').props.disabled, true);
  h.submit(); await h.flush();
  assert.equal(h.posts.length, 0);
  h.change(h.control('Posting account', 'select'), secondary.accountId); await h.flush();
  assert.match(h.text, /Destination: Ready second channel/);
  assert.equal(h.button('Post to YouTube').props.disabled, false);
});

test('same-name YouTube channels have distinct labels and values', async t => {
  const primary = channel('youtube', { name: 'Bite Map' });
  const secondary = channel('youtube', { name: 'Bite Map', slot: 'secondary', accountId: 'another-youtube', connectionRevision: 'another-revision' });
  const h = uiHarness({ channels: [primary, secondary], finalReview: true }); t.after(() => h.unmount());
  await h.flush();
  const select = h.control('Posting account', 'select');
  const options = nodes(select).filter(node => node.type === 'option');
  assert.deepEqual(options.map(option => [option.props.value, text(option)]), [
    [primary.accountId, 'Bite Map · primary channel'],
    [secondary.accountId, 'Bite Map · second channel'],
  ]);
  h.change(select, secondary.accountId); await h.flush();
  assert.match(h.text, /Destination: Bite Map · second channel/);
  assert.equal(h.posts.length, 0);
});

test('Instagram, Facebook and YouTube remain independent rows with retained drafts and saved upload progress', async t => {
  const instagramJob = job({ id: 'saved-instagram', platform: 'instagram', status: 'FAILED', percent: 0, canRevise: true,
    caption: 'Saved Instagram caption #One', detail: 'Instagram request stopped before transfer.' });
  const youtubeJob = job({ id: 'saved-youtube', platform: 'youtube', status: 'UPLOADING', percent: 35, bytesUploaded: 37, totalBytes: 100, detail: 'Uploading saved YouTube video.' });
  const h = uiHarness({ channels: [channel('instagram'), channel('facebook'), channel('youtube')], jobs: [instagramJob, youtubeJob],
    post: () => response({ job: job({ id: 'saved-facebook', platform: 'facebook', status: 'QUEUED', percent: 0 }) }),
  }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  h.change(h.control('Corrected caption and hashtags', 'textarea'), 'Owner Instagram caption #Keep'); h.render();
  h.choose('Post to Facebook Page'); await h.flush();
  h.change(h.control('Caption and hashtags', 'textarea'), 'Owner Facebook caption #Two'); h.render();
  h.choose('Upload to YouTube'); await h.flush();
  const area = nodes(h.tree).find(node => node.props['data-posting-destinations']);
  assert.equal(nodes(area).filter(node => node.props['data-posting-destination']).length, 3);
  assert.ok(h.panel('Instagram')); assert.ok(h.panel('Facebook Page')); assert.ok(h.panel('YouTube'));
  assert.equal(h.control('Corrected caption and hashtags', 'textarea', h.panel('Instagram')).props.value, 'Owner Instagram caption #Keep');
  assert.equal(h.control('Caption and hashtags', 'textarea', h.panel('Facebook Page')).props.value, 'Owner Facebook caption #Two');
  assert.match(text(h.panel('Instagram')), /Instagram request stopped before transfer/);
  assert.equal(h.progress('youtube').props['aria-description'], 'Uploading · 37%');
  assert.equal(h.progress('instagram').props['aria-description'], 'Failed');
  assert.equal((h.text.match(/37%/g) || []).length, 1, 'Measured progress is shown once in the status strip');
  assert.ok(nodes(h.progress('youtube')).some(node => node.props.style?.background?.includes('37%')), 'The icon ring reflects measured transfer');
  assert.equal(Boolean(h.panel('YouTube').props.hidden), false);
  assert.equal(h.panel('Instagram').props.hidden, true);
  assert.equal(h.panel('Facebook Page').props.hidden, true);
  assert.equal(h.intervals.size, 1); assert.equal(h.posts.length, 0);
  const reads = h.requests.length; h.choose('Post to Instagram'); await h.flush(); assert.equal(h.requests.length, reads);
  h.submit(h.form(h.panel('Facebook Page'))); await h.flush();
  assert.equal(h.posts.length, 1); assert.equal(JSON.parse(h.posts[0].body).platform, 'facebook');
  assert.equal(JSON.parse(h.posts[0].body).caption, 'Owner Facebook caption #Two'); assert.equal(JSON.parse(h.posts[0].body).confirm, true);
  assert.equal(h.control('Corrected caption and hashtags', 'textarea', h.panel('Instagram')).props.value, 'Owner Instagram caption #Keep');
  assert.equal(h.progress('youtube').props['aria-description'], 'Uploading · 37%');
  assert.equal(h.progress('facebook').props['aria-description'], 'Queued');
  assert.equal(h.intervals.size, 1);
});

test('a stale status poll cannot remove a newly approved request for another platform', async t => {
  const stale = deferred();
  const youtubeJob = job({ id: 'older-youtube', status: 'UPLOADING', bytesUploaded: 37, totalBytes: 100 });
  let reads = 0;
  const h = uiHarness({
    channels: [channel('youtube'), channel('facebook')],
    jobs: [youtubeJob],
    read(request) { if (request.url.endsWith('/publish') && ++reads === 3) return stale.promise; },
    post: () => response({ job: job({ id: 'accepted-facebook', platform: 'facebook', status: 'QUEUED', percent: 0 }) }),
  });
  t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  h.choose('Post to Facebook Page'); await h.flush();
  h.tick(); await h.flush();
  h.submit(); await h.flush();
  assert.equal(h.progress('facebook').props['aria-description'], 'Queued');
  stale.resolve(response({ jobs: [youtubeJob] })); await h.flush();
  assert.equal(h.progress('facebook').props['aria-description'], 'Queued');
  assert.equal(Boolean(h.form()), false);
  assert.equal(h.posts.length, 1);
});

test('posting preflight and submission use shared indeterminate activity while saved jobs show measured progress', async t => {
  const accountRead = deferred(), accepted = deferred();
  const h = uiHarness({ read(request) { if (request.url === '/api/channels') return accountRead.promise; }, post: () => accepted.promise });
  t.after(() => h.unmount()); h.choose('Upload to YouTube'); await h.flush();
  const progress = () => nodes(h.panel('YouTube')).find(node => node.type === 'progress');
  assert.match(text(h.panel('YouTube')), /Checking account and saved video/);
  assert.equal(progress().props.value, undefined); assert.equal(progress().props['aria-valuetext'], 'Progress not measured');
  assert.ok(nodes(h.panel('YouTube')).some(node => node.props.role === 'status' && node.props['aria-busy'] === 'true'));
  assert.equal(h.posts.length, 0);
  const youtubeReads = h.requests.slice(); h.choose('Post to Instagram'); await h.flush();
  assert.ok(h.panel('Instagram')); assert.ok(youtubeReads.every(request => !request.signal.aborted), 'Another destination cannot cancel YouTube preflight');
  assert.equal(progress().props.value, undefined);
  accountRead.resolve(response({ channels: [channel('youtube'), channel('instagram')] })); await h.flush();
  assert.equal(progress(), undefined); h.submit(h.form(h.panel('YouTube'))); await h.flush();
  assert.equal(h.posts.length, 1); assert.equal(h.button('Saving upload request…').props.disabled, true);
  assert.equal(progress().props.value, undefined);
  h.choose('Post to Instagram'); await h.flush();
  assert.match(text(h.panel('YouTube')), /Saving upload request/); assert.equal(h.button('Post to Instagram', h.panel('Instagram')).props.disabled, false);
  accepted.resolve(response({ job: job({ status: 'UPLOADING', percent: 23, bytesUploaded: 24, totalBytes: 100, detail: 'Uploading the saved video.' }) })); await h.flush();
  assert.equal(progress(), undefined);
  assert.equal(h.progress('youtube').props['aria-description'], 'Uploading · 24%'); assert.equal(h.posts.length, 1);
});

test('default posting rows keep final choices visible while secondary publishing explanations stay collapsed', async t => {
  const h = uiHarness({ channels: [channel('facebook', { name: 'Verified Page' })] }); t.after(() => h.unmount());
  h.choose('Post to Facebook Page'); await h.flush();
  const visible = node => node == null || typeof node === 'boolean' ? '' : Array.isArray(node) ? node.map(visible).join('')
    : typeof node !== 'object' ? String(node) : node.props.hidden ? '' : node.type === 'details' && !node.props.open
      ? text(nodes(node).find(child => child.type === 'summary')) : visible(node.props.children);
  const shown = visible(h.panel('Facebook Page'));
  assert.match(shown, /Destination: Verified Page/); assert.match(shown, /Saved caption/); assert.match(shown, /Public Reel.*saved video soundtrack/);
  assert.match(shown, /Post approves this video, posting text and required rights/); assert.match(shown, /Post to Facebook Page/);
  assert.doesNotMatch(shown, /3–90 seconds|No video is re-rendered|will not trim|Closing this panel/);
  assert.match(text(nodes(h.panel('Facebook Page')).find(node => node.props['data-posting-details'])), /3–90 seconds.*24–60 fps/);
  assert.equal(h.posts.length, 0);
});

test('final video review opens the saved destination directly and one Post approves a durable YouTube request', async t => {
  const pending = deferred();
  const h = uiHarness({ finalReview: true, file: sampleFile({ delivery: { platform: 'youtube' } }), post: () => pending.promise });
  t.after(() => h.unmount());
  await h.flush();
  assert.equal(h.button('Post / export'), undefined);
  assert.equal(h.button('Close'), undefined);
  const destinations = nodes(h.tree).find(node => node.props['aria-label'] === 'Choose a platform');
  assert.deepEqual(nodes(destinations).filter(node => node.type === 'button').map(text), ['YouTube', 'Instagram', 'Facebook Page', 'Story only', 'Rumble · assisted']);
  assert.equal(h.confirmation(), undefined);
  assert.equal(h.posts.length, 0, 'Opening final review only reads verified setup and saved jobs');
  assert.ok(h.requests.every(request => request.method === 'GET'));
  assert.match(h.text, /Destination: Owned YouTube channel/);
  const details = nodes(h.tree).find(node => node.props['data-posting-details']);
  assert.equal(details.type, 'details'); assert.equal(Boolean(details.props.open), false);
  assert.ok(h.control('YouTube title', 'input', details));
  assert.ok(h.control('Description and hashtags', 'textarea', details));
  assert.ok(h.control('Privacy', 'select', details));
  const summary = nodes(h.tree).find(node => node.props['data-posting-summary']);
  assert.match(text(summary), /Saved review video.*public.*general audience/);
  assert.match(text(summary), /Saved caption/);
  assert.equal(h.button('Post to YouTube').props.disabled, false);
  const form = h.form(); h.submit(form); h.submit(form); await h.flush();
  assert.equal(h.posts.length, 1);
  const submitted = JSON.parse(h.posts[0].body);
  assert.equal(submitted.action, 'create'); assert.equal(submitted.confirm, true);
  assert.equal(submitted.platform, 'youtube'); assert.equal(submitted.connectionRevision, 'revision-youtube');
  pending.resolve(response({ job: job({ status: 'QUEUED', percent: 0 }) })); await h.flush();
  assert.equal(h.form(), undefined); assert.equal(h.intervals.size, 1);
});

test('final review falls back from an unready saved YouTube destination to verified Instagram with saved choices', async t => {
  let submitted;
  const h = uiHarness({ finalReview: true, file: sampleFile({ delivery: { platform: 'youtube' } }),
    channels: [channel('youtube', { publishReady: false }), channel('instagram')],
    defaults: { location: { id: '12345', name: 'Remembered place' } },
    story: { ready: true, reason: 'Saved MP4 is eligible.' },
    post(request) { submitted = JSON.parse(request.body); return response({ job: job({ platform: 'instagram' }) }); },
  }); t.after(() => h.unmount()); await h.flush();
  assert.ok(h.panel('Instagram')); assert.equal(h.panel('YouTube'), undefined);
  assert.equal(h.posts.length, 0); assert.equal(h.confirmation(), undefined);
  assert.match(text(nodes(h.tree).find(node => node.props['data-posting-summary'])), /Remembered place.*Reel only/);
  h.submit(); await h.flush();
  assert.equal(submitted.platform, 'instagram'); assert.equal(submitted.confirm, true);
  assert.deepEqual(submitted.location, { id: '12345' }); assert.equal(submitted.automaticTags, true);
  assert.equal(submitted.companionStory, false); assert.equal(submitted.caption, 'Saved caption\n\n#fixture #video');
});

test('final review never replaces a destination the owner chooses while its default lookup is pending', async t => {
  const waiting = deferred();
  const h = uiHarness({ finalReview: true, file: sampleFile({ delivery: { platform: 'instagram' } }),
    read(request) { if (request.url === '/api/channels') return waiting.promise; },
  }); t.after(() => h.unmount());
  h.choose('YouTube'); await h.flush();
  waiting.resolve(response({ channels: [channel('instagram'), channel('youtube')] })); await h.flush();
  assert.ok(h.panel('YouTube')); assert.equal(h.panel('Instagram'), undefined);
  assert.equal(h.posts.length, 0); assert.ok(h.requests.every(request => request.method === 'GET'));
});

test('final review uses a later saved caption and hashtags until the owner edits its posting text', async t => {
  for (const ownerEdited of [false, true]) {
    let submitted;
    const h = uiHarness({ finalReview: true, file: sampleFile({ delivery: { platform: 'youtube' } }),
      post(request) { submitted = JSON.parse(request.body); return response({ job: job() }); },
    }); t.after(() => h.unmount()); await h.flush();
    if (ownerEdited) { h.change(h.control('Description and hashtags', 'textarea'), 'Owner-reviewed caption #KeepMine'); h.render(); }
    h.updateFile({ ...h.file, quality: { ...h.file.quality, postCopy: 'Later video-specific caption', hashtags: ['#Updated'],
      postingAnalysis: { status: 'COMPLETE', updatedAt: '2026-10-03T00:01:00Z' } } }); await h.flush();
    const expected = ownerEdited ? 'Owner-reviewed caption #KeepMine' : 'Later video-specific caption\n\n#Updated';
    assert.equal(h.control('Description and hashtags', 'textarea').props.value, expected);
    assert.match(text(nodes(h.tree).find(node => node.props['data-posting-summary'])), ownerEdited ? /Owner-reviewed caption #KeepMine/ : /Later video-specific caption/);
    assert.equal(h.posts.length, 0, 'Updating the saved text never approves publication');
    h.submit(); await h.flush(); assert.equal(submitted.caption, expected); assert.equal(submitted.confirm, true);
  }
});

test('final review reports a pending caption without substituting the title and still permits explicit owner text', async t => {
  let submitted;
  const h = uiHarness({ finalReview: true, file: sampleFile({ delivery: { platform: 'youtube' },
    quality: { postCopy: '', hashtags: ['#SavedTag'], captions: [], postingAnalysis: { status: 'QUEUED' } } }),
    post(request) { submitted = JSON.parse(request.body); return response({ job: job() }); },
  }); t.after(() => h.unmount()); await h.flush();
  assert.equal(h.control('Description and hashtags', 'textarea').props.value, '#SavedTag');
  assert.match(h.text, /No analyzed caption is saved yet/); assert.equal(h.posts.length, 0);
  h.change(h.control('Description and hashtags', 'textarea'), 'Owner caption #SavedTag'); h.render();
  h.submit(); await h.flush(); assert.equal(submitted.caption, 'Owner caption #SavedTag'); assert.equal(submitted.confirm, true);
});

test('final YouTube Post stays reachable for proven renewable access and explains renewal without doing it on mount', async t => {
  const h = uiHarness({ finalReview: true, file: sampleFile({ delivery: { platform: 'youtube' } }),
    channels: [channel('youtube', { connected: false, state: 'needs_attention',
      publishReason: 'YouTube access will be renewed when you click Post. The saved upload permission and destination will be checked again.' })],
    post: () => response({ job: job({ status: 'QUEUED', percent: 0 }) }),
  }); t.after(() => h.unmount()); await h.flush();
  assert.match(h.text, /renewed when you click Post/); assert.doesNotMatch(h.text, /Reconnect this channel|Upload permission verified/);
  assert.equal(h.button('Post to YouTube').props.disabled, false); assert.equal(h.posts.length, 0);
  assert.ok(h.requests.every(request => request.method === 'GET'));
  h.submit(); await h.flush(); assert.equal(h.posts.length, 1);
  assert.equal(JSON.parse(h.posts[0].body).confirm, true); assert.equal(JSON.parse(h.posts[0].body).connectionRevision, 'revision-youtube');
});

test('mount is inert and opening or checking a platform only reads accounts and saved jobs', async t => {
  const h = uiHarness(); t.after(() => h.unmount());
  await h.flush();
  assert.equal(h.requests.length, 0);
  assert.equal(nodes(h.tree).filter(node => node.type === 'section' && !node.props.hidden).length, 0);
  assert.deepEqual(nodes(h.tree).filter(node => node.type === 'button').map(text), ['Post / export']);
  h.click('Post / export'); h.render();
  assert.equal(h.requests.length, 0, 'Opening the chooser does not even check accounts until a platform is chosen');
  assert.equal(h.button('Post / export').props['aria-expanded'], true);
  assert.equal(nodes(h.tree).filter(node => node.type === 'a').length, 0);
  h.choose('Upload to YouTube'); h.render();
  assert.match(h.text, /Checking account and saved video/);
  await h.flush();
  assert.deepEqual(h.requests.map(request => [request.method, request.url]), [
    ['GET', '/api/channels'], ['GET', '/api/review-files/review%20video%2Fone/publish'],
  ]);
  assert.ok(h.requests.every(request => request.cache === 'no-store' && request.signal));
  assert.match(h.text, /Destination: Owned YouTube channel/);
  assert.equal(h.confirmation(), undefined);
  assert.equal(h.button('Post to YouTube').props.disabled, false);
  h.click('Check status'); await h.flush();
  assert.equal(h.requests.length, 4);
  assert.ok(h.requests.every(request => request.method === 'GET'));
  assert.equal(h.intervals.size, 0);
});

test('posting expands inline and can be collapsed without submitting', async t => {
  const h = uiHarness(); t.after(() => h.unmount());
  const panel = () => nodes(h.tree).find(node => node.props.id === h.button('Post / export').props['aria-controls']);
  assert.equal(panel().props['data-posting-panel'], true);
  assert.equal(panel().props.hidden, true);
  h.click('Post / export'); await h.flush();
  assert.equal(panel().type, 'section'); assert.equal(panel().props.hidden, false);
  assert.equal(h.button('Post / export').props['aria-expanded'], true);
  assert.ok(!nodes(h.tree).some(node => node.type === 'dialog'));
  let focused = 0; h.button('Post / export').props.ref.current = { focus() { focused++; } };
  h.click('Close'); await h.flush();
  assert.equal(panel().props.hidden, true); assert.equal(focused, 1);
  assert.equal(h.posts.length, 0); assert.equal(h.reveals.length, 0);
  h.click('Post / export'); await h.flush(); assert.equal(panel().props.hidden, false);
  h.click('Post / export'); await h.flush(); assert.equal(panel().props.hidden, true);
});

test('Facebook Page review reads only verified setup and jobs, shows saved MP4 and caption, and excludes Instagram choices', async t => {
  const h = uiHarness({ channels: [channel('instagram'), channel('facebook', { name: 'Verified linked Page' })] }); t.after(() => h.unmount());
  h.choose('Post to Facebook Page'); await h.flush();
  assert.deepEqual(h.requests.map(request => [request.method, request.url]), [['GET', '/api/channels'], ['GET', h.endpoint]]);
  assert.ok(h.panel('Facebook Page')); assert.match(h.text, /Destination: Verified linked Page/);
  assert.match(h.text, /1080 × 1920 · 12 seconds/); assert.match(h.text, /Saved MP4/);
  assert.match(h.text, /3–90 seconds/); assert.match(h.text, /24–60 fps/); assert.match(h.text, /will not trim, stretch or re-render/);
  assert.equal(h.control('Caption and hashtags', 'textarea').props.value, 'Saved caption\n\n#fixture #video');
  assert.match(h.text, /Post approves this video, posting text and required rights/); assert.match(h.text, /Public Reel/);
  assert.equal(h.confirmation(), undefined); assert.equal(h.control('Privacy', 'select'), undefined);
  assert.equal(h.button('Post to Facebook Page').props.type, 'submit'); assert.equal(h.button('Post to Facebook Page').props.disabled, false);
  assert.equal(h.control('Place name or Facebook location Page ID', 'input'), undefined);
  assert.doesNotMatch(h.text, /Automatic Reel tags|Automatic Reel music|Instagram music:|matching Story after|Story ideas/);
  assert.ok(!nodes(h.tree).some(node => node.type === 'dialog'));
  h.click('Check status'); await h.flush(); assert.equal(h.posts.length, 0);
  h.click('Copy Facebook Page text'); await h.flush(); assert.deepEqual(h.copied, ['Saved caption\n\n#fixture #video']);
  assert.match(h.text, /Facebook Page text copied/);
});

test('one final Facebook Page action creates one public job with reviewed caption and no Instagram payload', async t => {
  const waiting = deferred(); let submitted;
  const h = uiHarness({ channels: [channel('facebook', { name: 'Verified linked Page' })], post(request) {
    submitted = JSON.parse(request.body); return waiting.promise;
  } }); t.after(() => h.unmount());
  h.choose('Post to Facebook Page'); await h.flush();
  h.change(h.control('Caption and hashtags', 'textarea'), 'Owner-reviewed Facebook caption #One #Two #Three #Four #Five #Six'); h.render();
  const form = h.form(); h.submit(form); h.submit(form); await h.flush();
  assert.equal(h.posts.length, 1); assert.equal(submitted.platform, 'facebook'); assert.equal(submitted.privacy, 'public');
  assert.equal(submitted.confirm, true); assert.equal(submitted.connectionRevision, 'revision-facebook');
  assert.equal(submitted.caption, 'Owner-reviewed Facebook caption #One #Two #Three #Four #Five #Six');
  for (const key of ['companionStory', 'location', 'audio', 'automaticTags', 'userTags']) assert.equal(submitted[key], undefined);
  waiting.resolve(response({ job: job({ platform: 'facebook', accountName: 'Verified linked Page', privacy: 'public', status: 'QUEUED', percent: 0, detail: 'Saved Facebook Page request.' }) })); await h.flush();
  assert.equal(h.progress('facebook').props['aria-description'], 'Queued');
  assert.match(h.text, /Verified linked Page · QUEUED/);
  assert.equal(h.form(), undefined); assert.equal(h.intervals.size, 1); assert.equal(h.posts.length, 1);
});

test('Facebook identity-only setup or missing output cannot submit, and backend media errors remain actionable', async t => {
  for (const settings of [{ channels: [channel('facebook', { publishReady: false, publishReason: 'Authorize pages_manage_posts for this Page.' })] },
    { channels: [channel('facebook')], file: sampleFile({ status: 'NEEDS_RENDERER', outputs: {} }) }]) {
    const h = uiHarness(settings); t.after(() => h.unmount()); h.choose('Post to Facebook Page'); await h.flush();
    assert.equal(h.button('Post to Facebook Page').props.disabled, true); h.submit(); await h.flush(); assert.equal(h.posts.length, 0);
  }
  const h = uiHarness({ channels: [channel('facebook')], post: () => response({ error: 'This saved output is outside Phoenix Facebook Page Reel support: 3–90 seconds and 24–60 fps.' }, 400) }); t.after(() => h.unmount());
  h.choose('Post to Facebook Page'); await h.flush(); h.submit(); await h.flush();
  assert.match(h.text, /outside Phoenix Facebook Page Reel support/); assert.equal(h.posts.length, 1);
  assert.equal(h.button('Post to Facebook Page').props.disabled, false); assert.equal(h.intervals.size, 0);
});

test('saved Facebook Page jobs show progress and permalink, prevent duplicates and require explicit continuation', async t => {
  let continued;
  const saved = job({ platform: 'facebook', accountName: 'Verified Page', status: 'NEEDS_CHECK', privacy: 'public', percent: 88, canContinue: true, detail: 'Check the saved Facebook video before continuing.' });
  const h = uiHarness({ channels: [channel('facebook')], jobs: [saved], post(request) {
    continued = JSON.parse(request.body); return response({ job: { ...saved, status: 'COMPLETE', canContinue: false, percent: 100, remoteUrl: 'https://www.facebook.com/reel/123456789/', detail: 'Facebook confirmed publication.' } });
  } }); t.after(() => h.unmount()); h.choose('Post to Facebook Page'); await h.flush();
  assert.equal(h.progress('facebook').props['aria-description'], 'Needs check');
  assert.match(h.text, /Check the saved Facebook video/);
  assert.equal(h.button('Continue saved upload').props.disabled, true);
  assert.equal(nodes(h.tree).filter(node => node.type === 'button' && node.props.type === 'submit').length, 0);
  h.change(h.control('Continue this saved upload', 'input'), true); h.render(); h.click('Continue saved upload'); await h.flush();
  assert.deepEqual(continued, { action: 'continue', jobId: saved.id, confirm: true });
  assert.match(h.text, /Facebook confirmed publication/);
  assert.ok(nodes(h.tree).some(node => node.type === 'a' && node.props.href === 'https://www.facebook.com/reel/123456789/'));
  assert.equal(h.posts.length, 1); assert.equal(h.form(), undefined);
});

test('Facebook stays independent of Instagram and Rumble drafts, notices and status checks', async t => {
  const h = uiHarness({ channels: [channel('instagram'), channel('facebook')] }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  h.change(h.control('Caption and hashtags', 'textarea', h.panel('Instagram')), 'Reviewed Instagram draft #One'); h.render();
  h.choose('Rumble upload'); await h.flush(); h.click('Copy title'); await h.flush();
  h.choose('Post to Facebook Page'); await h.flush();
  assert.ok(h.panel('Instagram')); assert.ok(h.panel('Facebook Page'));
  for (const platform of ['Instagram', 'Facebook Page']) assert.equal(h.control('Caption and hashtags', 'textarea', h.panel(platform)).props['aria-label'], 'Caption and hashtags');
  assert.ok(nodes(h.tree).some(node => node.props['aria-label'] === 'Rumble assisted upload'));
  assert.equal(h.control('Caption and hashtags', 'textarea', h.panel('Instagram')).props.value, 'Reviewed Instagram draft #One');
  h.change(h.control('Caption and hashtags', 'textarea', h.panel('Facebook Page')), 'Reviewed Facebook draft #Two'); h.render();
  const checkedRequests = h.requests.length;
  h.choose('Post to Instagram'); await h.flush(); h.choose('Post to Facebook Page'); await h.flush();
  assert.equal(h.requests.length, checkedRequests, 'Selecting an already open box does not reload either draft');
  assert.equal(h.control('Caption and hashtags', 'textarea', h.panel('Instagram')).props.value, 'Reviewed Instagram draft #One');
  assert.equal(h.control('Caption and hashtags', 'textarea', h.panel('Facebook Page')).props.value, 'Reviewed Facebook draft #Two');
  assert.equal(nodes(h.tree).filter(node => node.props['aria-label'] === 'Facebook Page upload confirmation').length, 1);
  h.click('Copy Facebook Page text', h.panel('Facebook Page')); await h.flush();
  assert.match(text(h.panel('Facebook Page')), /Facebook Page text copied/);
  assert.doesNotMatch(text(h.panel('Instagram')), /Facebook Page text copied/);
  assert.match(h.text, /Rumble title copied/);
  h.click('Check status', h.panel('Facebook Page')); await h.flush();
  assert.equal(h.control('Caption and hashtags', 'textarea', h.panel('Instagram')).props.value, 'Reviewed Instagram draft #One');
  assert.match(h.text, /Rumble title copied/); assert.equal(h.posts.length, 0);
  const chooser = nodes(h.tree).find(node => node.props['aria-label'] === 'Choose a platform');
  assert.equal(h.button('Rumble upload', chooser).props['aria-pressed'], true, 'The independent Rumble handoff remains open beside Facebook');
  assert.equal(h.button('Post to Instagram', chooser).props['aria-pressed'], false);
  assert.equal(h.button('Post to Facebook Page', chooser).props['aria-pressed'], true);
  assert.equal(Boolean(h.panel('Facebook Page').props.hidden), false);
  assert.equal(Boolean(nodes(h.tree).find(node => node.props['aria-label'] === 'Rumble assisted upload').props.hidden), false);
  assert.ok(h.panel('Instagram') && h.panel('Facebook Page'), 'Showing Facebook preserves both mounted channel drafts');
});

test('Facebook and YouTube open while Instagram music lookup stays pending and Facebook can post independently', async t => {
  const waiting = deferred(); let signal;
  const h = uiHarness({ channels: [channel('instagram'), channel('facebook')],
    file: sampleFile({ source: { kind: 'pexels' }, quality: { audio: 'natural-audio-preserved', postCopy: 'Saved caption', hashtags: [], captions: [] } }),
    read(request) { if (request.url.includes('?check=audio-recommendations')) { signal = request.signal; return waiting.promise; } },
    post(request) { assert.equal(JSON.parse(request.body).platform, 'facebook'); return response({ job: job({ platform: 'facebook' }) }); },
  }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush(); assert.equal(signal.aborted, false);
  h.choose('Post to Facebook Page'); await h.flush();
  h.choose('Upload to YouTube'); await h.flush(); assert.ok(h.panel('Instagram')); assert.ok(h.panel('Facebook Page')); assert.ok(h.panel('YouTube'));
  assert.equal(signal.aborted, false); assert.match(text(h.panel('Instagram')), /Choosing Instagram music/);
  assert.equal(h.button('Post to Facebook Page', h.panel('Facebook Page')).props.disabled, false);
  h.submit(h.form(h.panel('Facebook Page'))); await h.flush();
  assert.equal(h.posts.length, 1); assert.equal(signal.aborted, false);
  waiting.resolve(response({ audio: [], reason: 'No eligible fixture track.' })); await h.flush();
  assert.match(text(h.panel('Instagram')), /Keeping the saved video audio/);
  assert.equal(h.button('Post to Instagram', h.panel('Instagram')).props.disabled, false);
});

test('Facebook and Instagram submissions keep separate busy states, captions and duplicate guards', async t => {
  const instagram = deferred(), facebook = deferred();
  const h = uiHarness({ channels: [channel('instagram'), channel('facebook')], post(request) {
    return JSON.parse(request.body).platform === 'instagram' ? instagram.promise : facebook.promise;
  } }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  h.change(h.control('Caption and hashtags', 'textarea', h.panel('Instagram')), 'Instagram approved #One'); h.render();
  const instagramForm = h.form(h.panel('Instagram')); h.submit(instagramForm); h.submit(instagramForm); await h.flush();
  const chooser = nodes(h.tree).find(node => node.props['aria-label'] === 'Choose a platform');
  assert.equal(Boolean(h.button('Post to Facebook Page', chooser).props.disabled), false);
  h.choose('Post to Facebook Page'); await h.flush();
  h.change(h.control('Caption and hashtags', 'textarea', h.panel('Facebook Page')), 'Facebook approved #Two #Three #Four #Five #Six #Seven'); h.render();
  const facebookForm = h.form(h.panel('Facebook Page')); h.submit(facebookForm); h.submit(facebookForm); await h.flush();
  assert.equal(h.posts.length, 2); assert.equal(h.button('Close').props.disabled, true);
  const payloads = h.posts.map(request => JSON.parse(request.body));
  assert.equal(payloads[0].platform, 'instagram'); assert.equal(payloads[0].caption, 'Instagram approved #One');
  assert.equal(payloads[0].automaticTags, true);
  assert.equal(payloads[1].platform, 'facebook'); assert.match(payloads[1].caption, /^Facebook approved/);
  for (const key of ['companionStory', 'location', 'audio', 'automaticTags', 'userTags']) assert.equal(payloads[1][key], undefined);
  instagram.resolve(response({ job: job({ id: 'instagram-upload', platform: 'instagram', status: 'QUEUED', percent: 0 }) })); await h.flush();
  assert.equal(h.form(h.panel('Instagram')), undefined);
  assert.equal(h.control('Caption and hashtags', 'textarea', h.panel('Facebook Page')).props.disabled, true);
  assert.equal(h.button('Close').props.disabled, true);
  facebook.resolve(response({ job: job({ id: 'facebook-upload', platform: 'facebook', status: 'QUEUED', percent: 0 }) })); await h.flush();
  assert.equal(h.form(h.panel('Facebook Page')), undefined); assert.equal(h.button('Close').props.disabled, false);
  assert.equal(h.intervals.size, 1); assert.equal(h.posts.length, 2);
  h.click('Close'); await h.flush(); assert.equal(h.intervals.size, 0); assert.equal(h.posts.length, 2);
});

test('Facebook continuation approval and polling cannot approve or poll an unrelated Instagram request', async t => {
  const facebookJob = job({ id: 'facebook-saved', platform: 'facebook', status: 'FAILED', canContinue: true });
  const instagramJob = job({ id: 'instagram-saved', platform: 'instagram', status: 'PROCESSING', percent: 90 });
  const h = uiHarness({ channels: [channel('instagram'), channel('facebook')], jobs: [facebookJob, instagramJob],
    post(request) { assert.deepEqual(JSON.parse(request.body), { action: 'continue', jobId: 'facebook-saved', confirm: true }); return response({ job: { ...facebookJob, status: 'COMPLETE', canContinue: false } }); },
  }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush(); h.choose('Post to Facebook Page'); await h.flush();
  assert.equal(h.intervals.size, 1, 'Only Instagram has an active request to poll');
  const approved = h.control('Continue this saved upload', 'input', h.panel('Facebook Page'));
  h.change(approved, true); h.render(); h.click('Continue saved upload', h.panel('Facebook Page')); await h.flush();
  assert.equal(h.posts.length, 1); assert.equal(h.intervals.size, 1);
  assert.match(text(h.panel('Instagram')), /PROCESSING/); assert.match(text(h.panel('Facebook Page')), /COMPLETE/);
  h.click('Close'); await h.flush(); assert.equal(h.intervals.size, 0);
});

test('Rumble reveals the existing MP4 and copies its text without downloading or submitting an upload', async t => {
  const file = sampleFile({ quality: { postCopy: 'Light through the trees.\nCredit: source creator.', hashtags: ['#Forest', '#Nature'], captions: [] } });
  const h = uiHarness({ file, onOpenRumble({ copied, downloads }) { assert.equal(copied.length, 1, 'Start clipboard access before the tab takes focus'); assert.equal(downloads.length, 0); } }); t.after(() => h.unmount());
  h.click('Post / export'); await h.flush();
  assert.equal(h.requests.length, 0);
  h.choose('Rumble upload'); await h.flush();
  assert.equal(h.requests.length, 1); assert.equal(h.intervals.size, 0);
  assert.match(h.text, /Continue on Rumble/);
  assert.match(h.text, /Drop the selected MP4.*review the licence and publish there/);
  const dashboard = nodes(h.tree).find(node => node.type === 'a' && text(node) === 'Open Rumble dashboard ↗');
  assert.equal(dashboard.props.href, 'https://rumble.com/account/dashboard');
  assert.equal(dashboard.props.target, 'phoenix-rumble-dashboard');
  assert.equal(dashboard.props.rel, 'noopener noreferrer');
  assert.equal(h.control('Rumble title', 'input').props.value, file.title);
  assert.equal(h.control('Rumble description and hashtags', 'textarea').props.value, 'Light through the trees.\nCredit: source creator.\n\n#Forest #Nature');
  const action = h.button('Show saved video again');
  assert.equal(action.props.type, 'button');
  assert.equal(h.downloads.length,0);
  assert.equal(h.reveals.length,1);assert.equal(h.reveals[0].url,'/api/review-files/review%20video%2Fone/reveal?target=instagram');
  assert.deepEqual(h.copied, [h.control('Rumble description and hashtags', 'textarea').props.value]);
  assert.match(h.text, /description and hashtags copied/i); assert.doesNotMatch(h.text, /Upload permission verified|100%|Upload is complete/);
  assert.match(h.text,/Saved video selected in File Explorer/);
  h.click('Copy title'); await h.flush(); assert.equal(h.copied.at(-1), file.title);
  h.click('Copy description'); await h.flush(); assert.equal(h.copied.at(-1), h.control('Rumble description and hashtags', 'textarea').props.value);
  assert.equal(h.requests.length,1);assert.equal(h.posts.length,0,'The local reveal must not become a provider upload');
});

test('Rumble clipboard or local-file failures remain recoverable without automatic downloads or uploads', async t => {
  for (const options of [{ clipboardUnavailable: true }, { reveal:()=>response({error:'The saved MP4 could not be shown.'},500) }]) {
    const h = uiHarness(options); t.after(() => h.unmount()); h.choose('Rumble upload'); await h.flush();
    assert.equal(h.downloads.length,0);assert.equal(h.copied.length,options.clipboardUnavailable?0:1);
    assert.match(h.text,options.clipboardUnavailable?/Clipboard unavailable/:/saved MP4 could not be shown/);
    assert.ok(nodes(h.tree).some(node => node.type === 'a' && text(node) === 'Download MP4'));
    assert.ok(nodes(h.tree).some(node => node.type === 'a' && node.props.href === 'https://rumble.com/upload'));
    assert.equal(h.reveals.length,1);assert.equal(h.posts.length,0);
  }
});

test('Rumble preserves Instagram polling and both panels while using current saved output and copy', async t => {
  const h = uiHarness({ jobs: [job({ platform: 'instagram', status: 'PROCESSING' })] }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush(); assert.equal(h.intervals.size, 1);
  h.choose('Rumble upload'); await h.flush(); assert.equal(h.intervals.size, 1);
  assert.ok(nodes(h.tree).some(node => node.props['aria-label'] === 'Instagram upload confirmation'));
  assert.ok(nodes(h.tree).some(node => node.props['aria-label'] === 'Rumble assisted upload'));
  assert.equal(Boolean(h.panel('Instagram').props.hidden), false, 'Opening Rumble must not hide the active Instagram panel');
  assert.equal(Boolean(nodes(h.tree).find(node => node.props['aria-label'] === 'Rumble assisted upload').props.hidden), false);
  h.tick(); await h.flush();
  const reads = h.requests.length;
  h.updateFile(sampleFile({ title: 'New saved title', updatedAt: '2026-10-23T01:00:00Z', outputs: { youtube: { width: 1080, height: 1920, duration: 24 } }, quality: { postCopy: 'New caption.', hashtags: ['#Mountains'], captions: [] } }));
  const action = h.button('Show saved video again');
  action.props.onClick({ preventDefault() { assert.fail('A ready saved output is allowed'); } }); await h.flush();
  assert.equal(h.reveals.at(-1).url,'/api/review-files/review%20video%2Fone/reveal?target=youtube');assert.equal(h.downloads.length,0);
  assert.equal(h.copied.at(-1), 'New caption.\n\n#Mountains'); assert.equal(h.control('Rumble title', 'input').props.value, 'New saved title');
  h.updateFile({ ...h.file, status: 'FAILED' }); await h.flush();
  assert.equal(h.button('Show saved video again'),undefined);
  assert.match(h.text,/No finished video is available/);assert.equal(h.requests.length,reads+1);assert.equal(h.posts.length,0);
});

test('Rumble stays visible beside Instagram and a blocked popup still prepares the saved file', async t => {
  const h = uiHarness({ popupBlocked: true }); t.after(() => h.unmount());
  h.choose('Rumble upload'); await h.flush();
  h.choose('Post to Instagram'); await h.flush();
  assert.equal(Boolean(nodes(h.tree).find(node => node.props['aria-label'] === 'Rumble assisted upload').props.hidden), false, 'Opening Instagram must not hide the Rumble handoff');
  assert.equal(Boolean(h.panel('Instagram').props.hidden), false);
  assert.ok(h.button('Show saved video again'));
  assert.match(h.text, /browser blocked the Rumble window/);
  assert.match(h.text, /Saved video selected in File Explorer/);
  assert.equal(h.downloads.length,0);assert.equal(h.copied.length,1);assert.equal(h.posts.length,0);assert.equal(h.reveals.length,1);
  assert.equal(nodes(h.tree).find(node => node.type === 'a' && text(node) === 'Start fresh upload ↗').props.href, 'https://rumble.com/upload');
});

test('Rumble preparation deduplicates rapid clicks and ignores a late response for changed video metadata',async t=>{
  let finish;const h=uiHarness({reveal:()=>new Promise(resolve=>{finish=resolve;})});t.after(()=>h.unmount());
  h.click('Post / export');await h.flush();const action=h.button('Rumble upload');
  action.props.onClick();action.props.onClick();await h.flush();assert.equal(h.reveals.length,1);assert.equal(h.button('Opening saved video…').props.disabled,true);
  h.updateFile(sampleFile({title:'A different saved revision',updatedAt:'2026-11-01T00:00:00Z'}));
  finish(response({revealed:true}));await h.flush();
  assert.equal(h.control('Rumble title','input').props.value,'A different saved revision');assert.doesNotMatch(h.text,/Saved video selected in File Explorer/);
  assert.equal(h.button('Show saved video again').props.disabled,false);assert.equal(h.downloads.length,0);assert.equal(h.posts.length,0);
});

test('location ideas are optional, honest and inert until explicit Meta search', async t => {
  const h = uiHarness({ file: sampleFile({ title: 'Swiss mountain scenery' }) }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  assert.match(h.text, /No verified filming location is saved/);
  assert.match(h.text, /Mentioned in the video description · unverified/);
  assert.match(h.text, /No location selected/);
  const count = h.requests.length;
  h.click('Switzerland'); await h.flush();
  assert.equal(h.control('Place name or Facebook location Page ID', 'input').props.value, 'Switzerland');
  assert.equal(h.requests.length, count, 'A country chip only fills search and does not call Meta or post');
  h.click('Find location'); await h.flush();
  const lookup = h.requests.at(-1);
  assert.equal(lookup.method, 'GET');
  assert.ok(lookup.url.includes('?check=location&q=Switzerland&connectionRevision=revision-instagram'));
  assert.match(h.text, /No eligible Meta location was found/);
  assert.equal(h.posts.length, 0);
  assert.equal(h.confirmation(), undefined);
});

test('eligible location selection joins the Reel only when Post is clicked', async t => {
  let saved;
  const h = uiHarness({ locations: [{ id: '123456', name: 'Zurich, Switzerland' }], post(request) {
    saved = JSON.parse(request.body);
    return response({ job: job({ platform: 'instagram', location: { id: '123456', name: 'Zurich, Switzerland' } }) });
  } }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  h.change(h.control('Place name or Facebook location Page ID', 'input'), 'Zurich'); h.render();
  h.click('Find location'); await h.flush();
  h.click('Zurich, Switzerland'); h.render();
  assert.equal(h.confirmation(), undefined); assert.equal(h.posts.length, 0);
  assert.equal(h.button('Post to Instagram').props.disabled, false);
  h.submit(); await h.flush();
  assert.deepEqual(saved.location, { id: '123456' });
  assert.equal(h.posts.length, 1);
  assert.match(h.text, /Approved location tag: Zurich, Switzerland/);
});

test('Meta setup failure is actionable and does not block ordinary untagged posting or silently choose a country', async t => {
  let saved;
  const h = uiHarness({ read(request) {
    if (request.url.includes('?check=location')) return response({ locations: [], reason: 'Configure your Meta App Secret to search eligible locations. Add a location manually in Instagram meanwhile.' });
  }, post(request) {
    saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram' }) });
  } }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  h.click('Switzerland'); h.render(); h.click('Find location'); await h.flush();
  assert.match(h.text, /Configure your Meta App Secret/);
  assert.match(h.text, /Reel will post without a tag/);
  h.submit(); await h.flush();
  assert.equal(saved.location, undefined);
  assert.equal(h.posts.length, 1);
});

test('editing or leaving during location lookup aborts and rejects stale result', async t => {
  const waiting = deferred();
  const h = uiHarness({ read(request) { if (request.url.includes('?check=location')) return waiting.promise; } }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  h.click('Switzerland'); h.render(); h.click('Find location'); await h.flush();
  const request = h.requests.at(-1);
  assert.equal(h.button('Checking Meta locations…').props.disabled, true);
  h.change(h.control('Place name or Facebook location Page ID', 'input'), 'Norway'); await h.flush();
  assert.equal(request.signal.aborted, true);
  waiting.resolve(response({ locations: [{ id: '123456', name: 'Stale Zurich' }] })); await h.flush();
  assert.equal(h.button('Stale Zurich'), undefined);
  assert.equal(h.posts.length, 0);
});

test('saved location cannot be edited on continuation, and YouTube never shows or submits location choices', async t => {
  const h = uiHarness({ jobs: [job({ platform: 'instagram', location: { id: '123456', name: 'Approved place' } })] }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  assert.match(h.text, /Approved location tag: Approved place/);
  assert.equal(h.button('Find location'), undefined);
  h.choose('Upload to YouTube'); await h.flush();
  assert.equal(h.control('Place name or Facebook location Page ID', 'input'), undefined);
  assert.ok(!h.requests.some(request => request.url.includes('?check=location')));
});

test('editing title, copy, privacy or kids audience updates the summary without posting or an approval checkbox', async t => {
  const h = uiHarness(); t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  for (const [label, type, value] of [['YouTube title', 'input', 'New title'], ['Description and hashtags', 'textarea', 'New reviewed copy'], ['Privacy', 'select', 'public'], ['This video is made for kids', 'input', true]]) {
    assert.equal(h.button('Post to YouTube').props.disabled, false);
    h.change(h.control(label, type), value); h.render();
    assert.equal(h.confirmation(), undefined);
    assert.equal(h.button('Post to YouTube').props.disabled, false);
    assert.equal(h.posts.length, 0, 'Editing does not approve a post');
  }
  assert.match(text(nodes(h.tree).find(node => node.props['data-posting-summary'])), /New title.*public.*made for kids/);
});

test('YouTube uses its 5000-byte metadata limit and rejects forbidden brackets before a confirmed POST', async t => {
  const h = uiHarness({ post: () => response({ job: job() }) }); t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  assert.equal(h.control('Description and hashtags', 'textarea').props.maxLength, 5000);
  for (const [label, type, value, issue] of [
    ['Description and hashtags', 'textarea', 'é'.repeat(2501), /5000 UTF-8 bytes/],
    ['Description and hashtags', 'textarea', 'A visible <tree>', /descriptions cannot contain/],
    ['YouTube title', 'input', 'A tree > another', /titles cannot contain/],
  ]) {
    h.change(h.control('YouTube title', 'input'), 'Reviewed title');
    h.change(h.control('Description and hashtags', 'textarea'), 'Reviewed description'); h.render();
    h.change(h.control(label, type), value); h.render();
    assert.match(h.text, issue);
    assert.equal(h.button('Post to YouTube').props.disabled, true);
    h.submit(); await h.flush();
    assert.equal(h.posts.length, 0, 'Invalid metadata never reaches the local publishing API');
  }
  const caption = 'é'.repeat(2500);
  h.change(h.control('YouTube title', 'input'), 'Reviewed title');
  h.change(h.control('Description and hashtags', 'textarea'), caption); h.render();
  assert.equal(h.button('Post to YouTube').props.disabled, false);
  h.submit(); await h.flush();
  assert.equal(h.posts.length, 1); assert.equal(JSON.parse(h.posts[0].body).caption, caption);
});

test('a changed video revision rejects a retained old submit handler and requires a current Post click', async t => {
  const h = uiHarness({ post: () => response({ job: job() }) }); t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  assert.equal(h.button('Post to YouTube').props.disabled, false);
  const oldForm = h.form();
  h.updateFile({ ...h.file, updatedAt: '2026-10-04T00:00:00Z', outputs: { ...h.file.outputs,
    youtube: { ...h.file.outputs.youtube, duration: 18 } } });
  assert.equal(h.confirmation(), undefined);
  h.submit(oldForm); await h.flush();
  assert.equal(h.posts.length, 0);
  h.submit(); await h.flush();
  assert.equal(h.posts.length, 1, 'The current video is approved by its final Post action');
});

test('unavailable output blocks the final Post while an irrelevant prop object leaves it ready', async t => {
  const h = uiHarness({ post: () => response({ job: job() }) }); t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  const available = h.file;
  h.updateFile({ ...h.file, quality: { ...h.file.quality } });
  assert.equal(h.button('Post to YouTube').props.disabled, false);
  h.updateFile({ ...h.file, status: 'NEEDS_RENDERER', outputs: {} });
  assert.equal(h.button('Post to YouTube').props.disabled, true);
  h.submit(); await h.flush(); assert.equal(h.posts.length, 0);
  h.updateFile(available);
  assert.equal(h.posts.length, 0, 'Restoring metadata never dispatches an upload');
});

test('missing or unready publishing permission offers setup without starting authorization or an upload', async t => {
  for (const channels of [[], [channel('youtube', { publishReady: false, publishReason: 'Uploading permission is missing.' })]]) {
    const h = uiHarness({ channels }); t.after(() => h.unmount());
    h.choose('Upload to YouTube'); await h.flush();
    const setup = nodes(h.tree).find(node => node.type === 'a' && text(node) === 'Open channel setup');
    assert.equal(setup.props.href, '/dashboard#settings');
    assert.equal(h.confirmation(), undefined);
    assert.equal(h.button('Post to YouTube').props.disabled, true);
    h.submit(); await h.flush();
    assert.equal(h.posts.length, 0);
    assert.ok(h.requests.every(request => request.method === 'GET'));
    assert.equal(h.requests.length, 2, 'No OAuth, verification or provider request starts automatically');
  }
});

test('manual export remains available without a connected account and platform copy uses the reviewed text', async t => {
  const tags = Array.from({length:20},(_,index)=>`#Waterfall${index}`);
  const file = sampleFile({quality:{postCopy:'Water flows over rocks.\nFootage source: https://pixabay.com/videos/fixture/',hashtags:tags,captions:[]}});
  const h = uiHarness({file,channels:[]});t.after(()=>h.unmount());
  h.choose('Post to Instagram');await h.flush();
  const manual = nodes(h.tree).find(node=>node.type==='details'&&text(node).startsWith('Manual export options'));
  assert.ok(manual);assert.equal(Boolean(manual.props.open),false);
  assert.match(text(manual),/do not upload or publish automatically/);
  const download = nodes(manual).find(node=>node.type==='a'&&text(node)==='Download for Instagram');
  assert.equal(download.props.href,'/api/review-files/review%20video%2Fone/media?target=instagram');
  const external = nodes(manual).find(node=>node.type==='a'&&text(node).startsWith('Open Instagram Create'));
  assert.equal(external.props.href,'https://www.instagram.com/');
  assert.equal(external.props.target,'_blank');assert.equal(external.props.rel,'noopener noreferrer');
  h.click('Copy Instagram text');await h.flush();
  assert.equal((h.copied[0].match(/#Waterfall\d+/g)||[]).length,5);
  assert.doesNotMatch(h.copied[0],/Footage source:/);
  h.change(h.control('Caption and hashtags','textarea'),'Reviewed caption #Waterfall');await h.flush();
  h.click('Copy Instagram text');await h.flush();
  assert.equal(h.copied[1],'Reviewed caption #Waterfall');
  h.choose('Upload to YouTube');await h.flush();
  h.click('Copy YouTube text');await h.flush();
  assert.equal((h.copied[2].match(/#Waterfall\d+/g)||[]).length,20);
  assert.equal(h.posts.length,0);assert.ok(h.requests.every(request=>request.method==='GET'));
  assert.deepEqual(file.quality.hashtags,tags);
});

test('a failed status check disables cached upload permission while retaining manual export', async t => {
  const h = uiHarness({read(_request,requests){if(requests.length>2)return response({error:'Account checks unavailable.'},503);}});
  t.after(()=>h.unmount());
  h.choose('Upload to YouTube');await h.flush();
  assert.equal(h.button('Post to YouTube').props.disabled,false);
  h.click('Check status');await h.flush();
  assert.match(h.text,/Account checks unavailable/);
  assert.match(h.text,/Uploading setup could not be verified/);
  assert.equal(h.confirmation(),undefined);assert.equal(h.button('Post to YouTube').props.disabled,true);
  assert.ok(nodes(h.tree).some(node=>node.type==='a'&&text(node)==='Download for YouTube'));
  h.click('Copy YouTube text');await h.flush();
  assert.equal(h.copied.length,1);assert.match(h.text,/Account checks unavailable/);
  h.submit();await h.flush();assert.equal(h.posts.length,0);
});

test('clipboard failure preserves editable text and does not trigger a submission', async t => {
  const h = uiHarness({clipboardUnavailable:true});t.after(()=>h.unmount());
  h.choose('Upload to YouTube');await h.flush();
  const caption=h.control('Description and hashtags','textarea').props.value;
  h.click('Copy YouTube text');await h.flush();
  assert.match(h.text,/Clipboard unavailable/);
  assert.equal(h.control('Description and hashtags','textarea').props.value,caption);
  assert.equal(h.copied.length,0);assert.equal(h.posts.length,0);
});

test('an unavailable render cannot submit from the final Post action', async t => {
  const h = uiHarness({ file: sampleFile({ status: 'NEEDS_RENDERER', outputs: {} }) }); t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  assert.equal(h.confirmation(), undefined);
  assert.equal(h.button('Post to YouTube').props.disabled, true);
  h.submit(); await h.flush();
  assert.equal(h.posts.length, 0);
});

test('one final YouTube Post sends reviewed title, copy, account revision, visibility, kids choice and explicit approval', async t => {
  const h = uiHarness({ file: sampleFile({ audience: 'kids-story', title: 'A'.repeat(130) }), post: () => response({ job: job() }) });
  t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  assert.equal(h.control('YouTube title', 'input').props.value, 'A'.repeat(100));
  assert.equal(h.control('Privacy', 'select').props.value, 'public');
  assert.equal(h.control('This video is made for kids', 'input').props.checked, true);
  assert.equal(h.control('Description and hashtags', 'textarea').props.value, 'Saved caption\n\n#fixture #video');
  h.change(h.control('YouTube title', 'input'), 'Reviewed title');
  h.change(h.control('Description and hashtags', 'textarea'), 'Reviewed description\n\n#approved');
  await h.flush();
  assert.equal(h.confirmation(), undefined);
  assert.match(h.text, /Post approves this video, posting text and required rights/);
  assert.match(h.text, /Reviewed title.*public.*made for kids/); assert.match(h.text, /Destination: Owned YouTube channel/);
  assert.equal(h.posts.length, 0, 'Reviewing or editing alone does not upload');
  assert.equal(h.button('Post to YouTube').props.disabled, false);
  h.submit(); await h.flush();
  assert.equal(h.posts.length, 1);
  assert.equal(h.posts[0].headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(h.posts[0].body), {
    action: 'create', platform: 'youtube', title: 'Reviewed title', caption: 'Reviewed description\n\n#approved',
    privacy: 'public', madeForKids: true, connectionRevision: 'revision-youtube', confirm: true,
  });
  assert.equal(h.form(), undefined, 'An accepted saved request replaces the creation form');
});

test('Instagram Post is the final approval and sends public privacy and automatic tagging with the account revision', async t => {
  const h = uiHarness({ post: () => response({ job: job({ platform: 'instagram', accountName: '@owned_instagram', privacy: 'public' }) }) });
  t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.control('YouTube title', 'input'), undefined);
  assert.equal(h.control('Privacy', 'select'), undefined);
  assert.equal(h.control('Caption and hashtags', 'textarea').props.maxLength, 2200);
  assert.match(h.text, /Destination: @owned_instagram/); assert.match(h.text, /Post approves this video, posting text and required rights/);
  assert.match(text(nodes(h.form()).find(node => node.props['data-posting-summary'])), /Public.*Reel only/);
  assert.equal(h.confirmation(), undefined); assert.equal(h.button('Post to Instagram').props.disabled, false);
  h.change(h.control('Caption and hashtags', 'textarea'), 'Approved Reel caption #fixture'); await h.flush();
  assert.equal(h.posts.length, 0);
  h.submit(); await h.flush();
  assert.equal(h.posts.length, 1);
  assert.deepEqual(JSON.parse(h.posts[0].body), {
    action: 'create', platform: 'instagram', title: 'Saved review video', caption: 'Approved Reel caption #fixture',
    privacy: 'public', madeForKids: false, connectionRevision: 'revision-instagram', confirm: true, companionStory: false, automaticTags: true,
  });
});

test('an explicit private YouTube choice survives opening another destination and is only sent on final Post', async t => {
  const h = uiHarness({ post: () => response({ job: job() }) }); t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  assert.equal(h.control('Privacy', 'select').props.value, 'public');
  h.change(h.control('Privacy', 'select'), 'private'); h.render();
  h.click('Check status', h.panel('YouTube')); await h.flush();
  assert.equal(h.control('Privacy', 'select', h.panel('YouTube')).props.value, 'private');
  h.choose('Post to Instagram'); await h.flush();
  h.choose('Upload to YouTube'); await h.flush();
  const youtube = h.panel('YouTube');
  assert.equal(h.control('Privacy', 'select', youtube).props.value, 'private');
  assert.equal(h.posts.length, 0);
  h.submit(h.form(youtube)); await h.flush();
  assert.equal(h.posts.length, 1);
  assert.equal(JSON.parse(h.posts[0].body).privacy, 'private');
});

test('Instagram prefill takes five ranked tags from the saved bank without changing the twenty-tag YouTube description', async t => {
  const tags=Array.from({length:20},(_,index)=>`#Waterfall${index}`);
  const file=sampleFile({quality:{postCopy:'Water flows over rocks. #Waterfall0\nFootage source: https://pixabay.com/videos/fixture/',hashtags:tags,captions:[]}});
  const h=uiHarness({file});t.after(()=>h.unmount());
  h.choose('Post to Instagram');await h.flush();
  const instagram=h.control('Caption and hashtags','textarea').props.value;
  assert.equal((instagram.match(/#Waterfall\d+/g)||[]).length,5);
  assert.doesNotMatch(instagram,/Footage source/);assert.match(h.text,/5\/5 Instagram hashtags/);
  h.choose('Upload to YouTube');await h.flush();
  assert.equal((h.control('Description and hashtags','textarea').props.value.match(/#Waterfall\d+/g)||[]).length,20);
  assert.deepEqual(file.quality.hashtags,tags,'Saved candidate bank is not truncated by opening either platform');
  assert.equal(h.posts.length,0);
});

test('owner-added excess Instagram hashtags disable submission and return an explicit error without changing their caption', async t => {
  const h=uiHarness();t.after(()=>h.unmount());
  h.choose('Post to Instagram');await h.flush();
  const caption='Owner approved text #one #two #three #four #five ＃six';
  h.change(h.control('Caption and hashtags','textarea'),caption);await h.flush();
  assert.match(h.text,/6\/5 Instagram hashtags/);assert.equal(h.button('Post to Instagram').props.disabled,true);
  h.submit();await h.flush();
  assert.equal(h.posts.length,0);assert.match(h.text,/at most five hashtags/);
  assert.equal(h.control('Caption and hashtags','textarea').props.value,caption);
  h.click('Copy Instagram text'); await h.flush();
  assert.equal(h.copied.length,0);assert.match(h.text,/nothing was copied or silently removed/);
});

test('two synchronous form submissions create one request and disable editing while the response is pending', async t => {
  const pending = deferred();
  const h = uiHarness({ post: () => pending.promise }); t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  const form = h.form();
  h.submit(form); h.submit(form); h.render();
  assert.equal(h.posts.length, 1, 'The ref guard protects before React can re-render a disabled button');
  assert.equal(h.button('Saving upload request…').props.disabled, true);
  assert.equal(h.button('Close').props.disabled, true);
  assert.equal(h.button('Post to Instagram').props.disabled, false, 'Another destination stays available during YouTube submission');
  assert.equal(h.control('YouTube title', 'input').props.disabled, true);
  assert.equal(h.confirmation(), undefined);
  pending.resolve(response({ job: job() })); await h.flush();
  assert.equal(h.posts.length, 1);
  assert.equal(h.form(), undefined);
});

test('a previous upload displays actual saved status and its link instead of offering a duplicate creation form', async t => {
  const h = uiHarness({ jobs: [job({ remoteUrl: 'https://www.youtube.com/watch?v=fixture', privacy: 'unlisted', actualPrivacy: 'private' })] });
  t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  assert.equal(h.progress('youtube').props['aria-description'], 'Done');
  assert.match(h.text, /Saved YouTube destination.*COMPLETE/);
  assert.match(h.text, /Requested visibility: unlisted/);
  assert.match(h.text, /Platform-confirmed visibility: private/);
  assert.match(h.text, /Upload details/);
  assert.equal(h.form(), undefined);
  assert.equal(h.button('Post to YouTube'), undefined);
  const link = nodes(h.tree).find(node => node.type === 'a' && text(node).startsWith('View uploaded video'));
  assert.equal(link.props.href, 'https://www.youtube.com/watch?v=fixture');
  assert.equal(link.props.target, '_blank');
  assert.equal(link.props.rel, 'noopener noreferrer');
  h.click('Check status'); await h.flush();
  assert.equal(h.posts.length, 0);
  assert.equal(h.intervals.size, 0);
});

test('a failed saved upload waits for its own confirmation and explicit continue action', async t => {
  const saved = job({ status: 'FAILED', percent: 25, detail: 'Saved resumable session can be retried.', canContinue: true });
  const pending = deferred();
  const h = uiHarness({ jobs: [saved], post: () => pending.promise }); t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  assert.equal(h.form(), undefined);
  assert.equal(h.posts.length, 0);
  assert.equal(h.intervals.size, 0, 'A failed job never retries itself on a timer');
  assert.equal(h.button('Continue saved upload').props.disabled, true);
  h.click('Check status'); await h.flush();
  assert.equal(h.posts.length, 0);
  h.change(h.control('Continue this saved upload to Saved YouTube destination', 'input'), true); await h.flush();
  assert.equal(h.posts.length, 0);
  const continueButton = h.button('Continue saved upload');
  assert.equal(continueButton.props.disabled, false);
  continueButton.props.onClick(); continueButton.props.onClick(); h.render();
  assert.equal(h.posts.length, 1);
  assert.deepEqual(JSON.parse(h.posts[0].body), { action: 'continue', jobId: 'saved-upload', confirm: true });
  pending.resolve(response({ job: job() })); await h.flush();
  assert.equal(h.button('Continue saved upload'), undefined);
  assert.equal(h.posts.length, 1);
});

test('an ambiguous saved submission requires checking and never exposes a continuation or duplicate upload', async t => {
  const h = uiHarness({ jobs: [job({ status: 'NEEDS_CHECK', percent: 50, detail: 'Check the provider before trying again.' })] });
  t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  assert.match(h.text, /NEEDS CHECK/);
  assert.match(h.text, /Check the provider before trying again/);
  assert.equal(h.form(), undefined);
  assert.equal(h.button('Continue saved upload'), undefined);
  assert.equal(h.intervals.size, 0);
  h.click('Check status'); await h.flush();
  assert.equal(h.posts.length, 0);
  assert.ok(h.requests.every(request => request.method === 'GET'));
});

test('dashboard shared progress retains accepted destination slots after panel close without a second poll loop', async t => {
  const file = sampleFile();
  const saved = job({ reviewId: file.id, status: 'UPLOADING', totalBytes: 1000, bytesUploaded: 370 });
  const observed = [], accepted = [];
  const sharedProgress = { jobs: [saved], error: '', observe: (...args) => observed.push(args), accepted: (...args) => accepted.push(args) };
  const h = uiHarness({ file, jobs: [saved], sharedProgress, post: () => response({ job: job({ id: 'new-facebook', reviewId: file.id, platform: 'facebook', status: 'QUEUED' }) }), channels: [channel('facebook')] });
  t.after(() => h.unmount());
  h.choose('Post to Facebook Page'); await h.flush();
  assert.equal(h.intervals.size, 0, 'The dashboard owns the sole bounded progress loop');
  assert.equal(h.progress('youtube').props['aria-description'], 'Uploading · 37%');
  assert.equal(observed.length, 1);
  h.submit(); await h.flush();
  assert.equal(accepted.length, 1); assert.equal(accepted[0][1].platform, 'facebook');
  h.click('Close'); await h.flush();
  assert.equal(sharedProgress.jobs[0].id, saved.id, 'Closing posting controls cannot erase shared saved progress');
  assert.equal(h.intervals.size, 0); assert.equal(h.posts.length, 1);
});

test('active job polling is read-only, skips hidden pages, avoids overlapping reads and aborts when closed', async t => {
  const pending = deferred(); let jobReads = 0;
  const h = uiHarness({ jobs: [job({ status: 'PROCESSING', percent: 80, detail: 'Provider is processing the saved upload.' })],
    read(request) { if (request.url !== '/api/channels' && ++jobReads > 1) return pending.promise; },
  });
  t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush();
  assert.equal(h.intervals.size, 1);
  assert.equal(h.intervals.values().next().value.duration, 5000);
  h.document.hidden = true; h.tick(); await h.flush();
  assert.equal(h.requests.length, 2, 'A hidden page does not poll');
  h.document.hidden = false; h.tick(); h.tick(); await h.flush();
  assert.equal(h.requests.length, 3, 'A pending poll cannot overlap another poll');
  const poll = h.requests[2];
  assert.equal(poll.method, 'GET'); assert.equal(poll.url, h.endpoint);
  assert.equal(poll.signal.aborted, false);
  h.click('Close'); await h.flush();
  assert.equal(h.intervals.size, 0);
  assert.ok(h.cleared.length > 0);
  assert.equal(poll.signal.aborted, true);
  pending.resolve(response({ jobs: [job({ detail: 'Late completed response' })] })); await h.flush();
  assert.equal(nodes(h.tree).filter(node => node.type === 'section' && !node.props.hidden).length, 0);
  assert.equal(h.posts.length, 0);
});

test('unmount clears the progress interval and aborts an outstanding job poll', async () => {
  const pending = deferred(); let jobReads = 0;
  const h = uiHarness({ jobs: [job({ status: 'UPLOADING', percent: 30 })],
    read(request) { if (request.url !== '/api/channels' && ++jobReads > 1) return pending.promise; },
  });
  h.choose('Upload to YouTube'); await h.flush();
  const intervalId = h.intervals.keys().next().value;
  h.tick();
  const poll = h.requests.at(-1);
  h.unmount();
  assert.equal(h.intervals.size, 0);
  assert.ok(h.cleared.includes(intervalId));
  assert.equal(poll.signal.aborted, true);
  pending.resolve(response({ jobs: [job()] })); await h.flush();
  assert.equal(h.posts.length, 0);
});

test('unmount aborts pending setup reads and prevents their late response from changing the closed UI', async () => {
  const accountRead = deferred(), jobRead = deferred();
  const h = uiHarness({ read(request) { return request.url === '/api/channels' ? accountRead.promise : jobRead.promise; } });
  h.choose('Upload to YouTube'); h.render();
  assert.equal(h.requests.length, 2);
  const before = h.tree;
  h.unmount();
  assert.ok(h.requests.every(request => request.signal.aborted));
  accountRead.resolve(response({ channels: [channel('youtube', { name: 'Late account response' })] }));
  jobRead.resolve(response({ jobs: [job()] })); await h.flush();
  assert.equal(h.tree, before);
  assert.equal(h.posts.length, 0);
  assert.equal(h.intervals.size, 0);
});

test('changing Instagram mode aborts its old setup request and rejects stale account or job responses', async t => {
  const oldChannels = deferred(), oldJobs = deferred();
  const h = uiHarness({ read(request, requests) {
    if (requests.length <= 2) return request.url === '/api/channels' ? oldChannels.promise : oldJobs.promise;
  } });
  t.after(() => h.unmount());
  h.choose('Post to Instagram'); h.render();
  const firstReads = h.requests.slice();
  h.choose('Post Story only'); await h.flush();
  assert.ok(firstReads.every(request => request.signal.aborted));
  assert.match(text(h.panel('Instagram')), /Instagram.*Story only/);
  assert.match(h.text, /Destination: @owned_instagram/);
  oldChannels.resolve(response({ channels: [channel('instagram', { name: '@stale_account' })] }));
  oldJobs.resolve(response({ jobs: [job({ platform: 'instagram', accountName: '@stale_account' })] }));
  await h.flush();
  assert.doesNotMatch(h.text, /@stale_account/);
  assert.ok(h.form(), 'The stale old response cannot replace the current platform form');
  assert.equal(h.posts.length, 0);
});

test('eligible matching Story defaults off and the final Post honors its visible choice', async t => {
  const h = uiHarness({ story: { ready: true, reason: 'Business confirmed; same saved MP4.' },
    post: () => response({ job: job({ platform: 'instagram', companionStoryApproved: true }) }) });
  t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.requests.filter(item => item.url.includes('?check=story')).length, 1);
  assert.ok(h.requests.every(item => item.method === 'GET'));
  assert.equal(h.control('Also publish one matching Story', 'input').props.checked, false);
  assert.equal(h.confirmation(), undefined);
  assert.equal(h.button('Post to Instagram').props.disabled, false);
  const summary = () => nodes(h.form()).find(node => node.props['data-posting-summary']);
  assert.match(text(summary()), /Public.*Reel only/);
  assert.match(h.text, /Post approves this video, posting text and required rights/);
  const postingDetails = nodes(h.form()).find(node => node.props['data-posting-details']);
  assert.equal(h.control('Also publish one matching Story', 'input', postingDetails), undefined, 'Story choice is visible outside the closed details');
  h.change(h.control('Also publish one matching Story', 'input'), true); await h.flush();
  assert.match(text(summary()), /Public.*Reel \+ matching Story/);
  h.change(h.control('Also publish one matching Story', 'input'), false); await h.flush();
  assert.match(text(summary()), /Public.*Reel only/);
  assert.equal(h.posts.length, 0, 'Changing the Story choice never starts an upload');
  h.change(h.control('Also publish one matching Story', 'input'), true);
  await h.flush();
  h.submit(); await h.flush();
  assert.equal(h.posts.length, 1);
  assert.equal(JSON.parse(h.posts[0].body).companionStory, true);
  assert.equal(JSON.parse(h.posts[0].body).action, 'create');
});

test('Business confirmation only saves type evidence and still requires a separate final publish approval', async t => {
  const h = uiHarness({ story: { ready: false, requiresBusinessConfirmation: true, reason: 'Confirm Business type.' },
    post: () => response({ story: { ready: true, reason: 'Business confirmation saved.' } }) });
  t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.button('Enable matching Stories').props.disabled, true);
  assert.equal(h.posts.length, 0);
  const details = nodes(h.tree).find(item => item.type === 'details' && text(item).startsWith('Confirm Business account'));
  assert.equal(Boolean(details.props.open), false);
  h.change(h.control('I checked:', 'input'), true); await h.flush();
  h.click('Enable matching Stories'); await h.flush();
  assert.deepEqual(JSON.parse(h.posts[0].body), { action: 'confirm-story-business', connectionRevision: 'revision-instagram', businessAccountConfirmed: true, confirm: true });
  assert.equal(h.posts.length, 1);
  assert.equal(h.confirmation(), undefined);
  assert.equal(h.button('Post to Instagram').props.disabled, false);
  assert.ok(h.form(), 'Setup confirmation does not create a publishing job');
});

test('failed companion continues only its own Story and never creates or repeats the completed Reel', async t => {
  const story = job({ id: 'story-upload', kind: 'story', platform: 'instagram', status: 'FAILED', percent: 0,
    detail: 'Story setup failed; Reel remains posted.', canContinue: true });
  const parent = job({ platform: 'instagram', accountName: '@owned_instagram', companionStoryApproved: true, companionStory: story });
  const h = uiHarness({ jobs: [parent], post: () => response({ job: { ...story, status: 'COMPLETE', percent: 100, canContinue: false, remoteId: '12345' } }) });
  t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.requests.length, 2, 'Saved upload status needs no new Story capability check');
  assert.equal(h.form(), undefined);
  assert.equal(h.intervals.size, 0);
  assert.equal(h.button('Continue saved upload'), undefined);
  assert.equal(h.button('Continue matching Story').props.disabled, true);
  h.change(h.control('Continue only the matching Story.', 'input'), true); await h.flush();
  h.click('Continue matching Story'); await h.flush();
  assert.deepEqual(JSON.parse(h.posts[0].body), { action: 'continue-story', jobId: 'story-upload', confirm: true });
  assert.equal(h.posts.length, 1);
  assert.match(h.text, /Published Story ID: 12345/);
  assert.equal(h.button('Continue matching Story'), undefined);
});

test('completed Reel still polls its active companion using read-only status and stops when both finish', async t => {
  const story = job({ id: 'story-upload', kind: 'story', platform: 'instagram', status: 'PROCESSING', percent: 96 });
  const parent = job({ platform: 'instagram', companionStoryApproved: true, companionStory: story });
  let reads = 0;
  const h = uiHarness({ jobs: [parent], read(request) {
    if (request.url !== '/api/channels' && ++reads > 1) return response({ jobs: [{ ...parent, companionStory: { ...story, status: 'COMPLETE', percent: 100 } }] });
  } });
  t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.intervals.size, 1);
  h.tick(); await h.flush();
  assert.equal(h.intervals.size, 0);
  assert.equal(h.progress('instagram').props['aria-description'], 'Done');
  assert.equal(h.progress('story').props['aria-description'], 'Done');
  assert.match(h.text, /Matching Story · COMPLETE/);
  assert.ok(h.requests.every(item => item.method === 'GET'));
});

const standaloneStoryJob = (extra = {}) => job({ id: 'standalone-story', kind: 'story', standaloneStory: true,
  platform: 'instagram', accountName: '@owned_instagram', detail: 'Saved standalone Story status.', ...extra });

test('Story-only opening is inert and reads account, saved jobs and capability without Reel posting choices', async t => {
  const h = uiHarness({file:sampleFile({source:{kind:'pexels'},quality:{audio:'local-music-replaced',hashtags:[],captions:[]}}),
    story:{ready:true,reason:'Confirmed Business account; saved MP4 eligible.'}});t.after(()=>h.unmount());
  await h.flush();assert.equal(h.requests.length,0);
  h.choose('Post Story only');await h.flush();
  assert.equal(h.requests.length,3);
  assert.ok(h.requests.some(request=>request.url==='/api/channels'));
  assert.ok(h.requests.some(request=>request.url===h.endpoint));
  assert.equal(h.requests.filter(request=>request.url.includes('?check=story&')).length,1);
  assert.ok(h.requests.every(request=>request.method==='GET'));
  assert.equal(h.requests.some(request=>/[?]check=(posting-defaults|audio|location)/.test(request.url)),false);
  for(const [label,type] of [['Caption and hashtags','textarea'],['Instagram usernames','input'],['Use Instagram music','input'],['Place name or Facebook location Page ID','input'],['Also publish one matching Story','input']]) assert.equal(h.control(label,type),undefined);
  assert.equal(h.confirmation(),undefined);assert.equal(h.button('Post Story only').props.disabled,false);
  assert.match(h.text,/Destination: @owned_instagram/);assert.match(h.text,/Public Story only.*saved soundtrack/);assert.match(h.text,/Post approves this reviewed video and the required rights/);
  assert.equal(h.posts.length,0);
});

test('an eligible Story-only final Post is explicit approval and sends no Reel configuration', async t => {
  let saved;
  const h=uiHarness({story:{ready:true,reason:'Confirmed Business account; saved MP4 eligible.'},post(request){saved=JSON.parse(request.body);return response({job:standaloneStoryJob({status:'QUEUED',percent:0})});}});t.after(()=>h.unmount());
  h.choose('Post Story only');await h.flush();assert.equal(h.posts.length,0);
  assert.equal(h.confirmation(),undefined);assert.equal(h.button('Post Story only').props.disabled,false);
  h.submit();await h.flush();
  assert.deepEqual(saved,{action:'create-story',confirm:true,connectionRevision:'revision-instagram'});
  assert.equal(h.posts.length,1);assert.equal(h.form(),undefined);assert.match(h.text,/Saved standalone Story status/);
});

test('two synchronous Story-only submissions create one request and disable editing while it is pending', async t => {
  const waiting=deferred();const h=uiHarness({story:{ready:true,reason:'Confirmed Business account.'},post(){return waiting.promise;}});t.after(()=>h.unmount());
  h.choose('Post Story only');await h.flush();const form=h.form();
  h.submit(form);h.submit(form);h.render();assert.equal(h.posts.length,1);
  assert.deepEqual(JSON.parse(h.posts[0].body),{action:'create-story',confirm:true,connectionRevision:'revision-instagram'});
  assert.equal(h.confirmation(),undefined);assert.equal(h.button('Post to Instagram').props.disabled,true);assert.equal(h.button('Post Story only').props.disabled,true);
  waiting.resolve(response({job:standaloneStoryJob({status:'QUEUED',percent:0})}));await h.flush();assert.equal(h.posts.length,1);
});

test('unverified Business type, unavailable Story media and missing upload permission block Story-only creation', async t => {
  for(const fixture of [
    {story:{ready:false,requiresBusinessConfirmation:true,reason:'Confirm the Instagram Business account type before posting Stories.'}},
    {story:{ready:false,reason:'The saved video exceeds the Story duration limit.'}},
    {channels:[channel('instagram',{publishReady:false,publishReason:'Instagram publishing permission is unavailable.'})]},
  ]) {
    const h=uiHarness(fixture);t.after(()=>h.unmount());h.choose('Post Story only');await h.flush();
    const approval=h.confirmation();if(approval&&!approval.props.disabled){h.change(approval,true);h.render();}
    assert.equal(h.button('Post Story only').props.disabled,true);
    if(h.form()){h.submit();await h.flush();}assert.equal(h.posts.length,0);
    assert.match(h.text,fixture.story?.requiresBusinessConfirmation?/Confirm the Instagram Business account type/:fixture.story?/exceeds the Story duration limit/:/publishing permission is unavailable/);
  }
});

test('a failed or completed saved Reel does not prevent a separately approved Story-only upload', async t => {
  for(const status of ['FAILED','COMPLETE']) {
    let saved;const h=uiHarness({jobs:[job({platform:'instagram',status,canContinue:status==='FAILED',detail:'Existing Reel status.'})],
      story:{ready:true,reason:'Confirmed Business account; saved MP4 eligible.'},post(request){saved=JSON.parse(request.body);return response({job:standaloneStoryJob({status:'QUEUED',percent:0})});}});t.after(()=>h.unmount());
    h.choose('Post Story only');await h.flush();assert.ok(h.form(),status);assert.equal(h.confirmation(),undefined);
    assert.equal(h.requests.filter(request=>request.url.includes('?check=story&')).length,1,status);
    h.submit();await h.flush();
    assert.deepEqual(saved,{action:'create-story',confirm:true,connectionRevision:'revision-instagram'});assert.equal(h.posts.length,1,status);
    assert.equal(JSON.parse(h.posts[0].body).jobId,undefined,'Creating a standalone Story never continues the saved Reel');
  }
});

test('a completed standalone Story shows saved status and its ID without a duplicate form or invented link', async t => {
  const h=uiHarness({jobs:[standaloneStoryJob({remoteId:'12345',detail:'Standalone Story published.'})]});t.after(()=>h.unmount());
  h.choose('Post Story only');await h.flush();assert.equal(h.form(),undefined);assert.equal(h.button('Confirm Story only'),undefined);
  assert.match(h.text,/Standalone Story published/);assert.match(h.text,/Published Story ID: 12345/);
  assert.equal(nodes(h.tree).some(node=>node.type==='a'&&typeof node.props.href==='string'&&node.props.href.includes('/stories/')),false);
  assert.equal(h.button('Continue saved upload'),undefined);assert.equal(h.posts.length,0);
  assert.equal(h.requests.some(request=>/[?]check=(posting-defaults|audio|location)/.test(request.url)),false);
});

test('a failed standalone Story requires its own explicit confirmation and continues only the saved Story', async t => {
  const saved=standaloneStoryJob({status:'FAILED',percent:0,canContinue:true,detail:'Retry the saved standalone Story.'});
  const h=uiHarness({jobs:[saved],post(){return response({job:{...saved,status:'COMPLETE',percent:100,canContinue:false,remoteId:'12345'}});}});t.after(()=>h.unmount());
  h.choose('Post Story only');await h.flush();assert.equal(h.form(),undefined);assert.equal(h.posts.length,0);
  const checkbox=nodes(h.tree).find(node=>node.type==='label'&&/Continue.*Story/.test(text(node)));
  const approval=checkbox&&nodes(checkbox).find(node=>node.type==='input');assert.ok(approval);assert.equal(approval.props.checked,false);
  const continuation=nodes(h.tree).find(node=>node.type==='button'&&/Continue.*Story/.test(text(node)));assert.ok(continuation);assert.equal(continuation.props.disabled,true);
  h.change(approval,true);h.render();h.click(text(continuation));await h.flush();
  assert.deepEqual(JSON.parse(h.posts[0].body),{action:'continue-story',jobId:'standalone-story',confirm:true});assert.equal(h.posts.length,1);
  assert.match(h.text,/Published Story ID: 12345/);assert.equal(h.form(),undefined);
});

test('Story-only mode shows an existing matching companion instead of creating a duplicate Story', async t => {
  for(const status of ['COMPLETE','FAILED']) {
    const story=job({id:'matching-story',kind:'story',platform:'instagram',status,percent:status==='COMPLETE'?100:0,canContinue:status==='FAILED',
      detail:'Existing matching Story status.',...(status==='COMPLETE'?{remoteId:'98765'}:{})});
    const h=uiHarness({jobs:[job({platform:'instagram',companionStoryApproved:true,companionStory:story})],
      post(){return response({job:{...story,status:'COMPLETE',percent:100,canContinue:false,remoteId:'98765'}});}});t.after(()=>h.unmount());
    h.choose('Post Story only');await h.flush();assert.equal(h.form(),undefined);assert.equal(h.button('Confirm Story only'),undefined);
    assert.match(h.text,/Existing matching Story status/);assert.equal(h.posts.length,0);
    if(status==='FAILED') {
      const checkbox=nodes(h.tree).find(node=>node.type==='label'&&/Continue.*Story/.test(text(node)));
      const approval=checkbox&&nodes(checkbox).find(node=>node.type==='input');assert.ok(approval);assert.equal(approval.props.checked,false);
      const continuation=nodes(h.tree).find(node=>node.type==='button'&&/Continue.*Story/.test(text(node)));assert.ok(continuation);assert.equal(continuation.props.disabled,true);
      h.change(approval,true);h.render();h.click(text(continuation));await h.flush();
      assert.deepEqual(JSON.parse(h.posts[0].body),{action:'continue-story',jobId:'matching-story',confirm:true});assert.equal(h.posts.length,1);
    } else assert.match(h.text,/Published Story ID: 98765/);
  }
});

test('an untouched matching Story can become Story only only with fresh approval of the same saved job', async t => {
  const waiting = deferred();
  const child = job({ id: 'matching-story', kind: 'story', platform: 'instagram', accountName: '@owned_instagram', status: 'QUEUED', percent: 0, canMakeStandalone: true, detail: 'The Reel failed before this matching Story was sent.' });
  const h = uiHarness({ jobs: [job({ platform: 'instagram', status: 'FAILED', companionStoryApproved: true, companionStory: child })], story: { ready: true, reason: 'Confirmed Business account; saved MP4 eligible.' }, post() { return waiting.promise; } }); t.after(() => h.unmount());
  h.choose('Post Story only'); await h.flush();
  assert.equal(h.confirmation().props.checked, false); assert.equal(h.button('Confirm Story only').props.disabled, true);
  assert.match(h.text, /independently of the failed Reel/); assert.match(h.text, /private history/);
  h.submit(); await h.flush(); assert.equal(h.posts.length, 0);
  h.change(h.confirmation(), true); h.render(); const form = h.form(); h.submit(form); h.submit(form); h.render();
  assert.equal(h.posts.length, 1); assert.deepEqual(JSON.parse(h.posts[0].body), { action: 'create-story', jobId: 'matching-story', confirm: true, connectionRevision: 'revision-instagram' });
  waiting.resolve(response({ job: standaloneStoryJob({ id: 'matching-story', status: 'QUEUED', percent: 0 }) })); await h.flush();
  assert.equal(h.form(), undefined); assert.equal(h.posts.length, 1);
  h.choose('Post to Instagram'); await h.flush(); assert.equal(h.confirmation(), undefined, 'The original saved Reel is never automatically dispatched');
});

test('switching between Story-only, Reel and YouTube never approves or submits an upload', async t => {
  const h=uiHarness({story:{ready:true,reason:'Confirmed Business account; saved MP4 eligible.'}});t.after(()=>h.unmount());
  h.choose('Post Story only');await h.flush();assert.equal(h.confirmation(),undefined);
  h.choose('Post to Instagram');await h.flush();assert.equal(h.confirmation(),undefined);assert.ok(h.control('Caption and hashtags','textarea'));
  assert.equal(h.button('Post to Instagram').props.disabled,false);
  h.choose('Post Story only');await h.flush();assert.equal(h.confirmation(),undefined);assert.equal(h.control('Caption and hashtags','textarea'),undefined);
  assert.equal(h.button('Post Story only').props.disabled,false);
  h.choose('Upload to YouTube');await h.flush();assert.equal(h.confirmation(),undefined);assert.equal(h.button('Confirm Story only'),undefined);
  assert.equal(h.button('Post to YouTube').props.disabled,false);assert.equal(h.posts.length,0);
});

test('everyday Story prompts are collapsed, grounded in the saved clip and never trigger generation or publication', async t => {
  const h = uiHarness({ file: sampleFile({ title: 'A coastal sunrise', quality: { postCopy: 'Calm light.', hashtags: [], captions: [],
    postingAnalysis: { status: 'COMPLETE', observations: ['Waves reflecting orange light'] } } }) });
  t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  const details = nodes(h.tree).find(item => item.type === 'details' && text(item).startsWith('Everyday Story ideas'));
  assert.ok(details); assert.equal(Boolean(details.props.open), false);
  assert.equal(nodes(details).filter(item => item.type === 'li').length, 3);
  assert.match(text(details), /Waves reflecting orange light/);
  assert.match(text(details), /not automatically uploaded/);
  assert.equal(h.posts.length, 0);
  assert.ok(h.requests.every(item => item.method === 'GET'));
});

const audioResult = (extra = {}) => ({ audio_id: '587784541076604', title: 'Calm track', display_artist: 'Fixture artist',
  recommendation: { rank: 1, kind: 'english-vocal', reason: 'Reflective English vocals fit the quiet scenery.' }, ...extra });
test('automatic Reel tagging has no manual controls and sends only server-selected tagging policy', async t => {
  let saved; const h = uiHarness({ file: sampleFile({ title: 'Swiss mountain scenery' }), post(request) { saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram', automaticTags: true, userTags: ['nature'] }) }); } }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  const details = nodes(h.tree).find(node => node.type === 'details' && text(node).startsWith('Tag people / pages · optional'));
  assert.equal(details, undefined); assert.equal(h.control('Instagram usernames', 'input'), undefined);
  assert.match(h.text, /Automatic Reel tags · @/); assert.match(h.text, /If Meta rejects optional tags, publish without them/);
  assert.equal(h.confirmation(), undefined); assert.equal(h.posts.length, 0);
  h.submit(); await h.flush();
  assert.equal(saved.automaticTags, true); assert.equal(saved.userTags, undefined); assert.equal(h.posts.length, 1);
  assert.match(h.text, /Tags sent to Instagram: @nature/);
});

test('automatic tag policy is Instagram-only and no manual tag entry appears on either platform', async t => {
  let saved; const h = uiHarness({ post(request) { saved = JSON.parse(request.body); return response({ job: job() }); } }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.control('Instagram usernames', 'input'), undefined); assert.equal(h.posts.length, 0);
  h.choose('Upload to YouTube'); await h.flush(); assert.equal(h.control('Instagram usernames', 'input'), undefined);
  h.choose('Post to Instagram'); await h.flush(); assert.equal(h.control('Instagram usernames', 'input'), undefined);
  h.choose('Upload to YouTube'); await h.flush(); h.submit(); await h.flush();
  assert.equal(saved.userTags, undefined, 'Instagram tags never leak to YouTube');
  assert.equal(saved.automaticTags, undefined);
});

test('an untagged Reel omits the optional parameter and continued uploads use only the saved job', async t => {
  let saved; const h = uiHarness({ post(request) { saved = JSON.parse(request.body); return response({ job: job({platform:'instagram'}) }); } }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush(); h.submit(); await h.flush(); assert.equal(saved.userTags,undefined); assert.equal(saved.automaticTags,true);
  const continued = uiHarness({ jobs:[job({platform:'instagram',status:'NEEDS_CHECK',canContinue:true,userTags:['saved.person']})], post() { return response({job:job({platform:'instagram'})}); } }); t.after(() => continued.unmount());
  continued.choose('Post to Instagram'); await continued.flush(); assert.match(continued.text,/Requested Reel tags: @saved.person/);
  assert.equal(continued.control('Instagram usernames','input'),undefined);
  continued.change(continued.control('Continue this saved upload','input'),true); continued.render(); continued.click('Continue saved upload'); await continued.flush();
  assert.deepEqual(JSON.parse(continued.posts[0].body),{action:'continue',jobId:'saved-upload',confirm:true});
});

const footageFile = (audio = 'local-music-replaced') => sampleFile({
  source: { kind: 'pexels', filename: 'saved-stock.mp4' }, quality: { audio, hashtags: [], captions: [] },
});
const automaticMusicPanel = h => nodes(h.tree).find(node => node.type === 'section' && node.props['aria-label'] === 'Automatic Reel music');

test('new timing-matched reels retain their reviewed music through Reel and companion Story without a catalogue replacement', async t => {
  const file=footageFile();
  file.quality.musicRecording={trackId:'old-saga',title:'Old Saga',timing:'onset-v1'};
  let saved;
  const h=uiHarness({file,story:{ready:true,reason:'Saved MP4 is eligible.'},audio:[audioResult()],
    post(request){saved=JSON.parse(request.body);return response({job:job({platform:'instagram'})});}});
  t.after(()=>h.unmount());h.choose('Post to Instagram');await h.flush();
  assert.match(text(automaticMusicPanel(h)),/matched instrumental · Old Saga/);
  assert.match(text(automaticMusicPanel(h)),/preview, Instagram Reel and matching Story keep this same soundtrack/);
  assert.equal(h.requests.some(request=>request.url.includes('check=audio')),false);
  assert.equal(h.button('Post to Instagram').props.disabled,false);
  h.change(h.control('Also publish one matching Story', 'input'), true); await h.flush();
  h.submit();await h.flush();
  assert.equal(saved.audio,undefined);assert.equal(saved.companionStory,true);assert.equal(h.posts.length,1);
});

test('a manually trimmed recorded soundtrack is retained without claiming a measured opening attack or replacing the owner edit', async t => {
  const file=footageFile();file.editedFrom='original-reel';
  file.quality.musicRecording={trackId:'old-saga',title:'Old Saga'};
  const h=uiHarness({file,audio:[audioResult()]});t.after(()=>h.unmount());
  h.choose('Post to Instagram');await h.flush();
  assert.match(text(automaticMusicPanel(h)),/edited instrumental · Old Saga/);
  assert.doesNotMatch(text(automaticMusicPanel(h)),/matched instrumental/);
  assert.equal(h.requests.some(request=>request.url.includes('check=audio')),false);
  assert.equal(h.button('Post to Instagram').props.disabled,false);
});

test('quiet ambient recordings keep their reviewed sound even when no timing grid is available', async t => {
  const file=footageFile();
  file.quality.musicRecording={trackId:'quiet-vaporware',title:'Calm Piano 1: Vaporware',style:'quiet-instrumental'};
  const h=uiHarness({file,audio:[audioResult()]});t.after(()=>h.unmount());
  h.choose('Post to Instagram');await h.flush();
  assert.match(text(automaticMusicPanel(h)),/quiet instrumental · Calm Piano 1: Vaporware/);
  assert.equal(h.requests.some(request=>request.url.includes('check=audio')),false);
  assert.equal(h.button('Post to Instagram').props.disabled,false);
});

function assertNoManualMusicControls(h) {
  for (const label of ['Use Instagram music', 'Keep saved video audio', 'Track or artist', 'Instagram track volume (%)', 'Saved video volume (%)']) {
    assert.equal(h.control(label, 'input'), undefined, label);
  }
  assert.equal(h.button('Find Instagram audio'), undefined);
  assert.equal(nodes(automaticMusicPanel(h)).some(node => node.type === 'button' || node.type === 'input'), false,
    'Automatic music has no manual selection, search or volume controls');
  assert.equal(nodes(h.tree).some(node => node.type === 'audio'), false, 'Catalog audio is never downloaded or autoplayed');
}

test('narration and song reviews preserve their saved MP4 audio without a manual music panel or catalog lookup', async t => {
  for (const creationType of ['children-story', 'children-song']) {
    let saved;
    const h = uiHarness({ file: sampleFile({ source: { kind: 'local' }, audience: 'kids-3-6',
      delivery: { creationType }, quality: { audio: 'local-narration-music', hashtags: [], captions: [] } }),
      audio: [audioResult()], post(request) { saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram' }) }); } });
    t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
    assertNoManualMusicControls(h);
    assert.equal(h.requests.some(request => request.url.includes('?check=audio')), false);
    assert.equal(h.confirmation(), undefined); assert.equal(h.posts.length, 0);
    h.submit(); await h.flush();
    assert.equal(saved.audio, undefined); assert.equal(h.posts.length, 1);
  }
});

test('automatic music presents one eligible track with fixed volumes only after final approval', async t => {
  let saved;
  const h = uiHarness({ file: footageFile(), audio: [audioResult({ preview_url: 'https://www.instagram.com/reels/audio/587784541076604/?tracking=x' })],
    post(request) { saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram',
      audio: { ...saved.audio, title: 'Calm track', display_artist: 'Fixture artist' } }) }); } });
  t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
  const panel = automaticMusicPanel(h); assert.ok(panel); assertNoManualMusicControls(h);
  assert.match(text(panel), /Calm track/); assert.match(text(panel), /Fixture artist/);
  assert.equal(h.requests.filter(request => request.url === h.endpoint + '?check=audio-recommendations&connectionRevision=revision-instagram&music=english-and-instrumental').length, 1);
  assert.equal(h.requests.some(request => request.url.includes('?check=audio&q=')), false);
  assert.equal(h.confirmation(), undefined); assert.equal(h.posts.length, 0);
  h.submit(); await h.flush();
  assert.deepEqual(saved.audio, { audio_id: '587784541076604', audio_volume: 100, video_volume: 1 });
  assert.equal(h.posts.length, 1); assert.match(h.text, /Approved Instagram audio: Calm track/);
});

test('a changed output revision clears selected music and approval and cannot borrow a retained submit handler', async t => {
  let saved;
  const h = uiHarness({ file: footageFile(), audio: [audioResult()],
    post(request) { saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram' }) }); } });
  t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
  const oldForm = h.form();
  h.updateFile({ ...h.file, updatedAt: '2026-10-11T01:00:00Z',
    outputs: { ...h.file.outputs, instagram: { ...h.file.outputs.instagram, duration: 18 } } }); await h.flush();
  assert.equal(h.confirmation(), undefined);
  assert.doesNotMatch(text(automaticMusicPanel(h)), /Calm track/);
  h.submit(oldForm); h.submit(); await h.flush(); assert.equal(h.posts.length, 0);
  h.click('Check status'); await h.flush(); assert.match(text(automaticMusicPanel(h)), /Calm track/);
  assert.equal(h.confirmation(), undefined);
  h.submit(oldForm); await h.flush(); assert.equal(h.posts.length, 0);
  h.submit(); await h.flush(); assert.equal(saved.audio.audio_id, '587784541076604'); assert.equal(h.posts.length, 1);
});

test('changing output during automatic lookup aborts and ignores the old recommendation', async t => {
  const waiting = deferred();
  const h = uiHarness({ file: footageFile(), read(request) { if (request.url.includes('?check=audio-recommendations')) return waiting.promise; } });
  t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
  const search = h.requests.find(request => request.url.includes('?check=audio-recommendations'));
  assert.ok(search);
  h.updateFile({ ...h.file, updatedAt: '2026-10-11T02:00:00Z',
    outputs: { ...h.file.outputs, instagram: { ...h.file.outputs.instagram, filename: 'changed-output.mp4' } } }); await h.flush();
  assert.equal(search.signal.aborted, true);
  waiting.resolve(response({ audio: [audioResult({ title: 'Stale output track' })], recommendation: recommendationResult({ reason: 'Stale output visual evidence.' }) })); await h.flush();
  assert.doesNotMatch(h.text, /Stale output track|Stale output visual evidence/);
  assert.equal(h.confirmation(), undefined); assert.equal(h.posts.length, 0);
});

test('automatic music blocks Post during lookup and final Post uses the settled choice', async t => {
  let saved; const waiting = deferred();
  const h = uiHarness({ file: footageFile(), read(request) { if (request.url.includes('?check=audio-recommendations')) return waiting.promise; },
    post(request) { saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram' }) }); } });
  t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
  assert.ok(automaticMusicPanel(h)); assert.match(text(automaticMusicPanel(h)), /Choosing Instagram music for this video/); assertNoManualMusicControls(h);
  assert.equal(h.confirmation(), undefined);
  assert.equal(h.button('Post to Instagram').props.disabled, true); h.submit(); await h.flush(); assert.equal(h.posts.length, 0);
  waiting.resolve(response({ audio: [audioResult()], recommendation: recommendationResult() })); await h.flush();
  assert.match(text(automaticMusicPanel(h)), /Calm track/);
  assert.equal(h.confirmation(), undefined); assert.equal(h.posts.length, 0);
  h.submit(); await h.flush();
  assert.deepEqual(saved.audio, { audio_id: '587784541076604', audio_volume: 100, video_volume: 1 }); assert.equal(h.posts.length, 1);
});

test('changing the Reel music language aborts a stale lookup and retains the new preference on status refresh', async t => {
  const pendingHindi = deferred();
  const h = uiHarness({ file: footageFile('no-audio'), read(request) {
    if (!request.url.includes('?check=audio-recommendations')) return;
    const preference = new URL(request.url, 'http://localhost:3000').searchParams.get('music');
    if (preference === 'hindi-and-instrumental') return pendingHindi.promise;
    if (preference === 'instrumental-only') return response({ audio: [
      audioResult({ title: 'Ineligible Hindi vocals', recommendation: { rank: 1, kind: 'hindi-vocal', reason: 'Vocal track.' } }),
      audioResult({ audio_id: '123', title: 'Chosen instrumental', recommendation: { rank: 2, kind: 'instrumental', reason: 'Instrumental fits the Reel.' } }),
    ], recommendation: recommendationResult({ preference }) });
    return response({ audio: [audioResult({ title: 'Old English choice' })], recommendation: recommendationResult() });
  }, post(request) {
    assert.equal(JSON.parse(request.body).audio.audio_id, '123');
    return response({ job: job({ platform: 'instagram' }) });
  } });
  t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  const oldForm = h.form();
  assert.equal(h.control('Reel music', 'select').props.value, 'english-and-instrumental');
  assert.doesNotMatch(text(h.control('Reel music', 'select')), /Saved soundtrack/);
  h.change(h.control('Reel music', 'select'), 'hindi-and-instrumental'); await h.flush();
  assert.equal(h.button('Post to Instagram').props.disabled, true);
  assert.doesNotMatch(h.text, /Old English choice/);
  h.submit(oldForm);
  const first = h.requests.find(request => request.url.includes('music=hindi-and-instrumental'));
  assert.ok(first);
  h.change(h.control('Reel music', 'select'), 'instrumental-only'); await h.flush();
  assert.equal(first.signal.aborted, true);
  pendingHindi.resolve(response({ audio: [audioResult({ title: 'Late Hindi choice', recommendation: { rank: 1, kind: 'hindi-vocal', reason: 'Hindi fits.' } })], recommendation: recommendationResult({ preference: 'hindi-and-instrumental' }) }));
  await h.flush();
  assert.match(h.text, /Chosen instrumental/);
  assert.doesNotMatch(h.text, /Late Hindi choice|Ineligible Hindi vocals/);
  assert.equal(h.posts.length, 0);
  h.click('Check status'); await h.flush();
  assert.equal(h.control('Reel music', 'select').props.value, 'instrumental-only');
  assert.equal(h.requests.filter(request => request.url.includes('music=instrumental-only')).length, 2);
  h.submit(); await h.flush();
  assert.equal(h.posts.length, 1);
});

test('a matched soundtrack is selected by default and remains usable after cancelling an explicit language lookup', async t => {
  const file = footageFile();
  file.quality.musicRecording = { trackId: 'old-saga', title: 'Old Saga', timing: 'onset-v1' };
  const waiting = deferred();
  const h = uiHarness({ file, read(request) {
    if (request.url.includes('?check=audio-recommendations')) return waiting.promise;
  }, post(request) {
    assert.equal(JSON.parse(request.body).audio, undefined);
    return response({ job: job({ platform: 'instagram' }) });
  } });
  t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.control('Reel music', 'select').props.value, 'saved');
  assert.equal(h.requests.some(request => request.url.includes('?check=audio')), false);
  h.change(h.control('Reel music', 'select'), 'hindi-and-instrumental'); await h.flush();
  const request = h.requests.find(item => item.url.includes('music=hindi-and-instrumental'));
  assert.ok(request);
  assert.equal(h.button('Post to Instagram').props.disabled, true);
  h.change(h.control('Reel music', 'select'), 'saved'); await h.flush();
  assert.equal(request.signal.aborted, true);
  waiting.resolve(response({ audio: [audioResult({ title: 'Ignored recommendation' })], recommendation: recommendationResult({ preference: 'hindi-and-instrumental' }) }));
  await h.flush();
  assert.doesNotMatch(h.text, /Ignored recommendation/);
  assert.match(h.text, /matched instrumental · Old Saga/);
  h.submit(); await h.flush();
  assert.equal(h.posts.length, 1);
});

test('detected speech keeps the finished audio even when saved metadata describes a matched soundtrack', async t => {
  const file = footageFile();
  file.quality.musicRecording = { trackId: 'old-saga', title: 'Old Saga', timing: 'onset-v1' };
  file.quality.subtitles = { decision: 'speech', reason: 'Spoken narration.' };
  const h = uiHarness({ file, post(request) {
    assert.equal(JSON.parse(request.body).audio, undefined);
    return response({ job: job({ platform: 'instagram' }) });
  } });
  t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.control('Reel music', 'select'), undefined);
  assert.equal(h.requests.some(request => request.url.includes('?check=audio')), false);
  h.submit(); await h.flush();
  assert.equal(h.posts.length, 1);
});

test('automatic music selects the lowest validated recommendation rank rather than catalog order', async t => {
  let saved;
  const h = uiHarness({ file: footageFile(), audio: [
    audioResult({ audio_id: '10', title: 'Invalid first choice', recommendation: { rank: 0, kind: 'english-vocal', reason: 'Invalid rank evidence.' } }),
    audioResult({ audio_id: '30', title: 'Third choice', recommendation: { rank: 3, kind: 'instrumental', reason: 'Third-ranked instrumental fit.' } }),
    audioResult({ audio_id: '20', title: 'Second choice', recommendation: { rank: 2, kind: 'english-vocal', reason: 'Second-ranked vocal fit.' } }),
    audioResult({ audio_id: '1', title: 'First choice' }),
  ], post(request) { saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram' }) }); } });
  t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
  assert.match(text(automaticMusicPanel(h)), /First choice/); assert.doesNotMatch(text(automaticMusicPanel(h)), /Invalid first choice|Second choice|Third choice/);
  assertNoManualMusicControls(h); assert.equal(h.confirmation(), undefined); assert.equal(h.posts.length, 0);
  h.submit(); await h.flush();
  assert.deepEqual(saved.audio, { audio_id: '1', audio_volume: 100, video_volume: 1 });
});

test('unavailable or unverified automatic music explicitly retains only verified saved audio before final approval', async t => {
  for (const audio of ['natural-audio-preserved', 'local-music-replaced']) for (const fixture of [
    { name: 'no visual evidence', result: response({ audio: [], reason: 'No usable visual evidence is saved for this footage.' }), reason: /No usable visual evidence/ },
    { name: 'no eligible catalog track', result: response({ audio: [], recommendation: recommendationResult() }) },
    { name: 'missing summary', result: response({ audio: [audioResult()], recommendation: null }) },
    { name: 'invalid summary', result: response({ audio: [audioResult()], recommendation: recommendationResult({ basis: 'whole-video' }) }) },
    { name: 'invalid track', result: response({ audio: [audioResult({ audio_id: 'invalid' })], recommendation: recommendationResult() }) },
    { name: 'provider lookup failure', result: response({ error: 'Instagram catalog lookup is unavailable.' }, 503), reason: /Instagram catalog lookup is unavailable/ },
    { name: 'network failure', reject: true, reason: /Could not check Instagram audio/ },
  ]) {
    let saved;
    const h = uiHarness({ file: footageFile(audio),
      read(request) { if (request.url.includes('?check=audio-recommendations')) return fixture.reject ? Promise.reject(new Error('Mock catalog connection failed.')) : fixture.result; },
      post(request) { saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram' }) }); } });
    t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
    assertNoManualMusicControls(h); assert.doesNotMatch(text(automaticMusicPanel(h)), /Calm track/);
    assert.match(h.text, /Keeping the saved video audio; no Instagram track will be added\./, fixture.name);
    if (fixture.reason) assert.match(h.text, fixture.reason);
    assert.equal(h.confirmation(), undefined); assert.equal(h.posts.length, 0);
    assert.equal(h.button('Post to Instagram').props.disabled, false, fixture.name);
    h.submit(); await h.flush(); assert.equal(saved.audio, undefined, fixture.name); assert.equal(h.posts.length, 1);
  }
});

test('footage with missing or unverified saved audio cannot publish after automatic music fails', async t => {
  for (const audio of ['no-audio', 'needs-review']) for (const failure of [
    response({ audio: [], reason: 'No usable visual evidence is saved for this footage.' }),
    response({ audio: [], recommendation: recommendationResult() }),
    response({ error: 'Instagram catalog lookup is unavailable.' }, 503),
  ]) {
    const h = uiHarness({ file: footageFile(audio), read(request) { if (request.url.includes('?check=audio-recommendations')) return failure; } });
    t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
    assertNoManualMusicControls(h); assert.doesNotMatch(h.text, /Keeping the saved video audio; no Instagram track will be added/);
    assert.match(text(automaticMusicPanel(h)), /no verified usable saved audio/i);
    assert.match(text(automaticMusicPanel(h)), /Publishing is paused until suitable Instagram music is available/);
    assert.equal(h.confirmation(), undefined);
    assert.equal(h.button('Post to Instagram').props.disabled, true); h.submit(); await h.flush(); assert.equal(h.posts.length, 0);
  }
});

test('eligible Instagram music can supply a final-approved Reel even when its saved audio is missing or unverified', async t => {
  for (const audio of ['no-audio', 'needs-review']) {
    let saved;
    const h = uiHarness({ file: footageFile(audio), audio: [audioResult()],
      post(request) { saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram' }) }); } });
    t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
    assert.match(text(automaticMusicPanel(h)), /Calm track/); assert.equal(h.confirmation(), undefined);
    assert.equal(h.posts.length, 0); h.submit(); await h.flush();
    assert.deepEqual(saved.audio, { audio_id: '587784541076604', audio_volume: 100, video_volume: 1 });
  }
});

test('saved uploads, narration, unavailable accounts, Story-only and YouTube never auto-search music', async t => {
  for (const options of [
    { file: sampleFile({ source: { kind: 'pexels' }, quality: { audio: 'local-narration-music', hashtags: [], captions: [] } }) },
    ...['COMPLETE', 'FAILED', 'NEEDS_CHECK', 'UPLOADING'].map(status => ({ file: footageFile(),
      jobs: [job({ platform: 'instagram', status, percent: status === 'COMPLETE' ? 100 : 0, canContinue: status === 'FAILED' || status === 'NEEDS_CHECK',
        audio: { audio_id: '587784541076604', audio_volume: 70, video_volume: 10, title: 'Saved approved track', display_artist: 'Saved artist' } })] })),
    { file: footageFile(), channels: [channel('instagram', { publishReady: false })] },
    { file: footageFile(), opening: 'Upload to YouTube' },
    { file: footageFile(), opening: 'Post Story only', story: { ready: true, reason: 'Saved MP4 is eligible.' } },
  ]) {
    const savedJobs = JSON.stringify(options.jobs);
    const h = uiHarness(options); t.after(() => h.unmount()); h.choose(options.opening || 'Post to Instagram'); await h.flush();
    assert.equal(h.requests.some(request => request.url.includes('?check=audio')), false); assert.equal(h.posts.length, 0);
    assertNoManualMusicControls(h); assert.equal(JSON.stringify(options.jobs), savedJobs, 'Opening never changes approved saved jobs');
    if (options.jobs) assert.match(h.text, /Approved Instagram audio: Saved approved track · Saved artist · track volume 70% · saved video volume 10%/);
  }
});

test('Check status refreshes automatic music and blocks Post while the new result is pending', async t => {
  let checks = 0, saved; const waiting = deferred();
  const h = uiHarness({ file: footageFile(), read(request) {
    if (request.url.includes('?check=audio-recommendations')) return ++checks === 1
      ? response({ audio: [audioResult({ title: 'First automatic track' })], recommendation: recommendationResult() }) : waiting.promise;
  }, post(request) { saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram' }) }); } });
  t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
  h.click('Check status'); await h.flush();
  assert.equal(checks, 2); assert.equal(h.confirmation(), undefined); assert.equal(h.button('Post to Instagram').props.disabled, true);
  assert.doesNotMatch(text(automaticMusicPanel(h)), /First automatic track/); h.submit(); await h.flush(); assert.equal(h.posts.length, 0);
  waiting.resolve(response({ audio: [audioResult({ audio_id: '123456', title: 'Fresh automatic track' })], recommendation: recommendationResult() })); await h.flush();
  assert.match(text(automaticMusicPanel(h)), /Fresh automatic track/); assert.equal(h.confirmation(), undefined);
  h.submit(); await h.flush(); assert.equal(saved.audio.audio_id, '123456');
});

test('Check status cannot silently retain an earlier selected track after its recommendation becomes unavailable', async t => {
  let checks = 0, saved;
  const h = uiHarness({ file: footageFile(), read(request) {
    if (request.url.includes('?check=audio-recommendations')) return ++checks === 1
      ? response({ audio: [audioResult()], recommendation: recommendationResult() })
      : response({ audio: [], reason: 'Previously eligible music is now unavailable.' });
  }, post(request) { saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram' }) }); } });
  t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
  h.click('Check status'); await h.flush();
  assert.equal(h.confirmation(), undefined); assert.doesNotMatch(text(automaticMusicPanel(h)), /Calm track/);
  assert.match(h.text, /Previously eligible music is now unavailable/); assert.match(h.text, /Keeping the saved video audio; no Instagram track will be added/);
  assert.equal(h.posts.length, 0);
  h.submit(); await h.flush(); assert.equal(saved.audio, undefined);
});

test('switching from an automatic Reel track to Story-only uses the saved MP4 without sending Reel music', async t => {
  let saved;
  const h = uiHarness({ file: footageFile(), audio: [audioResult()], story: { ready: true, reason: 'Saved MP4 is eligible.' },
    post(request) { saved = JSON.parse(request.body); return response({ job: standaloneStoryJob({ status: 'QUEUED', percent: 0 }) }); } });
  t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
  assert.match(text(automaticMusicPanel(h)), /Calm track/); h.choose('Post Story only'); await h.flush();
  assert.equal(automaticMusicPanel(h), undefined); assert.match(h.text, /saved soundtrack/);
  assert.equal(h.confirmation(), undefined); assert.equal(h.posts.length, 0);
  h.submit(); await h.flush();
  assert.deepEqual(saved, { action: 'create-story', confirm: true, connectionRevision: 'revision-instagram' });
});

test('late Story eligibility updates visible choices but does not publish before the final Post', async t => {
  const waiting = deferred();
  const h = uiHarness({ file: footageFile(), audio: [audioResult()], read(request) { if (request.url.includes('?check=story')) return waiting.promise; } });
  t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.confirmation(), undefined); assert.equal(h.posts.length, 0);
  waiting.resolve(response({ story: { ready: true, reason: 'Fixture Business eligible' } })); await h.flush();
  assert.equal(h.control('Also publish one matching Story', 'input').props.checked, false);
  assert.equal(h.confirmation(), undefined); assert.equal(h.button('Post to Instagram').props.disabled, false); assert.equal(h.posts.length, 0);
});

test('closing, changing Instagram mode or unmounting during music lookup aborts and ignores late results', async t => {
  for (const leave of ['close', 'story', 'unmount']) {
    const waiting = deferred();
    const h = uiHarness({ file: footageFile(), read(request) { if (request.url.includes('?check=audio-recommendations')) return waiting.promise; } });
    t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
    const search = h.requests.find(request => request.url.includes('?check=audio-recommendations')); assert.ok(search);
    if (leave === 'close') h.click('Close'); else if (leave === 'story') h.choose('Post Story only'); else h.unmount();
    await h.flush(); assert.equal(search.signal.aborted, true);
    waiting.resolve(response({ audio: [audioResult({ title: 'Stale automatic track' })], recommendation: recommendationResult({ reason: 'Stale visual evidence.' }) })); await h.flush();
    assert.doesNotMatch(h.text, /Stale automatic track|Stale visual evidence/); assert.equal(h.posts.length, 0);
  }
});

test('automatic music explains its validated visual basis and ignores optional backend diagnostics', async t => {
  for (const basis of ['sampled-frames', 'saved-observations']) {
    const h = uiHarness({ file: footageFile(), audio: [audioResult()], recommendation: recommendationResult({ basis }),
      read(request) { if (request.url.includes('?check=audio-recommendations')) return response({
        audio: [audioResult()], recommendation: recommendationResult({ basis }), diagnostics: { secret: 'Never expose diagnostic payload' },
      }); } });
    t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
    assert.ok(h.deadlines.includes(45000)); assertNoManualMusicControls(h);
    assert.match(text(automaticMusicPanel(h)), /Calm track/);
    assert.match(h.text, /Reflective English vocals fit the quiet scenery/);
    assert.match(h.text, /Based on sampled visual evidence, not listening or beat analysis/);
    assert.match(h.text, /local preview\/download and matching Story keep the saved MP4 audio/);
    assert.match(h.text, /Mood recommendation; current trending status is not verified/);
    assert.doesNotMatch(h.text, /trending audio|Never expose diagnostic payload/);
    assert.equal(h.confirmation(), undefined); assert.ok(h.requests.every(request => request.method === 'GET')); assert.equal(h.posts.length, 0);
  }
});

test('automatic music distinguishes verified Meta trending lookup evidence from a keyword mood recommendation', async t => {
  const discovery={source:'meta-trending',fetchedAt:'2026-10-18T10:20:30.000Z',position:2};
  for(const value of [discovery,{...discovery,source:'keyword-search'},{...discovery,source:'popular'},{...discovery,fetchedAt:'yesterday'}]) {
    const h=uiHarness({file:footageFile(),audio:[audioResult({recommendation:{rank:1,kind:'instrumental',reason:'Calm instrumental fits the sampled scenery.',discovery:value}})]});
    t.after(()=>h.unmount());h.choose('Post to Instagram');await h.flush();
    const panel=automaticMusicPanel(h);
    if(value.source==='meta-trending'&&value.fetchedAt===discovery.fetchedAt) {
      assert.match(text(panel),/Returned by Meta's trending music lookup/);
      const timestamp=nodes(panel).find(node=>node.type==='time');assert.equal(timestamp.props.dateTime,discovery.fetchedAt);
    } else {
      assert.match(text(panel),/Mood recommendation; current trending status is not verified/);
      assert.doesNotMatch(text(panel),/Returned by Meta's trending music lookup/);
    }
    assertNoManualMusicControls(h);assert.equal(h.posts.length,0);
  }
});

test('a newer automatic status lookup wins and an older recommendation cannot change final approval', async t => {
  let checks = 0; const waiting = deferred();
  const h = uiHarness({ file: footageFile(), read(request) {
    if (request.url.includes('?check=audio-recommendations')) return ++checks === 1 ? waiting.promise
      : response({ audio: [audioResult({ title: 'Current automatic track' })], recommendation: recommendationResult() });
  } });
  t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
  const previous = h.requests.find(request => request.url.includes('?check=audio-recommendations')); h.click('Check status'); await h.flush();
  assert.equal(previous.signal.aborted, true); assert.equal(checks, 2);
  assert.match(text(automaticMusicPanel(h)), /Current automatic track/);
  waiting.resolve(response({ audio: [audioResult({ title: 'Old recommendation' })], recommendation: recommendationResult({ reason: 'Old sampled visual evidence.' }) })); await h.flush();
  assert.match(text(automaticMusicPanel(h)), /Current automatic track/); assert.doesNotMatch(h.text, /Old recommendation|Old sampled visual evidence/);
  assert.equal(h.confirmation(), undefined); assert.equal(h.button('Post to Instagram').props.disabled, false); assert.equal(h.posts.length, 0);
});

test('invalid contextual summary cannot silently select an unverified automatic track', async t => {
  for (const recommendation of [null, [], recommendationResult({ preference: 'hindi-vocals' }),
    recommendationResult({ basis: 'whole-video' }), recommendationResult({ mood: 'unknown-mood' }),
    recommendationResult({ energy: 'extreme' }), recommendationResult({ reason: 'x'.repeat(201) }),
    recommendationResult({ reason: 'Unsafe\nmetadata' })]) {
    const h = uiHarness({ file: footageFile(), recommendation, audio: [audioResult()] });
    t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
    assert.doesNotMatch(h.text, /Calm track|Visual mood:|Unsafe|unknown-mood|extreme|hindi-vocals/);
    assert.match(h.text, /Keeping the saved video audio; no Instagram track will be added/);
    assert.equal(h.confirmation(), undefined); assert.equal(h.button('Post to Instagram').props.disabled, false); assert.equal(h.posts.length, 0);
  }
});

test('automatic choices reject invalid metadata, duplicates and unsafe previews while bounding public results', async t => {
  let saved;
  const h = uiHarness({ file: footageFile(), audio: [
    audioResult({ audio_id: '1', title: 'Invalid ID metadata', display_artist: 'Unsafe\nartist' }),
    audioResult({ audio_id: '2', title: 'Invalid rank', recommendation: { rank: 0, kind: 'english-vocal', reason: 'Invalid rank evidence.' } }),
    audioResult({ audio_id: '3', title: 'Unverified language', recommendation: { rank: 2, kind: 'hindi-vocal', reason: 'Unverified language evidence.' } }),
    audioResult({ audio_id: '4', title: 'Unbounded reason', recommendation: { rank: 2, kind: 'instrumental', reason: 'x'.repeat(201) } }),
    audioResult({ audio_id: '5', title: 'Valid instrumental', preview_url: 'https://example.com/private-audio.mp3',
      recommendation: { rank: 2, kind: 'instrumental', reason: 'Piano fits the sampled calm scenery.' }, privateData: 'Do not expose private fields' }),
    audioResult({ audio_id: '5', title: 'Duplicate track', recommendation: { rank: 1, kind: 'instrumental', reason: 'Duplicate cannot replace the first validated ID.' } }),
    audioResult({ audio_id: '7', title: 'Beyond public bound' }),
  ], post(request) { saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram' }) }); } });
  t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
  assert.match(text(automaticMusicPanel(h)), /Valid instrumental/);
  assert.doesNotMatch(h.text, /Invalid ID metadata|Invalid rank|Unverified language|Unbounded reason|Duplicate track|Beyond public bound|Do not expose private fields/);
  assert.equal(nodes(h.tree).some(node => node.type === 'a' && node.props.href === 'https://example.com/private-audio.mp3'), false);
  assertNoManualMusicControls(h); assert.equal(h.confirmation(), undefined); assert.equal(h.posts.length, 0);
  h.submit(); await h.flush();
  assert.deepEqual(saved.audio, { audio_id: '5', audio_volume: 100, video_volume: 1 });
});

test('new Instagram review preserves valid location but ignores legacy tag defaults and waits for Post', async t => {
  let saved;
  const h = uiHarness({ defaults: { userTags: ['@Owner', 'Allowed.page'], location: { id: '123456', name: 'Switzerland' }, locationQuery: 'Switzerland',
    locationReason: 'This is your saved posting choice, not a verified filming location.' }, post(request) {
    saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram', location: { id: '123456', name: 'Switzerland' }, userTags: saved.userTags }) });
  } }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.requests.filter(request => request.url === `${h.endpoint}?check=posting-defaults&connectionRevision=revision-instagram`).length, 1);
  assert.equal(h.requests.length, 4, 'New Instagram review reads accounts, saved jobs, defaults and Story capability');
  const summary = nodes(h.form()).find(node => node.props['data-posting-summary']);
  const details = nodes(h.form()).find(node => node.props['data-posting-details']);
  assert.ok(summary); assert.match(text(summary), /Location: Switzerland/); assert.match(text(summary), /Tags: none/);
  assert.match(text(summary), /Audio: saved video soundtrack/); assert.match(text(summary), /Reel only/);
  assert.match(text(summary), /your saved posting choice, not a verified filming location/);
  assert.equal(summary.props.hidden, undefined); assert.equal(details.type, 'details'); assert.equal(Boolean(details.props.open), false);
  assert.ok(nodes(h.form()).filter(node => node.type === 'details').every(details => !nodes(details).includes(summary)), 'Choices stay visible outside collapsed controls');
  assert.equal(h.control('Instagram usernames', 'input'), undefined); assert.doesNotMatch(h.text, /@owner|@allowed.page/);
  assert.equal(h.confirmation(), undefined); assert.equal(h.posts.length, 0);
  assert.ok(h.requests.every(request => request.method === 'GET'), 'Loading saved choices never authorizes publication');
  h.submit(); await h.flush();
  assert.equal(saved.action, 'create'); assert.equal(saved.confirm, true); assert.deepEqual(saved.location, { id: '123456' }); assert.equal(saved.userTags, undefined); assert.equal(saved.automaticTags, true);
  assert.equal(saved.audio, undefined, 'The visible saved soundtrack choice sends no replacement track');
  assert.equal(saved.companionStory, false, 'The visible Reel-only choice does not create a Story');
  assert.equal(h.posts.length, 1); assert.equal(h.button('Remember posting location'), undefined);
});

test('defaults, contextual music and Story capability start together while final posting waits for stable choices', async t => {
  const defaults = deferred(), audio = deferred(), story = deferred();
  const h = uiHarness({ file: sampleFile({ source: { kind: 'pexels' }, quality: { audio: 'local-music-replaced', hashtags: [], captions: [] } }), read(request) {
    if (request.url.includes('?check=posting-defaults')) return defaults.promise;
    if (request.url.includes('?check=audio-recommendations')) return audio.promise;
    if (request.url.includes('?check=story')) return story.promise;
  } }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  for (const check of ['posting-defaults', 'audio-recommendations', 'story']) assert.ok(h.requests.some(request => request.url.includes(`?check=${check}&`)), `${check} starts without waiting for another check`);
  assert.match(h.text, /Checking saved posting choices/);
  assert.equal(h.confirmation(), undefined); assert.equal(h.button('Post to Instagram').props.disabled, true);
  defaults.resolve(response({ defaults: { userTags: ['approved.owner'], location: { id: '123456', name: 'Switzerland' } } })); await h.flush();
  assert.equal(h.button('Post to Instagram').props.disabled, true, 'Applying defaults cannot bypass unsettled music');
  story.resolve(response({ story: { ready: false, reason: 'Stories unavailable in this fixture.' } }));
  audio.resolve(response({ audio: [audioResult()], recommendation: recommendationResult() })); await h.flush();
  assert.match(text(automaticMusicPanel(h)), /Calm track/); assertNoManualMusicControls(h);
  assert.equal(h.confirmation(), undefined); assert.equal(h.button('Post to Instagram').props.disabled, false);
  assert.match(h.text, /Posting location · Switzerland/); assert.equal(h.posts.length, 0);
});

test('late posting defaults respect location edits and never reintroduce legacy tag defaults', async t => {
  for (const edit of ['replace', 'clear']) {
    const waiting = deferred();
    const h = uiHarness({ read(request) { if (request.url.includes('?check=posting-defaults')) return waiting.promise; } }); t.after(() => h.unmount());
    h.choose('Post to Instagram'); await h.flush();
    h.change(h.control('Place name or Facebook location Page ID', 'input'), edit === 'replace' ? 'Norway' : ''); h.render();
    waiting.resolve(response({ defaults: { userTags: ['stale.person'], location: { id: '123456', name: 'Switzerland' }, locationQuery: 'Switzerland', locationReason: 'Stale default reason.' } })); await h.flush();
    assert.equal(h.control('Instagram usernames', 'input'), undefined);
    assert.equal(h.control('Place name or Facebook location Page ID', 'input').props.value, edit === 'replace' ? 'Norway' : '');
    assert.doesNotMatch(h.text, /stale.person|Stale default reason/);
    assert.doesNotMatch(text(nodes(h.tree).find(node => node.props['aria-label'] === 'Instagram posting choices')), /Switzerland/);
    assert.equal(h.posts.length, 0);
  }
});

test('late defaults are aborted and ignored after closing, changing Instagram mode or unmounting', async t => {
  for (const leave of ['close', 'story', 'unmount']) {
    const waiting = deferred();
    const h = uiHarness({ read(request) { if (request.url.includes('?check=posting-defaults')) return waiting.promise; } }); t.after(() => h.unmount());
    h.choose('Post to Instagram'); await h.flush(); const request = h.requests.find(item => item.url.includes('?check=posting-defaults'));
    if (leave === 'close') h.click('Close'); else if (leave === 'story') h.choose('Post Story only'); else h.unmount();
    await h.flush(); assert.equal(request.signal.aborted, true);
    waiting.resolve(response({ defaults: { userTags: ['stale.person'], location: { id: '123456', name: 'Stale location' }, locationReason: 'Stale default reason.' } })); await h.flush();
    assert.doesNotMatch(h.text, /stale.person|Stale location|Stale default reason/); assert.equal(h.posts.length, 0);
  }
});

test('an unresolved Switzerland posting choice exposes Meta reason without inventing a tag or blocking an approved Reel', async t => {
  const reason = 'Meta did not allow this location lookup. Pages Search can require App Review with advanced Page Public Metadata Access. Check the existing app/token access, enter a known location Page ID, or add the location manually in Instagram; ordinary Reel posting is unaffected.';
  let saved;
  const h = uiHarness({ defaults: { userTags: [], locationQuery: 'Switzerland', locationReason: reason }, post(request) {
    saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram' }) });
  } }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  const summary = nodes(h.tree).find(node => node.props['aria-label'] === 'Instagram posting choices');
  assert.match(text(summary), /Posting location · Switzerland · pending Meta verification; no location tag attached/);
  assert.ok(text(summary).includes(reason), 'Meta permission explanation remains visible outside collapsed location controls');
  assert.equal(h.control('Place name or Facebook location Page ID', 'input').props.value, 'Switzerland');
  assert.equal(h.button('Find location').props.disabled, false);
  assert.equal(h.confirmation(), undefined);
  assert.equal(h.button('Post to Instagram').props.disabled, false);
  h.submit(); await h.flush(); assert.equal(saved.location, undefined); assert.equal(saved.userTags, undefined); assert.equal(h.posts.length, 1);
});

test('remembering the location is inert and preserves automatic tag choices rather than old owner defaults', async t => {
  let saved;
  const h = uiHarness({ defaults: { userTags: ['approved.person'], location: { id: '123456', name: 'Switzerland' } }, post(request) {
    saved = JSON.parse(request.body); return response({ defaults: { userTags: saved.userTags, location: saved.location } });
  } }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  h.click('Remember posting location'); await h.flush();
  assert.deepEqual(saved, { action: 'save-posting-defaults', confirm: true, connectionRevision: 'revision-instagram', userTags: [], location: { id: '123456', name: 'Switzerland' }, locationQuery: 'Switzerland' });
  assert.equal(h.posts.length, 1); assert.ok(h.form(), 'Saving preferences creates no publishing job'); assert.equal(h.intervals.size, 0);
  assert.equal(h.confirmation(), undefined); assert.equal(h.button('Post to Instagram').props.disabled, false);
  assert.match(h.text, /Posting choices remembered/); assert.match(h.text, /No video was uploaded/);
  h.click('Remove location'); h.render();
  h.click('Remember posting location'); await h.flush();
  assert.deepEqual(saved, { action: 'save-posting-defaults', confirm: true, connectionRevision: 'revision-instagram', userTags: [], location: null, locationQuery: '' });
  assert.ok(h.posts.every(request => JSON.parse(request.body).action === 'save-posting-defaults'));
});

test('an unresolved owner location query can be explicitly remembered without fabricating an eligible location ID', async t => {
  let saved;
  const h = uiHarness({ defaults: { userTags: ['approved.person'], locationQuery: 'Switzerland' }, post(request) {
    saved = JSON.parse(request.body); return response({ defaults: { userTags: saved.userTags, locationQuery: saved.locationQuery } });
  } }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.control('Place name or Facebook location Page ID', 'input').props.value, 'Switzerland');
  assert.equal(h.button('Remember posting location').props.disabled, false);
  h.click('Remember posting location'); await h.flush();
  assert.deepEqual(saved, { action: 'save-posting-defaults', confirm: true, connectionRevision: 'revision-instagram', userTags: [], location: null, locationQuery: 'Switzerland' });
  assert.equal(h.posts.length, 1); assert.ok(h.form()); assert.equal(h.confirmation(), undefined);
});

test('defaults never alter saved uploads and malformed defaults cannot introduce unapproved location or usernames', async t => {
  const existing = uiHarness({ jobs: [job({ platform: 'instagram', location: { id: '123456', name: 'Approved location' }, userTags: ['approved.person'] })],
    defaults: { userTags: ['different.person'], location: { id: '999', name: 'Different location' } } }); t.after(() => existing.unmount());
  existing.choose('Post to Instagram'); await existing.flush();
  assert.equal(existing.requests.length, 2); assert.equal(existing.requests.some(request => request.url.includes('?check=posting-defaults')), false);
  assert.match(existing.text, /Approved location tag: Approved location/); assert.match(existing.text, /Tags sent to Instagram: @approved.person/);
  assert.equal(existing.button('Remember posting location'), undefined);
  for (const defaults of [null, [], { userTags: Array.from({ length: 21 }, (_, i) => `person${i}`), location: { id: 'not-numeric', name: 'Invalid location' } },
    { userTags: [], location: { id: '123456\n', name: 'Invalid location' } },
    { userTags: ['https://instagram.com/person'], location: { id: '123456', name: 'Unsafe\nlocation' }, locationQuery: 'q'.repeat(101), locationReason: 'r'.repeat(601) }]) {
    const h = uiHarness({ defaults }); t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
    assert.equal(h.control('Instagram usernames', 'input'), undefined);
    assert.equal(h.control('Place name or Facebook location Page ID', 'input').props.value, '');
    assert.doesNotMatch(h.text, /Invalid location|Unsafe|https:\/\/instagram.com\/person/); assert.equal(h.posts.length, 0);
  }
});

test('YouTube never shows or submits Instagram audio and reports visibility without the obsolete project restriction', async t => {
  let saved; const h = uiHarness({ post(request) { saved = JSON.parse(request.body); return response({ job: job() }); } }); t.after(() => h.unmount());
  h.choose('Upload to YouTube'); await h.flush(); assert.equal(h.control('Track or artist', 'input'), undefined); assert.equal(h.button('Find Instagram audio'), undefined);
  assert.ok(!h.text.includes('unverified API project')); assert.match(h.text, /visibility returned by YouTube/);
  assert.equal(h.confirmation(), undefined); h.submit(); await h.flush(); assert.equal(saved.audio, undefined); assert.ok(!h.requests.some(request => request.url.includes('?check=audio')));
});

const rejectedJob = (extra = {}) => job({ platform: 'instagram', accountName: '@saved_destination', privacy: 'public', status: 'FAILED', percent: 0,
  canContinue: true, canRevise: true, caption: 'The exact previously approved caption #Horses', userTags: ['saved.person', 'saved.brand'],
  updatedAt: '2026-10-10T00:00:00Z', ...extra });

test('rejected Reel keeps its saved caption and other choices but automatic tags replace the failed list', async t => {
  const saved = rejectedJob({ location: { id: '123456', name: 'Saved place' }, audio: { audio_id: '12345', audio_volume: 80, video_volume: 10, title: 'Saved track', display_artist: 'Saved artist' } });
  const h = uiHarness({ file: sampleFile({ source: { kind: 'pexels' }, quality: { audio: 'local-music-replaced', postCopy: 'Unrelated new file caption', hashtags: [], captions: [] } }),
    jobs: [saved], defaults: { userTags: ['unrelated.default'] } }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  const details = nodes(h.tree).find(node => node.type === 'details' && text(node).startsWith('Edit caption and hashtags · optional'));
  assert.ok(details); assert.equal(Boolean(details.props.open), false);
  assert.equal(h.control('Corrected caption and hashtags', 'textarea').props.value, saved.caption);
  assert.equal(h.control('Corrected Instagram usernames', 'input'), undefined);
  assert.equal(h.confirmation(), undefined); assert.equal(h.button('Post to Instagram').props.disabled, false);
  assert.equal(h.button('Continue saved upload'), undefined); assert.equal(h.requests.length, 2); assert.equal(h.posts.length, 0);
  assert.match(h.text, /saved location, audio, visibility and matching Story choice/);
  assert.match(h.text, /publishing this Reel publicly to @saved_destination/); assert.match(h.text, /Approved Instagram audio: Saved track/);
  h.change(h.control('Corrected caption and hashtags', 'textarea'), 'Unsaved edit');
  h.render(); h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.control('Corrected caption and hashtags', 'textarea').props.value, 'Unsaved edit');
  assert.equal(h.requests.length, 2);
  h.click('Check status'); await h.flush();
  assert.equal(h.control('Corrected caption and hashtags', 'textarea').props.value, saved.caption);
  assert.equal(h.control('Corrected Instagram usernames', 'input'), undefined);
  assert.equal(h.confirmation(), undefined); assert.equal(h.requests.length, 4);
  assert.ok(h.requests.every(request => request.method === 'GET' && !request.url.includes('?check=')));
});

test('Post repairs a rejected Reel with one automatic-tag request and retains all other saved choices', async t => {
  const waiting = deferred(); let saved;
  const h = uiHarness({ jobs: [rejectedJob({ companionStoryApproved: true })], post(request) { saved = JSON.parse(request.body); return waiting.promise; } });
  t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.posts.length, 0);
  h.change(h.control('Corrected caption and hashtags', 'textarea'), 'A corrected caption #Horses'); h.render();
  assert.equal(h.confirmation(), undefined); assert.match(h.text, /Automatic Reel tags · No matching profiles/);
  assert.match(h.text, /publishing this Reel publicly and then its matching Story to @saved_destination/);
  const form = h.form(); h.submit(form); h.submit(form); await h.flush();
  assert.equal(h.posts.length, 1);
  assert.deepEqual(saved, { action: 'revise', jobId: 'saved-upload', confirm: true, caption: 'A corrected caption #Horses', automaticTags: true });
  waiting.resolve(response({ job: rejectedJob({ status: 'QUEUED', canRevise: undefined, caption: undefined, canContinue: false }) })); await h.flush();
  assert.equal(h.control('Corrected caption and hashtags', 'textarea'), undefined); assert.equal(h.button('Continue saved upload'), undefined);
  assert.equal(h.posts.length, 1);
});

test('excess hashtags still block repaired posting and ordinary saved states keep immutable continuation', async t => {
  const h = uiHarness({ jobs: [rejectedJob()] }); t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.control('Corrected Instagram usernames', 'input'), undefined);
  h.change(h.control('Corrected caption and hashtags', 'textarea'), '#one #two #three #four #five #six'); h.render();
  assert.equal(h.button('Post to Instagram').props.disabled, true);
  h.submit(); await h.flush(); assert.equal(h.posts.length, 0);
  for (const state of ['NEEDS_CHECK', 'UPLOADING', 'COMPLETE', 'FAILED']) {
    const ordinary = uiHarness({ jobs: [rejectedJob({ status: state, canRevise: undefined, caption: undefined, canContinue: state === 'NEEDS_CHECK' || state === 'FAILED' })] });
    t.after(() => ordinary.unmount()); ordinary.choose('Post to Instagram'); await ordinary.flush();
    assert.equal(ordinary.control('Corrected Instagram usernames', 'input'), undefined); assert.equal(nodes(ordinary.tree).some(node => node.type === 'button' && node.props.type === 'submit' && text(node) === 'Post to Instagram'), false);
    assert.equal(Boolean(ordinary.button('Continue saved upload')), state === 'NEEDS_CHECK' || state === 'FAILED'); assert.equal(ordinary.posts.length, 0);
  }
});

test('old rejected tag defaults cannot accompany a new Reel or appear as manual controls', async t => {
  const usernames = ['telepgone.cbscura', 'benedikt.hoehny', 'harvon.x', 'leopard.1787844', 'patagonico']; let saved;
  const h = uiHarness({ defaults: { userTags: usernames }, post(request) { saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram' }) }); } });
  t.after(() => h.unmount()); h.choose('Post to Instagram'); await h.flush();
  assert.equal(h.control('Instagram usernames', 'input'), undefined); assert.equal(h.confirmation(), undefined);
  for (const username of usernames) assert.equal(h.text.includes(username), false);
  assert.match(h.text, /If Meta rejects optional tags, publish without them/); assert.equal(h.posts.length, 0);
  h.submit(); await h.flush();
  assert.equal(saved.userTags, undefined); assert.equal(saved.automaticTags, true); assert.equal(h.posts.length, 1);
});

test('automatic Reel Post prevents synchronous duplicates and keeps all controls busy until acceptance', async t => {
  const waiting = deferred();
  const h = uiHarness({ file: sampleFile({ title: 'Mountain journey' }), post: () => waiting.promise }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  const form = h.form(); h.submit(form); h.submit(form); h.render();
  assert.equal(h.posts.length, 1); assert.equal(h.button('Saving upload request…').props.disabled, true);
  assert.equal(h.control('Caption and hashtags', 'textarea').props.disabled, true); assert.equal(h.button('Close').props.disabled, true);
  assert.equal(JSON.parse(h.posts[0].body).automaticTags, true); assert.equal(JSON.parse(h.posts[0].body).userTags, undefined);
  waiting.resolve(response({ job: job({ platform: 'instagram', status: 'QUEUED', percent: 0, automaticTags: true }) })); await h.flush();
  assert.equal(h.form(), undefined); assert.equal(h.posts.length, 1);
});

test('status checks reject stale Reel forms while opening another destination preserves its current approval action', async t => {
  let saved;
  const h = uiHarness({ post(request) { saved = JSON.parse(request.body); return response({ job: job({ platform: 'instagram' }) }); } }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush(); const oldForm = h.form();
  h.click('Check status'); await h.flush();
  h.submit(oldForm); await h.flush(); assert.equal(h.posts.length, 0);
  const freshForm = h.form(); h.choose('Upload to YouTube'); await h.flush();
  assert.ok(h.panel('Instagram')); assert.ok(h.panel('YouTube')); assert.equal(h.posts.length, 0);
  h.choose('Post to Instagram'); await h.flush(); h.submit(oldForm); await h.flush(); assert.equal(h.posts.length, 0);
  h.submit(freshForm); await h.flush(); assert.equal(h.posts.length, 1); assert.equal(saved.platform, 'instagram');
});

test('automatic tag preview excludes the destination and reports omitted optional tags without new publication', async t => {
  const destination = channel('instagram', { name: '@nature' });
  const h = uiHarness({ file: sampleFile({ title: 'Mountain nature scenery' }), channels: [destination] }); t.after(() => h.unmount());
  h.choose('Post to Instagram'); await h.flush();
  const summary = nodes(h.form()).find(node => node.props['aria-label'] === 'Instagram posting choices');
  assert.match(text(summary), /Automatic Reel tags/); assert.doesNotMatch(text(summary), /@nature\b/); assert.equal(h.posts.length, 0);
  const omitted = uiHarness({ jobs: [job({ platform: 'instagram', automaticTags: true, omittedUserTags: ['nature'], userTags: [] })] }); t.after(() => omitted.unmount());
  omitted.choose('Post to Instagram'); await omitted.flush();
  assert.match(omitted.text, /Meta rejected the optional tags; this request continued without them/);
  assert.equal(omitted.posts.length, 0); assert.ok(omitted.requests.every(request => request.method === 'GET'));
});
