import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { readFileSync } from 'node:fs';

// The repository is CommonJS, while the shipped extension workers are modules.
const sourceRoot = new URL('../source/', import.meta.url);
registerHooks({
  load(url, context, nextLoad) {
    return nextLoad(url, url.startsWith(sourceRoot.href) ? { ...context, format: 'module' } : context);
  },
});

const privateText = 'PRIVATE_READING_DATA';
const asin = 'B0PRIVACY1';
const databaseId = '12345678-1234-1234-1234-123456789abc';
const notionPageId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const notionCountBlockId = '11111111-2222-3333-4444-555555555555';
const notebookURL = `https://read.amazon.com/notebook?asin=${asin}`;
const extensionId = 'test-extension-id';
const notebookSender = { id: extensionId, tab: { id: 1 }, frameId: 0, url: 'https://read.amazon.com/notebook' };
const coverURL = `https://m.media-amazon.com/images/I/${privateText}_SL1500_.jpg`;
const exportData = {
  title: `${privateText}_TITLE`, author: `${privateText}_AUTHOR`,
  highlights: [{ text: `${privateText}_HIGHLIGHT`, note: `${privateText}_NOTE`, chapter: `${privateText}_CHAPTER`, color: 'blue', location: 'Page 42' }],
  bookmarks: [{ text: `${privateText}_BOOKMARK`, chapter: `${privateText}_CHAPTER`, location: 'Page 99', type: 'bookmark' }],
};

