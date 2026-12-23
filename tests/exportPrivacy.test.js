const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const privateValues = {
  title: 'PRIVATE_BOOK_TITLE',
  author: 'PRIVATE_BOOK_AUTHOR',
  chapter: 'PRIVATE_CHAPTER',
  text: 'PRIVATE_HIGHLIGHT_TEXT',
  note: 'PRIVATE_PERSONAL_NOTE',
  bookmark: 'PRIVATE_BOOKMARK_TEXT',
  asin: 'B0PRIVATE1',
  error: 'PRIVATE_PROVIDER_ERROR',
};

const notebook = `
  <h3 class="kp-notebook-metadata">${privateValues.title}</h3>
  <p class="kp-notebook-metadata kp-notebook-author">${privateValues.author}</p>
  <p class="kp-notebook-metadata">${privateValues.author}</p>
  <span id="kp-notebook-highlights-count">1</span>
  <span id="kp-notebook-notes-count">1</span>
  <div class="notebook-chapter"><h2 class="notebook-chapter--title">${privateValues.chapter}</h2></div>
  <div class="notebook-editable-item kp-notebook-row-separator">
    <div id="annotationHighlightHeader">Blue highlight | Page: 42</div>
    <div class="kp-notebook-highlight kp-notebook-highlight-blue"><span id="highlight">${privateValues.text}</span></div>
    <div class="kp-notebook-note"><span id="note">${privateValues.note}</span></div>
  </div>
  <div class="notebook-editable-item">
    <p class="grouped-annotation_title">Bookmarks • Page 99</p>
    <p class="notebook-editable-item-black">${privateValues.bookmark}</p>
  </div>`;

