// Tests the agent traffic log in middleware.js: which requests write an
// `agent-hit` line, and what the line says.
//   node --test scripts/test-agent-traffic.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import middleware, { classifyAgent, pathFormat } from '../middleware.js';

const UA = {
  claudebot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  chatgptUser: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
  oaiSearch: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot',
  gptbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot',
  browser: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
};

test('classifyAgent names the agent and its purpose', () => {
  assert.deepEqual(classifyAgent(UA.claudebot), { agent: 'ClaudeBot', purpose: 'training' });
  assert.deepEqual(classifyAgent(UA.chatgptUser), { agent: 'ChatGPT-User', purpose: 'user' });
  assert.deepEqual(classifyAgent(UA.oaiSearch), { agent: 'OAI-SearchBot', purpose: 'search' });
  assert.deepEqual(classifyAgent('Claude-User (claude-code/2.1.0)'), { agent: 'Claude Code', purpose: 'coding' });
  assert.deepEqual(classifyAgent('axios/1.7.2', 'text/markdown, */*'), { agent: 'Other markdown client', purpose: 'coding' });
  assert.equal(classifyAgent(UA.browser, 'text/html'), null);
  assert.equal(classifyAgent('', ''), null);
});

test('pathFormat sorts pages from the files agents fetch, and skips assets', () => {
  assert.equal(pathFormat('/guides/developer'), 'html');
  assert.equal(pathFormat('/guides/developer.md'), 'md');
  assert.equal(pathFormat('/markdown/guides/developer.md'), 'md');
  assert.equal(pathFormat('/llms.txt'), 'llms');
  assert.equal(pathFormat('/llms-full.txt'), 'llms');
  assert.equal(pathFormat('/robots.txt'), 'meta');
  assert.equal(pathFormat('/sitemap.xml'), 'meta');
  assert.equal(pathFormat('/assets/js/main.123.js'), null);
  assert.equal(pathFormat('/img/logo.svg'), null);
});

/** Runs the middleware with console.log and fetch captured. */
async function run(url, headers, fetchImpl = async () => new Response('', { status: 404 })) {
  const logs = [];
  const fetches = [];
  const origLog = console.log;
  const origFetch = globalThis.fetch;
  console.log = (line) => logs.push(line);
  globalThis.fetch = async (u, opts) => { fetches.push({ url: String(u), opts }); return fetchImpl(u, opts); };
  try {
    const res = await middleware(new Request(url, { headers }));
    const parse = (prefix) => logs.filter((l) => l.startsWith(prefix)).map((l) => JSON.parse(l.slice(prefix.length)));
    return { res, hits: parse('agent-hit '), shadows: parse('agent-shadow '), fetches };
  } finally {
    console.log = origLog;
    globalThis.fetch = origFetch;
  }
}

test('a crawler fetching a page logs one html hit', async () => {
  const { hits } = await run('https://docs.sui.io/guides/developer', { 'user-agent': UA.gptbot });
  assert.deepEqual(hits, [{ agent: 'GPTBot', purpose: 'training', format: 'html', path: '/guides/developer' }]);
});

test('a browser logs nothing and sends no Plausible event', async () => {
  const { hits, fetches } = await run('https://docs.sui.io/guides/developer', { 'user-agent': UA.browser, accept: 'text/html' });
  assert.equal(hits.length, 0);
  assert.equal(fetches.length, 0);
});

test('llms.txt is counted, without a Plausible event', async () => {
  const { hits, fetches } = await run('https://docs.sui.io/llms.txt', { 'user-agent': UA.claudebot });
  assert.deepEqual(hits.map((h) => h.format), ['llms']);
  assert.equal(fetches.filter((f) => f.url.includes('plausible')).length, 0);
});

test('a markdown request logs one md hit, and its subrequest is marked', async () => {
  const { res, hits, fetches } = await run(
    'https://docs.sui.io/guides/developer',
    { 'user-agent': 'axios/1.7.2', accept: 'text/markdown' },
    async (u) => (String(u).includes('/markdown/') ? new Response('# Page', { status: 200 }) : new Response('')),
  );
  assert.equal(res.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.deepEqual(hits, [{ agent: 'Other markdown client', purpose: 'coding', format: 'md', path: '/guides/developer' }]);
  const sub = fetches.find((f) => f.url.includes('/markdown/'));
  assert.equal(sub.opts.headers['x-agent-subrequest'], '1');
});

test('the markdown subrequest itself is not counted', async () => {
  const { hits } = await run('https://docs.sui.io/markdown/guides/developer.md', { 'user-agent': 'axios/1.7.2', 'x-agent-subrequest': '1' });
  assert.equal(hits.length, 0);
});

// The second opinion (agent-shadow): agent-traffic-classifier's verdict, logged
// beside the list's wherever either sees an agent, and never for a browser.

test('a browser logs no second opinion either', async () => {
  const { shadows } = await run('https://docs.sui.io/guides/developer', {
    'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    accept: 'text/html,application/xhtml+xml',
  });
  assert.equal(shadows.length, 0);
});

test('an agent both classifiers know logs both verdicts', async () => {
  const { hits, shadows } = await run('https://docs.sui.io/guides/developer', { 'user-agent': UA.gptbot });
  assert.equal(hits.length, 1);
  assert.equal(shadows.length, 1);
  assert.deepEqual(shadows[0].list, { agent: 'GPTBot', purpose: 'training' });
  assert.equal(shadows[0].atc.name, 'GPTBot');
  assert.equal(shadows[0].atc.category, 'ai-crawler');
});

test('an agent with a browser user agent: no agent-hit, but a second opinion', async () => {
  const { hits, shadows } = await run('https://docs.sui.io/guides/developer', {
    'user-agent': 'Mozilla/5.0 Chrome/120.0.0.0',
    'x-conversation-id': 'c-1',
  });
  assert.equal(hits.length, 0);
  assert.equal(shadows.length, 1);
  assert.equal(shadows[0].list, null);
  assert.equal(shadows[0].atc.signal, 'unnamed agent');
});

test('the second opinion logs no headers or addresses', async () => {
  const { shadows } = await run('https://docs.sui.io/guides/developer', {
    'user-agent': UA.gptbot,
    'x-forwarded-for': '203.0.113.9',
    cookie: 'session=secret',
  });
  const line = JSON.stringify(shadows);
  assert.ok(!line.includes('203.0.113.9'));
  assert.ok(!line.includes('secret'));
});

test('the markdown subrequest logs no second opinion', async () => {
  const { shadows } = await run('https://docs.sui.io/markdown/guides/developer.md', { 'user-agent': UA.gptbot, 'x-agent-subrequest': '1' });
  assert.equal(shadows.length, 0);
});
