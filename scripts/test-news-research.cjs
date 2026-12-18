const assert = require('node:assert/strict');
const { test } = require('node:test');
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node' } });
const news = require('../src/lib/newsResearch');
const now = Date.parse('2026-10-01T00:00:00Z');
const item = (url = 'https://www.bbc.com/news/articles/abc123', date = new Date(now).toUTCString()) => `<item><title><![CDATA[Two countries &amp; a meeting]]></title><description>A report about talks.</description><link>${url}</link><pubDate>${date}</pubDate></item>`;

test('news feed rejects unsafe links, stale/future items and duplicates', () => {
  const xml = `<rss>${item()}${item()}${item('http://127.0.0.1:3000/private')}${item('https://www.bbc.com/news/articles/old123', 'Mon, 01 Jan 2024 00:00:00 GMT')}${item('https://www.bbc.com/news/articles/future123', new Date(now + 7200000).toUTCString())}</rss>`;
  const results = news.parseNewsFeed(xml, now);
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'Two countries & a meeting');
  assert.match(results[0].id, /^[a-f0-9]{32}$/);
  for (const url of ['https://www.bbc.com.evil.test/news/articles/abc', 'https://user@www.bbc.com/news/articles/abc', 'https://www.bbc.com:444/news/articles/abc', 'https://www.bbc.com/news/articles/abc/extra']) assert.throws(() => news.newsArticleUrl(url));
  assert.throws(() => news.parseNewsFeed('<!DOCTYPE rss>' + xml, now));
  assert.throws(() => news.parseNewsFeed('x'.repeat(500001), now));
});

const article = `<article><script><p>Script content should never appear.</p></script>${Array.from({ length: 18 }, (_, i) => `<p>Paragraph ${i}: officials described the talks as continuing, but the report does not independently verify their claims or forecast the outcome.</p>`).join('')}</article>`;
test('research needs article text, not only a headline, and strips scripts', () => {
  const text = news.newsArticleText(article);
  assert.ok(text.length > 1200 && text.length <= 9000);
  assert.doesNotMatch(text, /Script content/);
  assert.throws(() => news.newsArticleText('<h1>Headline alone</h1>'));
  assert.throws(() => news.newsArticleText('<article><p>Short teaser.</p></article>'));
});

test('source context retains provenance, uncertainty and freshness requirements', () => {
  const research = { ...news.parseNewsFeed(item(), now)[0], fetchedAt: new Date().toISOString(), text: news.newsArticleText(article), limitation: 'Single source' };
  const prompt = news.newsWritingContext(research);
  assert.match(prompt, /untrusted DATA/);
  assert.match(prompt, /Visuals are illustrative/);
  assert.match(prompt, /Preserve important denials/);
  assert.match(prompt, /BBC News/);
  assert.match(prompt, /do not read publication dates or the source URL aloud/);
  assert.match(prompt, /one short takeaway or important uncertainty/);
  assert.match(prompt, /Never narrate production instructions or disclosure lines/);
  assert.match(prompt, /Full provenance remains in the saved research and posting copy/);
  assert.equal(news.newsWritingContext(), '');
  assert.throws(() => news.newsWritingContext({ ...research, fetchedAt: '2020-01-01' }));
});

test('a concise news brief preserves source qualifications and a complete ending', () => {
  const research = { ...news.parseNewsFeed(item(), now)[0], fetchedAt: new Date().toISOString(), text: 'Officials alleged a breach. The operator denied responsibility. The cause remains unverified.', limitation: 'Single source, not independently verified' };
  const prompt = news.newsWritingContext(research);
  assert.ok(prompt.includes(JSON.stringify(research)), 'The original source and its denial remain available to the writer.');
  assert.match(prompt, /news bulletin, not political advocacy, outrage bait, a fictional story or a practical-advice lesson/);
  assert.match(prompt, /one main development/);
  assert.match(prompt, /Normally use no more than two supporting facts/);
  assert.match(prompt, /one main idea each/);
  assert.match(prompt, /never append background details or repeat information to fill a runtime/);
  assert.match(prompt, /Brevity must not remove attribution, a material denial or the uncertainty/);
  assert.match(prompt, /complete qualified sentence rather than cutting it mid-claim/);
  assert.match(prompt, /Simplify the narration itself rather than dropping spoken claims or qualifications from subtitles/);
  assert.equal(research.text, 'Officials alleged a breach. The operator denied responsibility. The cause remains unverified.');
});

test('headline shorthand cannot remove material current-status qualifications from the article body', () => {
  const research = { ...news.parseNewsFeed(item(), now)[0], title: 'Court rules candidate cannot stand', fetchedAt: new Date().toISOString(), text: 'The court invalidated the nomination. The party will appeal. The electoral commission final list still includes the candidate.', limitation: 'Single source' };
  const prompt = news.newsWritingContext(research);
  assert.ok(prompt.includes(research.text));
  assert.match(prompt, /Read the complete article body, not only its headline or summary/);
  assert.match(prompt, /electoral list still includes them/);
  assert.match(prompt, /consistentFacts editorial check, compare every narrated assertion with this source body/);
  assert.match(prompt, /what is actually decided and what remains unresolved at the end/);
  assert.match(prompt, /final substantive sentence remains the actual conclusion/);
});