describe.each(['chrome', 'edge', 'mozilla'])('%s export diagnostics', browser => {
  let logs;
  let chrome;
  const popup = { id: 'extension', url: 'chrome-extension://extension/popup.html' };

  beforeEach(() => {
    document.body.innerHTML = notebook;
    logs = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    chrome = {
      runtime: {
        id: popup.id,
        getURL: path => 'chrome-extension://extension/' + path,
        onMessage: { addListener: jest.fn() },
        sendMessage: jest.fn((message, callback) => callback({ status: 'Export complete' })),
      },
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  function loadScript(filename, context) {
    context ??= vm.createContext({
      document, DOMParser, URL, URLSearchParams, setTimeout, clearTimeout,
      window: { location: new URL(`https://read.amazon.com/notebook?asin=${privateValues.asin}`) },
      chrome, console: logs,
    });
    const source = fs.readFileSync(path.join(__dirname, '..', 'source', browser, filename), 'utf8');
    vm.runInContext(source, context, { filename });
    return context;
  }

  function expectPrivateLogs() {
    for (const logger of Object.values(logs)) {
      for (const args of logger.mock.calls) {
        for (const arg of args) {
          // DOM nodes, messages and error objects must never reach the console.
          expect(['string', 'number']).toContain(typeof arg);
          for (const value of Object.values(privateValues)) {
            expect(String(arg)).not.toContain(value);
          }
        }
      }
    }
  }

  test('only accepts notebook actions from the extension popup', () => {
    loadScript('batchExport.js', loadScript('contentScript.js'));
    const [[single], [batch]] = chrome.runtime.onMessage.addListener.mock.calls;
    const reply = jest.fn();
    for (const sender of [{}, { ...popup, id: 'other' }, { ...popup, frameId: 1 }, { ...popup, url: 'https://example.org/popup.html' }]) {
      expect(single({ action: 'export' }, sender, reply)).toBe(false);
      expect(batch({ action: 'batchScan' }, sender, reply)).toBe(false);
    }
    expect(reply).not.toHaveBeenCalled();
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    batch({ action: 'batchScan' }, popup, reply);
    expect(reply).toHaveBeenCalledWith({ success: true, books: [] });
    const bookInfo = { title: 'Book', author: 'Author', asin: privateValues.asin };
    const item = { action: 'batchExportItem', bookInfo, url: 'https://example.org/' };
    expect(batch(item, popup, reply)).toBe(false);
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    item.url = 'https://read.amazon.com/notebook?asin=' + bookInfo.asin;
    expect(batch(item, popup, reply)).toBe(true);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'fetchChapterData', url: item.url }, expect.any(Function));
  });

  test('exports full notebook data without logging it', () => {
    loadScript('contentScript.js');
    const handler = chrome.runtime.onMessage.addListener.mock.calls[0][0];
    const reply = jest.fn();
    expect(handler({ action: 'export' }, popup, reply)).toBe(true);
    const { data } = chrome.runtime.sendMessage.mock.calls[0][0];
    expect(data).toMatchObject({
      title: privateValues.title, author: privateValues.author,
      amazonLink: `https://www.amazon.com/dp/${privateValues.asin}`,
      highlightCount: '1', noteCount: '1',
      highlights: [{ text: privateValues.text, note: privateValues.note, chapter: privateValues.chapter, location: 'Page 42', color: 'blue' }],
      bookmarks: [{ text: privateValues.bookmark, chapter: privateValues.chapter, location: 'Page 99' }],
    });
    expect(reply).toHaveBeenCalledWith({ status: 'Export complete' });
    expectPrivateLogs();
  });

  test('parses chapter and bookmark content without diagnostic snippets', () => {
    const context = loadScript('contentScript.js');
    const parsed = context.parseChapterDataFromHTML(`<title>${privateValues.title}</title>${notebook}`);
    expect(parsed.chapterMap[privateValues.text]).toBe(privateValues.chapter);
    expect(parsed.bookmarks).toEqual([expect.objectContaining({ text: privateValues.bookmark, chapter: privateValues.chapter })]);
    const fallback = context.parseChapterDataFromHTML(`<h2 class="chapter-title">${privateValues.chapter}</h2>`);
    expect(fallback).toEqual({ chapterMap: {}, bookmarks: [] });
    expectPrivateLogs();
  });

  test.each([false, true])('does not log private response or transport errors (transport=%s)', transportError => {
    chrome.runtime.sendMessage.mockImplementation((message, callback) => {
      if (transportError) chrome.runtime.lastError = { message: privateValues.error };
      callback({ status: `Error: ${privateValues.error}` });
    });
    loadScript('contentScript.js');
    const reply = jest.fn();
    chrome.runtime.onMessage.addListener.mock.calls[0][0]({ action: 'export' }, popup, reply);
    expect(reply).toHaveBeenCalledWith({ status: transportError ? 'Error: Failed to send data to background' : `Error: ${privateValues.error}` });
    expectPrivateLogs();
  });

  test('batch retries and failures keep book details out of logs', async () => {
    jest.useFakeTimers();
    document.body.innerHTML = ['batchExportSection', 'batchExportBtn', 'batchProgressPanel', 'batchProgressCount', 'batchProgressFill', 'batchCurrentBook', 'batchSuccessCount', 'batchFailCount', 'cancelBatchBtn', 'export-panel', 'export', 'navigateHighlights'].map(id => `<div id="${id}"></div>`).join('');
    const book = { title: privateValues.title, url: `https://read.amazon.com/notebook?asin=${privateValues.asin}` };
    let batch;
    chrome.tabs = {
      query: jest.fn(async () => [{ id: 1, url: 'https://read.amazon.com/notebook' }]),
      sendMessage: jest.fn((id, message, callback) => {
        if (message.action === 'batchScan') batch = callback({ success: true, books: [book] });
        else callback({ status: `Error: 429 ${privateValues.error}` });
      }),
    };
    let ready;
    jest.spyOn(document, 'addEventListener').mockImplementation((event, listener) => { ready = listener; });
    loadScript('batchExportUI.js');
    await ready();
    document.getElementById('batchExportBtn').click();
    await jest.runAllTimersAsync();
    await batch;
    expect(chrome.tabs.sendMessage.mock.calls.filter(([, message]) => message.action === 'batchExportItem')).toHaveLength(4);
    expect(document.getElementById('batchFailCount').textContent).toBe('1');
    expect(document.getElementById('batchCurrentBook').textContent).toBe('Batch export complete!');
    expectPrivateLogs();
  });
});

test('background exports and review caching preserve content without logging it', () => {
  execFileSync(process.execPath, ['--test', path.join(__dirname, 'exportBackgroundPrivacy.mjs')], {
    timeout: 15000,
    stdio: 'pipe',
  });
}, 20000);