for (const browser of ['chrome', 'edge', 'mozilla']) {
  test(`${browser} background privacy`, async t => {
    let handler;
    let logs = [];
    let stored;
    let requests;
    let scenario;
    let storageActivity = { reads: 0, writes: 0, removes: 0 };
    let loginAttempts = 0;
    const extensionRoot = browser === 'mozilla'
      ? 'moz-extension://11111111-2222-3333-4444-555555555555/'
      : `chrome-extension://${extensionId}/`;
    const noop = () => {};
    const realSetTimeout = globalThis.setTimeout;
    // Keep retry behavior in tests without waiting through each one-second backoff.
    t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) => realSetTimeout(callback, ms === 1000 ? 1 : ms, ...args));
    for (const method of ['log', 'warn', 'error']) {
      t.mock.method(console, method, (...args) => logs.push(args));
    }
    t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
      requests.push({ url, ...options });
      const response = (data, ok = true) => {
        const result = new Response(typeof data === 'string' ? data : JSON.stringify(data), {
          status: ok ? 200 : 400, statusText: privateText,
        });
        Object.defineProperty(result, 'url', { value: url });
        return result;
      };
      if (url === 'https://kindle2notion-drab.vercel.app/oauth/token') {
        return response({ access_token: 'synthetic-oauth-token', workspace_name: 'Test workspace' });
      }
      if (url === 'https://api.notion.com/v1/search') return response({ results: [] });
      if (url.startsWith('https://read.amazon.com/')) {
        if (scenario === 'chapter-network') throw new Error(privateText);
        const result = response(`<p>${privateText}</p>`, scenario !== 'chapter-http');
        if (scenario === 'chapter-redirect') Object.defineProperty(result, 'redirected', { value: true });
        return result;
      }
      if (url.includes('/dp/')) {
        return response(scenario === 'cover-missing' ? '' : `<img data-old-hires="${coverURL}">`, scenario !== 'cover-http');
      }
      if (url.endsWith('/query')) {
        if (scenario === 'search-http') return response(privateText, false);
        if (scenario === 'multiple') return response({ results: [{ id: 'a' }, { id: 'b' }], has_more: false });
        if (scenario === 'partial') return response({ results: [{ id: 'a' }], has_more: true });
        if (scenario === 'bad-page-id') return response({ has_more: false, results: [{ id: `${privateText}_PAGE` }] });
        const existing = ['update', 'duplicate', 'blocks-http', 'count-http', 'count-network', 'append-http'].includes(scenario);
        return response({ has_more: false, results: existing ? [{ id: notionPageId }] : [] });
      }
      if (url.includes('/children?')) {
        if (scenario === 'blocks-http') return response(privateText, false);
        return response({ results: [
          { type: 'paragraph', id: notionCountBlockId, paragraph: { rich_text: [{ text: { content: '1 Destaque' } }] } },
          { type: 'paragraph', paragraph: { rich_text: [{ text: { content: privateText } }] } },
          ...(scenario === 'duplicate' ? [
            { type: 'quote', quote: { rich_text: [{ text: { content: exportData.highlights[0].text } }] } },
            { type: 'callout', callout: { rich_text: [{}, {}, { text: { content: exportData.highlights[0].note } }] } },
          ] : []),
        ], next_cursor: null });
      }
      if (url.endsWith('/children')) return response(privateText, scenario !== 'append-http');
      if (url.includes('/blocks/')) {
        if (scenario === 'count-network') throw new Error(privateText);
        return response(privateText, scenario !== 'count-http');
      }
      if (url.endsWith('/pages')) {
        if (scenario === 'create-http') return response(privateText, false);
        if (scenario === 'create-invalid') return response({ error: privateText });
        return response({ object: 'page', id: notionPageId });
      }
      throw new Error(`Unexpected test request: ${url}`);
    });
    const originalChrome = globalThis.chrome;
    t.after(() => { globalThis.chrome = originalChrome; });
    const restrictStorage = t.mock.fn(async () => {});
    globalThis.chrome = {
      storage: {
        local: {
          ...(browser === 'mozilla' ? {} : { setAccessLevel: restrictStorage }),
          get: async () => { storageActivity.reads++; return stored; },
          set: async values => {
            storageActivity.writes++;
            if (scenario === 'cache-error') throw new Error(privateText);
            Object.assign(stored, values);
          },
          remove: async keys => {
            storageActivity.removes++;
            for (const key of Array.isArray(keys) ? keys : [keys]) delete stored[key];
          },
        },
        onChanged: { addListener: noop },
      },
      runtime: { id: extensionId, getURL: path => new URL(path, extensionRoot).href, onMessage: { addListener: listener => { handler = listener; } }, onInstalled: { addListener: noop }, sendMessage: noop },
      identity: {
        launchWebAuthFlow({ url }, callback) {
          loginAttempts++;
          const state = new URL(url).searchParams.get('state');
          callback(`https://${extensionId}.chromiumapp.org/oauth?code=synthetic-code&state=${state}`);
        },
      },
      i18n: { getMessage: key => key },
      alarms: { get: async () => ({}), onAlarm: { addListener: noop } },
      notifications: { onClicked: { addListener: noop } },
    };
    stored = { oauthClientId: 'untrusted', oauthProxyUrl: 'https://example.org' };
    await import(new URL(`${browser}/background.js`, sourceRoot));
    t.beforeEach(() => {
      stored = { token: `${privateText}_TOKEN`, databaseId: databaseId.replaceAll('-', ''), titleProperty: 'Title', authorProperty: 'Author' };
      requests = [];
      logs = [];
      scenario = 'create';
      storageActivity = { reads: 0, writes: 0, removes: 0 };
      loginAttempts = 0;
    });

    for (const name of ['create', 'update', 'duplicate', 'chapter', 'chapter-redirect', 'chapter-http', 'chapter-network', 'search-http', 'blocks-http', 'count-http', 'count-network', 'append-http', 'create-http', 'create-invalid', 'cover', 'cover-http', 'cover-missing', 'cover-invalid', 'cache-error', 'missing-token', 'missing-properties']) {
      await t.test(name, async () => {
        scenario = name;
        logs = [];
        requests = [];
        if (name === 'missing-token') delete stored.token;
        if (name === 'missing-properties') delete stored.authorProperty;
        const message = name.startsWith('chapter')
          ? { action: 'fetchChapterData', url: notebookURL }
          : { action: 'sendToNotion', data: { ...exportData, amazonLink: name === 'cover-invalid' ? privateText : name.startsWith('cover') ? `https://www.amazon.com/dp/${asin}` : '' } };
        const result = await new Promise(resolve => {
          assert.equal(handler(message, notebookSender, resolve), true);
        });
        await setImmediate(); // Include the asynchronous review-cache write and its log.

        if (name === 'chapter') {
          assert.deepEqual(result, { success: true, html: `<p>${privateText}</p>` });
        } else if (name.startsWith('chapter')) {
          assert.equal(result.success, false);
          assert.ok(!result.error.includes(privateText));
        } else if (name === 'missing-token' || name === 'missing-properties') {
          assert.equal(result.status, name === 'missing-token' ? 'bgErrorMissingTokenOrDb' : 'bgErrorMissingProperties');
          assert.equal(requests.length, 0);
        } else if (['search-http', 'blocks-http', 'append-http', 'create-http', 'create-invalid'].includes(name)) {
          assert.ok(result.status.startsWith('Error:'));
          assert.ok(!result.status.includes(privateText));
          if (name.endsWith('-http')) assert.match(result.status, /\(HTTP 400\)$/);
        } else if (name === 'duplicate') {
          assert.equal(result.status, 'bgInfoNoNewHighlights');
          assert.ok(!requests.some(request => request.method === 'PATCH'));
        } else if (['update', 'count-http', 'count-network'].includes(name)) {
          assert.equal(result.status, 'bgStatusUpdatedBook');
          const appended = requests.find(request => request.url.endsWith('/children'));
          assert.ok(appended.body.includes(exportData.highlights[0].text));
          assert.ok(appended.body.includes(exportData.highlights[0].note));
        } else {
          assert.equal(result.status, 'bgStatusExportSuccess');
          const created = JSON.parse(requests.find(request => request.url.endsWith('/pages')).body);
          assert.equal(created.properties.Title.title[0].text.content, exportData.title);
          assert.equal(created.properties.Author.rich_text[0].text.content, exportData.author);
          for (const field of ['text', 'note', 'chapter']) assert.ok(JSON.stringify(created.children).includes(exportData.highlights[0][field]));
          assert.equal(created.cover?.external.url || '', name === 'cover' ? coverURL : '');
          if (name !== 'cache-error') {
            const cached = Object.values(stored.srs_vault.highlights);
            assert.equal(cached.length, 1);
            assert.equal(cached[0].bookTitle, exportData.title);
            assert.equal(cached[0].note, exportData.highlights[0].note);
          }
        }
        assertPrivateLogs();
      });
    }

    function assertPrivateLogs() {
      for (const arg of logs.flat()) {
        assert.ok(['string', 'number'].includes(typeof arg), 'Console received an object');
        assert.ok(!String(arg).includes(privateText), 'Console received private reading data');
        assert.ok(!String(arg).includes(asin), 'Console received a private book identifier');
      }
    }

    const send = async (message, sender = notebookSender) => {
      const result = await new Promise(resolve => handler(message, sender, resolve));
      await setImmediate();
      return result;
    };

    const withCover = { ...exportData, amazonLink: `https://www.amazon.com/dp/${asin}` };
    for (const [origin, allowed] of [
      ['https://images-na.ssl-images-amazon.com', true],
      ['https://images-eu.ssl-images-amazon.com', true],
      ['https://images-fe.ssl-images-amazon.com', true],
      ['https://m.media-amazon.com.example.org', false],
      ['https://example.org', false],
      ['http://m.media-amazon.com', false],
      ['https://user@m.media-amazon.com', false],
      ['https://m.media-amazon.com:8443', false],
    ]) {
      await t.test(`checks extracted cover origin ${origin}`, async t => {
        const image = origin + '/images/I/book_SL1500_.jpg';
        const fetch = globalThis.fetch;
        t.mock.method(globalThis, 'fetch', (url, options) => url.includes('/dp/')
          ? new Response(`<img src="${image}">`)
          : fetch(url, options));
        const result = await send({ action: 'sendToNotion', data: withCover });
        assert.equal(result.status, 'bgStatusExportSuccess');
        const page = JSON.parse(requests.find(r => r.url.endsWith('/pages')).body);
        assert.deepEqual(page.cover, allowed ? { type: 'external', external: { url: image } } : null);
      });
    }

    for (const [label, data, settings] of [
      ['missing data', undefined],
      ['invalid database ID', withCover, { databaseId: databaseId + '/extra' }],
      ['non-string database ID', withCover, { databaseId: [databaseId] }],
      ['blank token', withCover, { token: ' ' }],
      ['invalid property name', withCover, { authorProperty: {} }],
      ['blank title', { ...withCover, title: ' ' }],
      ['oversized title', { ...withCover, title: 'x'.repeat(2001) }],
      ['invalid author', { ...withCover, author: [] }],
      ['non-array highlights', { ...withCover, highlights: { length: 1 } }],
      ['sparse highlights', { ...withCover, highlights: Array(1) }],
      ['missing highlight', { ...withCover, highlights: [...exportData.highlights, null] }],
      ['blank highlight', { ...withCover, highlights: [{ text: '  ' }] }],
      ['invalid note', { ...withCover, highlights: [{ text: privateText, note: {} }] }],
      ['invalid color', { ...withCover, highlights: [{ text: privateText, color: 1 }] }],
      ['invalid chapter', { ...withCover, highlights: [{ text: privateText, chapter: [] }] }],
      ['oversized chapter', { ...withCover, highlights: [{ text: privateText, chapter: 'x'.repeat(2001) }] }],
      ['non-array bookmarks', { ...withCover, bookmarks: {} }],
      ['missing bookmark', { ...withCover, bookmarks: [null] }],
      ['invalid bookmark location', { ...withCover, bookmarks: [{ location: 42 }] }],
      ['oversized bookmark with prefix', { ...withCover, bookmarks: [{ location: 'x'.repeat(1990) }] }],
      ['invalid bookmark text', { ...withCover, bookmarks: [{ text: {} }] }],
    ]) {
      await t.test(`rejects export before cover or Notion requests: ${label}`, async () => {
        Object.assign(stored, settings);
        const result = await send({ action: 'sendToNotion', data });
        assert.equal(requests.length, 0);
        assert.equal(storageActivity.writes, 0);
        if (settings) assert.match(result.status, /^(Error:|bgError)/);
        else assert.equal(result.status, 'Error: Invalid Kindle notebook data');
        assert.ok(!JSON.stringify([result, logs]).includes(privateText));
      });
    }

    for (const name of ['multiple', 'partial']) {
      await t.test(`stops at the title query for ${name} results`, async () => {
        scenario = name;
        const result = await send({ action: 'sendToNotion', data: exportData });
        assert.equal(result.status, 'Error: Cannot identify a unique Notion page. Check for duplicate titles.');
        assert.equal(requests.length, 1);
        assert.ok(requests[0].url.endsWith('/query'));
      });
    }

    await t.test('rejects a non-UUID Notion page identifier before block requests', async () => {
      scenario = 'bad-page-id';
      const result = await send({ action: 'sendToNotion', data: exportData });
      assert.equal(result.status, 'Error: Invalid Notion page identifier');
      assert.equal(requests.length, 1);
      assert.ok(requests[0].url.endsWith('/query'));
      assert.ok(!JSON.stringify([result, logs]).includes(privateText));
    });

    await t.test('preserves the existing empty notebook message without fetching a cover', async () => {
      const result = await send({ action: 'sendToNotion', data: { ...withCover, highlights: [] } });
      assert.equal(result.status, 'bgErrorNoHighlightsData');
      assert.equal(requests.length, 0);
    });

    await t.test('preserves a UUID, long text and optional fields across export batches', async () => {
      stored.databaseId = databaseId;
      const text = 'x'.repeat(2001);
      const highlights = Array.from({ length: 101 }, (_, i) => ({ text: String(i) }));
      highlights[0] = { text, note: text, color: 'constructor' };
      const data = { ...exportData, author: '', highlights, bookmarks: [{ location: 'Page 42' }] };
      const result = await send({ action: 'sendToNotion', data });
      assert.equal(result.status, 'bgStatusExportSuccess');
      assert.equal(requests[0].url, `https://api.notion.com/v1/data_sources/${databaseId}/query`);
      const page = JSON.parse(requests[1].body);
      assert.equal(page.parent.data_source_id, databaseId);
      assert.equal(page.children[1].quote.color, 'gray_background');
      assert.equal(page.children[1].quote.rich_text.map(r => r.text.content).join(''), text);
      assert.equal(page.children[2].callout.rich_text.slice(2).map(r => r.text.content).join(''), text);
      assert.equal(JSON.parse(requests[2].body).children.at(-1).callout.icon.emoji, '📌');
    });

    const manifest = JSON.parse(readFileSync(new URL(`${browser}/manifest.json`, sourceRoot)));
    const notebookOrigins = manifest.content_scripts[0].matches.map(pattern => new URL(pattern).origin);
    const storeOrigins = manifest.host_permissions.filter(pattern => pattern.startsWith('https://www.amazon.')).map(pattern => new URL(pattern).origin);

    for (const origin of notebookOrigins) {
      await t.test(`allows notebook region ${origin} and strips unrelated query parameters`, async t => {
        t.mock.method(globalThis, 'fetch', async (url, options) => {
          assert.equal(url, `${origin}/notebook?asin=${asin}`);
          assert.equal(options.credentials, 'include');
          assert.equal(options.redirect, 'error');
          assert.ok(options.signal instanceof AbortSignal);
          return new Response(`<p>${privateText}</p>`);
        });
        const result = await send({ action: 'fetchChapterData', url: `${origin}/notebook?asin=${asin}&redirect=https://unrelated.example` }, { ...notebookSender, url: `${origin}/notebook` });
        assert.deepEqual(result, { success: true, html: `<p>${privateText}</p>` });
      });
    }

    const rejectedNotebookRequests = [
      ['non-HTTPS', notebookURL.replace('https:', 'http:')],
      ['suffix hostname', notebookURL.replace('read.amazon.com', 'read.amazon.com.unrelated.example')],
      ['untrusted subdomain', notebookURL.replace('read.amazon.com', 'unrelated.amazon.com')],
      ['store hostname', notebookURL.replace('read.amazon.com', 'www.amazon.com')],
      ['cross-region', notebookURL.replace('read.amazon.com', 'read.amazon.ca')],
      ['userinfo', notebookURL.replace('https://', 'https://user@')],
      ['port', notebookURL.replace('.com/', '.com:8443/')],
      ['fragment', `${notebookURL}#private`],
      ['backslash', notebookURL.replace('/notebook', '\\notebook')],
      ['whitespace', ` ${notebookURL}`],
      ['wrong path', notebookURL.replace('/notebook', '/account')],
      ['path prefix', notebookURL.replace('/notebook', '/notebook/other')],
      ['missing ASIN', notebookSender.url],
      ['invalid ASIN', notebookURL.replace(asin, '../account')],
      ['duplicate ASIN', `${notebookURL}&asin=${asin}`],
      ['non-string', { url: notebookURL }],
      ['foreign extension', notebookURL, { ...notebookSender, id: 'other-extension' }],
      ['missing sender', notebookURL, {}],
      ['extension UI', notebookURL, { id: extensionId, url: `chrome-extension://${extensionId}/popup.html` }],
      ['subframe', notebookURL, { ...notebookSender, frameId: 1 }],
      ['foreign sender page', notebookURL, { ...notebookSender, url: 'https://unrelated.example/notebook' }],
      ['sender outside notebook', notebookURL, { ...notebookSender, url: 'https://read.amazon.com/account' }],
    ];
    for (const [label, url, sender = notebookSender] of rejectedNotebookRequests) {
      await t.test(`rejects notebook ${label} before fetching`, async t => {
        const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(privateText));
        const result = await send({ action: 'fetchChapterData', url }, sender);
        assert.equal(result.success, false);
        assert.equal(fetch.mock.callCount(), 0);
        assert.ok(!JSON.stringify(result).includes(privateText));
      });
    }

    for (const origin of storeOrigins) {
      await t.test(`fetches canonical cover URL for ${origin}`, async t => {
        const notionFetch = globalThis.fetch;
        const visited = [];
        t.mock.method(globalThis, 'fetch', async (url, options) => {
          if (url.startsWith('https://api.notion.com/')) return notionFetch(url, options);
          visited.push(url);
          assert.equal(url, `${origin}/dp/${asin}`);
          assert.equal(options.credentials, 'omit');
          assert.equal(options.redirect, 'error');
          assert.ok(options.signal instanceof AbortSignal);
          return new Response(`<img data-old-hires="${coverURL}">`);
        });
        scenario = 'create';
        const result = await send({ action: 'sendToNotion', data: { ...exportData, amazonLink: `${origin.replace('www.', '')}/dp/${asin}/ref=book?tracking=private` } });
        assert.equal(result.status, 'bgStatusExportSuccess');
        assert.deepEqual(visited, [`${origin}/dp/${asin}`]);
      });
    }

    for (const amazonLink of [
      `https://unrelated.example/amazon/dp/${asin}`,
      `https://www.amazon.com.unrelated.example/dp/${asin}`,
      `https://user@www.amazon.com/dp/${asin}`,
      `http://www.amazon.com/dp/${asin}`,
      `https://www.amazon.com:8443/dp/${asin}`,
      `https://www.amazon.com/account?book=/dp/${asin}`,
      `https://www.amazon.com/dp/${asin}EXTRA`,
      `https://www.amazon.com/dp/${asin}#private`,
      { url: `https://www.amazon.com/dp/${asin}` },
    ]) {
      await t.test(`rejects cover input ${JSON.stringify(amazonLink)}`, async t => {
        const notionFetch = globalThis.fetch;
        const visited = [];
        t.mock.method(globalThis, 'fetch', async (url, options) => {
          if (url.startsWith('https://api.notion.com/')) return notionFetch(url, options);
          visited.push(url);
          return new Response(`<img data-old-hires="${coverURL}">`);
        });
        scenario = 'create';
        const result = await send({ action: 'sendToNotion', data: { ...exportData, amazonLink } });
        assert.equal(result.status, 'bgStatusExportSuccess');
        assert.deepEqual(visited, []);
      });
    }

    await t.test('rejects a redirect without requesting its target', async t => {
      let followed = false;
      t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (options.redirect === 'error') throw new TypeError('Redirect blocked');
        followed = true;
        return new Response(privateText);
      });
      const result = await send({ action: 'fetchChapterData', url: notebookURL });
      assert.equal(result.success, false);
      assert.equal(followed, false);
    });

    await t.test('cover redirects cannot contact a new destination and do not stop the export', async t => {
      const notionFetch = globalThis.fetch;
      let followed = false;
      let attempts = 0;
      t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (url.startsWith('https://api.notion.com/')) return notionFetch(url, options);
        attempts++;
        if (options.redirect === 'error') throw new TypeError('Redirect blocked');
        followed = true;
        return new Response(`<img data-old-hires="${coverURL}">`);
      });
      const result = await send({ action: 'sendToNotion', data: { ...exportData, amazonLink: `https://www.amazon.com/dp/${asin}` } });
      assert.equal(result.status, 'bgStatusExportSuccess');
      assert.equal(followed, false);
      assert.equal(attempts, 3);
      assert.equal(JSON.parse(requests.find(request => request.url.endsWith('/pages')).body).cover, null);
    });

    await t.test('preserves UTF-8 characters split across response chunks', async t => {
      const html = '<p>日本語 • Anotação 🔒</p>';
      const bytes = new TextEncoder().encode(html);
      let offset = 0;
      t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
        pull(controller) {
          if (offset < bytes.length) controller.enqueue(bytes.slice(offset, ++offset));
          else controller.close();
        },
      })));
      assert.deepEqual(await send({ action: 'fetchChapterData', url: notebookURL }), { success: true, html });
    });

    await t.test('accepts an HTML body at the 32 MiB boundary', async t => {
      const chunk = new Uint8Array(8 * 1024 * 1024).fill(97);
      let count = 0;
      t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
        pull(controller) {
          if (++count <= 4) controller.enqueue(chunk);
          else controller.close();
        },
      })));
      const result = await send({ action: 'fetchChapterData', url: notebookURL });
      assert.equal(result.success, true);
      assert.equal(result.html.length, 32 * 1024 * 1024);
    });

    for (const declaredLength of [true, false]) {
      await t.test(`rejects an oversized HTML body (declared length=${declaredLength})`, async t => {
        let cancelled = false;
        let count = 0;
        const chunk = new Uint8Array(8 * 1024 * 1024).fill(97);
        t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
          pull(controller) {
            if (++count <= 6) controller.enqueue(chunk);
            else controller.close();
          },
          cancel() { cancelled = true; },
        }), { headers: declaredLength ? { 'Content-Length': String(48 * 1024 * 1024) } : {} }));
        const result = await send({ action: 'fetchChapterData', url: notebookURL });
        assert.equal(result.success, false);
        assert.equal(cancelled, true);
      });
    }

    for (const stage of ['headers', 'body']) {
      await t.test(`aborts a stalled notebook ${stage} request`, async t => {
        const realSetTimeout = globalThis.setTimeout;
        t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) => realSetTimeout(callback, ms === 10000 ? 10 : ms, ...args));
        let aborted = false;
        t.mock.method(globalThis, 'fetch', async (url, options) => {
          if (stage === 'headers') return new Promise((resolve, reject) => {
            options.signal?.addEventListener('abort', () => { aborted = true; reject(new DOMException('Aborted', 'AbortError')); });
          });
          return new Response(new ReadableStream({
            start(controller) {
              options.signal?.addEventListener('abort', () => { aborted = true; controller.error(new DOMException('Aborted', 'AbortError')); });
            },
          }));
        });
        let guard;
        const result = await Promise.race([
          send({ action: 'fetchChapterData', url: notebookURL }),
          new Promise(resolve => { guard = realSetTimeout(() => resolve({ success: true }), 200); }),
        ]);
        clearTimeout(guard);
        assert.equal(result.success, false);
        assert.equal(aborted, true);
      });
    }

    const uiMessages = [
      { action: 'startOAuth' },
      { action: 'fetchDatabases' },
      { action: 'srs_getDailyReview' },
      { action: 'srs_markReviewed', highlightId: 'test-highlight', reviewAction: 'star' },
      { action: 'srs_getStats' },
      { action: 'srs_getStarred' },
      { action: 'srs_updateSettings', settings: { notificationsEnabled: false } },
      { action: 'srs_clearVault' },
    ];
    function seedVault() {
      stored.srs_vault = {
        highlights: {
          'test-highlight': {
            id: 'test-highlight', bookTitle: exportData.title, ...exportData.highlights[0],
            reviewCount: 0, lastReviewedAt: null, interval: 1, starred: true,
          },
        },
        stats: { totalReviews: 0, currentStreak: 0, lastReviewDate: null, longestStreak: 0 },
        settings: { dailyCount: 5, notificationsEnabled: true },
        todayQueue: [], todayDate: null,
      };
    }

    const popup = { id: extensionId, url: `${extensionRoot}popup.html` };
    for (const action of ['startOAuth', 'fetchDatabases', 'sendToNotion']) {
      for (const failure of ['http', 'network', 'invalid JSON']) {
        await t.test(`${action} keeps ${failure} details out of replies and logs`, async t => {
          const response = new Response(privateText, {
            status: failure === 'http' ? 403 : 200, statusText: privateText,
          });
          const readText = t.mock.method(response, 'text');
          const fetch = t.mock.method(globalThis, 'fetch', async () => {
            if (failure === 'network') throw new Error(privateText);
            return response;
          });
          const exporting = action === 'sendToNotion';
          const result = exporting ? await send({ action, data: exportData }) : await send({ action }, popup);
          assert.equal(fetch.mock.callCount(), 1);
          if (exporting) assert.match(result.status, /^Error: /);
          else assert.equal(result.success, false);
          const message = exporting ? result.status : result.error;
          assert.ok(message && !JSON.stringify(result).includes(privateText));
          assertPrivateLogs();
          if (failure === 'http') {
            assert.match(message, /\(HTTP 403\)$/);
            assert.equal(readText.mock.callCount(), 0);
          }
        });
      }
    }

    if (browser !== 'mozilla') {
      await t.test('limits local storage to trusted extension contexts', () => {
        assert.deepEqual(restrictStorage.mock.calls[0]?.arguments, [{ accessLevel: 'TRUSTED_CONTEXTS' }]);
      });
    }

    const callbackUrl = `https://${extensionId}.chromiumapp.org/oauth`;
    for (const [label, redirect] of [
      ['wrong origin', state => `https://example.com/oauth?state=${state}&code=x`],
      ['wrong path', state => `${callbackUrl}/other?state=${state}&code=x`],
      ['missing state', () => `${callbackUrl}?code=x`],
      ['duplicate state', state => `${callbackUrl}?state=${state}&state=y&code=x`],
      ['duplicate code', state => `${callbackUrl}?state=${state}&code=x&code=y`],
      ['blank code', state => `${callbackUrl}?state=${state}&code=%20`],
      ['oversized code', state => `${callbackUrl}?state=${state}&code=${'x'.repeat(4097)}`],
      ['error with code', state => `${callbackUrl}?state=${state}&code=x&error=denied`],
      ['fragment', state => `${callbackUrl}?state=${state}&code=x#other`],
      ['state from storage', () => `${callbackUrl}?state=untrusted&code=x`],
    ]) {
      await t.test(`rejects OAuth callback with ${label} before exchange`, async t => {
        t.mock.method(chrome.identity, 'launchWebAuthFlow', ({ url }, callback) => {
          const state = new URL(url).searchParams.get('state');
          if (label === 'state from storage') stored.oauth_state = 'untrusted';
          callback(redirect(state));
        });
        const previous = stored.token;
        const result = await send({ action: 'startOAuth' }, popup);
        assert.equal(result.success, false);
        assert.equal(requests.length, 0);
        assert.equal(stored.token, previous);
      });
    }

    await t.test('uses packaged settings and isolates concurrent sign-ins', async t => {
      const attempts = [];
      t.mock.method(chrome.identity, 'launchWebAuthFlow', ({ url }, callback) => {
        const params = new URL(url).searchParams;
        assert.notEqual(params.get('client_id'), 'untrusted');
        attempts.push({ state: params.get('state'), callback });
      });
      const first = send({ action: 'startOAuth' }, popup);
      const second = send({ action: 'startOAuth' }, popup);
      await setImmediate();
      assert.equal(stored.oauth_state, undefined);
      assert.notEqual(attempts[0].state, attempts[1].state);
      attempts[0].callback(`${callbackUrl}?state=${attempts[1].state}&code=x`);
      assert.equal((await first).success, false);
      attempts[1].callback(`${callbackUrl}?state=${attempts[1].state}&code=y`);
      assert.equal((await second).success, true);
      assert.equal(requests.length, 1);
      assert.equal(requests[0].url, 'https://kindle2notion-drab.vercel.app/oauth/token');
      assert.equal(requests[0].redirect, 'error');
    });

    await t.test('keeps the previous token on malformed exchange results', async t => {
      t.mock.method(globalThis, 'fetch', async () => Response.json({ access_token: {} }));
      const previous = stored.token;
      assert.equal((await send({ action: 'startOAuth' }, popup)).success, false);
      assert.equal(stored.token, previous);
    });

    await t.test('keeps browser sign-in errors out of replies and logs', async t => {
      t.mock.method(chrome.identity, 'launchWebAuthFlow', (options, callback) => {
        chrome.runtime.lastError = { message: privateText };
        callback();
        delete chrome.runtime.lastError;
      });
      const result = await send({ action: 'startOAuth' }, popup);
      assert.equal(result.success, false);
      assert.ok(result.error && !result.error.includes(privateText));
      assertPrivateLogs();
      assert.equal(requests.length, 0);
    });

    await t.test('a failed second batch on a new page returns only a safe append error', async t => {
      const fetch = globalThis.fetch;
      t.mock.method(globalThis, 'fetch', (url, options) => url.endsWith('/children')
        ? new Response(privateText, { status: 429, statusText: privateText })
        : fetch(url, options));
      const data = { ...exportData, highlights: Array(101).fill({ text: privateText }) };
      const result = await send({ action: 'sendToNotion', data });
      assert.equal(result.status, 'Error: Failed to append blocks (HTTP 429)');
      assertPrivateLogs();
    });

    const review = { action: 'srs_markReviewed', highlightId: 'test-highlight', reviewAction: 'star' };
    for (const message of [
      { ...review, reviewAction: 'unknown' },
      { ...review, reviewAction: undefined },
      { ...review, highlightId: '' },
      { ...review, highlightId: ['test-highlight'] },
      { action: 'srs_getDailyReview', count: -1 },
      { action: 'srs_getDailyReview', count: 1.5 },
      { action: 'srs_getDailyReview', count: '2' },
      { action: 'srs_updateSettings', settings: null },
      { action: 'srs_updateSettings', settings: [] },
      { action: 'srs_updateSettings', settings: {} },
      { action: 'srs_updateSettings', settings: { dailyCount: 0 } },
      { action: 'srs_updateSettings', settings: { dailyCount: Number.MAX_SAFE_INTEGER + 1 } },
      { action: 'srs_updateSettings', settings: { notificationsEnabled: 'false' } },
      { action: 'srs_updateSettings', settings: { dailyCount: 3, extra: true } },
    ]) {
      await t.test(`rejects invalid review input without saving ${JSON.stringify(message)}`, async () => {
        seedVault();
        const before = structuredClone(stored);
        const result = await send(message, popup);
        assert.ok(result?.error);
        assert.deepEqual(stored, before);
        assert.equal(storageActivity.writes, 0);
      });
    }

    await t.test('only reviews own records, including when reading a cached queue', async () => {
      seedVault();
      const vault = stored.srs_vault;
      const inherited = { ...vault.highlights['test-highlight'], id: 'inherited' };
      Object.setPrototypeOf(vault.highlights, { inherited });
      vault.todayDate = new Date().toISOString().split('T')[0];
      vault.todayQueue = ['inherited', 'test-highlight'];
      assert.deepEqual(await send({ action: 'srs_getDailyReview' }, popup), [vault.highlights['test-highlight']]);
      assert.equal(await send({ ...review, highlightId: 'inherited' }, popup), null);
      assert.equal(inherited.reviewCount, 0);
      assert.equal(storageActivity.writes, 0);
    });

    await t.test('uses the default for a bad saved count and accepts partial settings', async () => {
      seedVault();
      const vault = stored.srs_vault;
      vault.settings.dailyCount = -1;
      for (let i = 0; i < 6; i++) {
        vault.highlights[i] = { ...vault.highlights['test-highlight'], id: String(i) };
      }
      assert.equal((await send({ action: 'srs_getDailyReview' }, popup)).length, 5);
      assert.deepEqual(await send({ action: 'srs_updateSettings', settings: { dailyCount: 2 } }, popup), { success: true });
      assert.deepEqual(vault.settings, { dailyCount: 2, notificationsEnabled: true });
      vault.todayDate = null;
      assert.equal((await send({ action: 'srs_getDailyReview' }, popup)).length, 2);
    });

    for (const [reviewAction, interval] of [['dismiss', 3], ['star', 5], ['forgot', 1]]) {
      await t.test(`preserves ${reviewAction} scheduling`, async () => {
        seedVault();
        const vault = stored.srs_vault;
        vault.highlights['test-highlight'].interval = 2;
        vault.highlights['test-highlight'].starred = false;
        const queue = await send({ action: 'srs_getDailyReview', count: 1 }, popup);
        assert.equal(queue.length, 1);
        const result = await send({ ...review, reviewAction }, popup);
        assert.equal(result.interval, interval);
        assert.equal(result.starred, reviewAction === 'star');
        assert.equal(vault.stats.totalReviews, 1);
        assert.deepEqual(vault.todayQueue, []);
      });
    }

    const untrustedUiSenders = [
      ['Kindle content script', notebookSender],
      ['missing sender metadata', {}],
      ['foreign extension', { id: 'other-extension', url: `${extensionRoot}popup.html` }],
      ['web origin', { id: extensionId, url: 'https://unrelated.example/popup.html' }],
      ['foreign extension host', { id: extensionId, url: extensionRoot.replace('://', '://other-') + 'popup.html' }],
      ['URL prefix spoof', { id: extensionId, url: `${extensionRoot}popup.html/other` }],
      ['unapproved extension page', { id: extensionId, url: `${extensionRoot}other.html` }],
      ['extension subframe', { id: extensionId, frameId: 1, url: `${extensionRoot}popup.html` }],
      ['opaque URL', { id: extensionId, url: 'about:blank' }],
      ['missing URL', { id: extensionId }],
    ];
    for (const message of uiMessages) {
      for (const [label, sender] of untrustedUiSenders) {
        await t.test(`rejects ${message.action} from ${label} without side effects`, async () => {
          seedVault();
          const before = structuredClone(stored);
          // A claimed sender in the payload must not override browser-supplied metadata.
          const result = await send({ ...message, sender: { id: extensionId, url: `${extensionRoot}popup.html` } }, sender);
          assert.deepEqual(result, { success: false, error: 'Unauthorized request' });
          assert.deepEqual(stored, before);
          assert.deepEqual(storageActivity, { reads: 0, writes: 0, removes: 0 });
          assert.equal(loginAttempts, 0);
          assert.equal(requests.length, 0);
        });
      }
      for (const page of ['popup.html', 'onboarding.html']) {
        await t.test(`allows ${message.action} from ${page}`, async () => {
          seedVault();
          const result = await send(message, { id: extensionId, url: `${extensionRoot}${page}` });
          switch (message.action) {
            case 'startOAuth':
              assert.equal(result.success, true);
              assert.equal(loginAttempts, 1);
              assert.equal(stored.token, 'synthetic-oauth-token');
              assert.equal(stored.oauth_state, undefined);
              break;
            case 'fetchDatabases':
              assert.deepEqual(result, { success: true, databases: [] });
              assert.equal(requests.length, 1);
              break;
            case 'srs_getDailyReview':
            case 'srs_getStarred':
              assert.equal(result[0].text, exportData.highlights[0].text);
              break;
            case 'srs_markReviewed':
              assert.equal(result.reviewCount, 1);
              assert.equal(result.starred, true);
              break;
            case 'srs_getStats':
              assert.equal(result.totalHighlights, 1);
              break;
            case 'srs_updateSettings':
              assert.equal(result.success, true);
              assert.equal(stored.srs_vault.settings.notificationsEnabled, false);
              break;
            case 'srs_clearVault':
              assert.equal(result.success, true);
              assert.equal(stored.srs_vault, undefined);
              break;
          }
        });
      }
    }

    await t.test('allows the popup opened in its own browser tab with query and fragment', async () => {
      seedVault();
      const result = await send({ action: 'srs_getStats' }, { id: extensionId, tab: { id: 2 }, frameId: 0, url: `${extensionRoot}popup.html?view=review#daily` });
      assert.equal(result.totalHighlights, 1);
    });

    for (const sender of [undefined, {}, { id: extensionId, url: `${extensionRoot}popup.html` }, { ...notebookSender, id: 'other-extension' }, { ...notebookSender, frameId: 1 }, { ...notebookSender, url: 'https://read.amazon.com/account' }]) {
      await t.test(`rejects sendToNotion from an unauthorized sender ${JSON.stringify(sender)}`, async () => {
        const result = await new Promise(resolve => handler({ action: 'sendToNotion', data: exportData }, sender, resolve));
        assert.deepEqual(result, { success: false, error: 'Unauthorized request' });
        assert.equal(requests.length, 0);
        assert.deepEqual(storageActivity, { reads: 0, writes: 0, removes: 0 });
      });
    }

    for (const message of [null, [], 'startOAuth', {}, { action: 'unknown' }]) {
      await t.test(`rejects malformed or unknown message ${JSON.stringify(message)}`, async () => {
        const replies = [];
        assert.equal(handler(message, notebookSender, reply => replies.push(reply)), false);
        assert.deepEqual(replies, [{ success: false, error: 'Unauthorized request' }]);
        assert.deepEqual(storageActivity, { reads: 0, writes: 0, removes: 0 });
        assert.equal(requests.length, 0);
      });
    }
  });
}