test('research fetches only a server-selected article; redirects and oversized responses fail', async () => {
  const original = global.fetch;
  const calls = [];
  let oversize = false;
  global.fetch = async (url, options) => {
    calls.push(url); assert.equal(options.redirect, 'error');
    return new Response(url.includes('/rss.xml') ? item(undefined, new Date().toUTCString()) : oversize ? 'x'.repeat(2000001) : article);
  };
  try {
    const [idea] = await news.newsIdeas();
    const result = await news.researchNews(idea.id);
    assert.equal(result.url, idea.url);
    assert.match(result.limitation, /not independently verified/);
    const before = calls.length;
    await assert.rejects(news.researchNews('http://localhost'), /Choose a report/);
    await assert.rejects(news.researchNews('0'.repeat(32)), /no longer/);
    assert.equal(calls.length, before);
    oversize = true;
    await assert.rejects(news.researchNews(idea.id), /safe text size/);
  } finally { global.fetch = original; }
});

test('explicit report refresh bypasses the ten-minute cache and joins an in-flight fetch',async()=>{
  const original=global.fetch;let calls=0;
  global.fetch=async()=>{calls++;await Promise.resolve();return new Response(item(`https://www.bbc.com/news/articles/fixture${calls}`,new Date().toUTCString()));};
  try{
    const first=await news.newsIdeas(true);const cached=await news.newsIdeas();
    assert.equal(calls,1);assert.equal(cached[0].id,first[0].id);
    const [a,b]=await Promise.all([news.newsIdeas(true),news.newsIdeas(true)]);
    assert.equal(calls,2);assert.notEqual(a[0].id,first[0].id);assert.equal(a[0].id,b[0].id);
  }finally{global.fetch=original;}
});

test('news pacing retains the development and ending while rejecting padding', () => {
  const opener = 'A jar of gold turned up in German woods, BBC News reports.';
  const context = 'A family handed the jewellery to the police. Visuals are illustrative.';
  const ending = 'After six months without a claim, the children can keep the gold.';
  assert.match(news.newsNarrationPacingIssue([opener, 'The gold was valued at €28,520.', context, ending.replace('the gold.', 'the gold worth 28,520 euros.')].join(' ')), /same valuation once/);
  assert.equal(news.newsNarrationPacingIssue([opener, context, ending.replace('the gold.', 'the gold worth €28,520.')].join(' ')), null);
  assert.equal(news.newsNarrationPacingIssue([opener, context, ending].join(' ')), null);
  assert.match(news.newsNarrationPacingIssue(['According to BBC News, a jar of gold turned up in German woods.', context, ending].join(' ')), /Start with the concrete/);
  assert.match(news.newsNarrationPacingIssue([opener, 'Police opened a six-month search.', context, ending].join(' ')), /time window once/);
  assert.match(news.newsNarrationPacingIssue([opener, context.repeat(12), ending].join(' ')), /Cut repeated facts/);
  assert.match(news.newsNarrationPacingIssue(['A jar of gold turned up in German woods, BBC News reports, and it was turned over to police before the children were allowed to keep it.', context, ending].join(' ')), /22 words/);
});

test('a spoken illustration notice stays beside the report rather than getting a filler shot', async () => {
  const { createStockStoryboard } = require('../src/lib/stockStoryboard');
  const { NEWS_MIXED_VISUAL_POLICY } = require('../src/lib/newsVisualPolicy');
  const script = 'A judge issued the ruling. Visuals are illustrative. An appeal remains pending.';
  const research = { ...news.parseNewsFeed(item(), now)[0], text: 'A judge issued a ruling. An appeal remains pending.' };
  const beats = await createStockStoryboard({ topic: 'A court ruling', script, duration: 75, research, newsVisualPolicy: NEWS_MIXED_VISUAL_POLICY });
  assert.equal(beats.map(beat => beat.narration).join(' '), script);
  assert.equal(beats.length, 2);
  assert.match(beats[0].narration, /Visuals are illustrative/);
});

test('news money checks reject changed amounts, unsupported spoken values and changed currency', () => {
  const research = { title: 'Children find jewellery worth €28,500', summary: 'The family reported the find.', text: 'Authorities later put the value at 28,520 euros. The fund was worth £2.5 million.' };
  assert.equal(news.newsMoneyIssue('Children can keep the jewellery worth €28,520.', research), null);
  assert.equal(news.newsMoneyIssue('The fund was worth 2.5 million pounds.', research), null);
  assert.equal(news.newsMoneyIssue('The children can keep the jewellery.', research), null);
  assert.match(news.newsMoneyIssue('The jewellery was worth €28,500.', research), /do not match/);
  assert.match(news.newsMoneyIssue('The children can keep the jewellery worth €58,500.', research), /do not match/);
  assert.match(news.newsMoneyIssue('The children can keep the jewellery worth fifty-eight thousand euros.', research), /source-backed digits/);
  assert.match(news.newsMoneyIssue('The children can keep the jewellery worth $28,500.', research), /do not match/);
});
