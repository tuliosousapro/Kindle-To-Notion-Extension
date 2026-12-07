const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

describe.each(['chrome', 'edge', 'mozilla'])('%s popup settings and shared scripts', browser => {
  let context;
  let stored;
  let chrome;

  beforeEach(async () => {
    jest.useFakeTimers();
    const root = path.join(__dirname, '..', 'source', browser);
    document.body.innerHTML = fs.readFileSync(path.join(root, 'popup.html'), 'utf8');
    stored = { token: 'old-manual-token', databaseId: 'a'.repeat(32), titleProperty: 'Book Title', authorProperty: 'Author' };
    chrome = {
      storage: { local: {
        get: jest.fn((keys, callback) => callback({ ...stored })),
        set: jest.fn((values, callback) => { Object.assign(stored, values); callback?.(); }),
        remove: jest.fn((keys, callback) => { keys.forEach(key => delete stored[key]); callback?.(); }),
      } },
      tabs: { query: jest.fn(async () => [{ id: 1, url: 'https://ler.amazon.com.br/notebook' }]) },
      runtime: {
        getURL: file => file,
        onMessage: { addListener: jest.fn() },
        sendMessage: jest.fn((message, callback) => {
          if (message.action === 'engagement') {
            callback(null);
          } else if (message.action === 'startOAuth') {
            Object.assign(stored, { token: 'new-oauth-token', oauth_authenticated: true, workspace_name: 'Test' });
            callback({ success: true, workspace_name: 'Test' });
          } else if (message.action === 'fetchDatabases') {
            callback({ success: true, databases: [] });
          }
        }),
      },
    };
    let ready;
    jest.spyOn(document, 'addEventListener').mockImplementation((event, listener) => {
      if (event === 'DOMContentLoaded') ready = listener;
    });
    context = vm.createContext({
      document, chrome, URL, setTimeout, clearTimeout, navigator,
      window: { I18n: { init: async () => {}, applyToDOM() {}, getMessage: key => key } },
      fetch: async () => ({ json: async () => ({ version: 'test' }) }),
      console: { log() {}, warn() {}, error() {} },
    });
    for (const file of ['engagement.js', 'popup.js']) {
      vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
    }
    await ready();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('saving after OAuth preserves the worker token despite stale manual input', () => {
    document.getElementById('connectNotion').click();
    document.getElementById('save').click();
    expect(stored.token).toBe('new-oauth-token');
    expect(stored.oauth_authenticated).toBe(true);
  });

  test('manual token entry still saves the supplied credential', () => {
    document.getElementById('token').value = 'replacement-manual-token';
    document.getElementById('save').click();
    expect(stored.token).toBe('replacement-manual-token');
  });

  test('accepts a hyphenated database ID and refuses empty property names', () => {
    document.getElementById('databaseId').value = '12345678-1234-1234-1234-123456789012';
    document.getElementById('save').click();
    expect(stored.databaseId).toBe('12345678123412341234123456789012');
    chrome.storage.local.set.mockClear();
    document.getElementById('titleProperty').value = '  ';
    document.getElementById('save').click();
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  test('disconnect hides the previous workspace database picker', () => {
    document.getElementById('databasePickerGroup').style.display = '';
    document.getElementById('disconnectNotion').click();
    expect(document.getElementById('databasePickerGroup').style.display).toBe('none');
    expect(stored.token).toBeUndefined();
  });

  test('reviews advance once, only after a successful storage response', async () => {
    let finishReview;
    chrome.runtime.sendMessage.mockImplementation((message, callback) => {
      if (message.action === 'srs_getDailyReview') callback([{ id: 'one', text: 'first' }, { id: 'two', text: 'second' }]);
      if (message.action === 'srs_getStats') callback({});
      if (message.action === 'srs_markReviewed') finishReview = callback;
    });
    document.getElementById('tab-review-btn').click();
    document.getElementById('reviewDismiss').click();
    document.getElementById('reviewDismiss').click();
    expect(chrome.runtime.sendMessage.mock.calls.filter(([m]) => m.action === 'srs_markReviewed')).toHaveLength(1);
    finishReview({ error: 'Storage failed' });
    await jest.runAllTimersAsync();
    expect(document.getElementById('reviewProgress').textContent).toBe('1 / 2');
    document.getElementById('reviewDismiss').click();
    finishReview({ id: 'one' });
    await jest.runAllTimersAsync();
    expect(document.getElementById('reviewProgress').textContent).toBe('2 / 2');
  });

  test('recognizes the Brazilian notebook and preserves shared engagement functions', async () => {
    expect(document.getElementById('amazonStatusDot').classList.contains('connected')).toBe(true);
    await context.seedEngagement();
    await context.checkEngagement();
    await context.recordEngagementShown();
    await context.snoozeEngagement();
    await context.dismissEngagement();
    expect(context.chrome.runtime.sendMessage.mock.calls.slice(-5).map(([message]) => message.operation))
      .toEqual(['seed', 'check', 'claim', 'snooze', 'dismiss']);
    expect(typeof context.copyShareLink).toBe('function');
  });
});

describe.each(['chrome', 'edge', 'mozilla'])('%s manual onboarding validation', browser => {
  afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

  test('rejects missing credentials and whitespace-only properties before saving', async () => {
    jest.useFakeTimers();
    const root = path.join(__dirname, '..', 'source', browser);
    document.body.innerHTML = fs.readFileSync(path.join(root, 'onboarding.html'), 'utf8');
    let ready;
    jest.spyOn(document, 'addEventListener').mockImplementation((event, listener) => {
      if (event === 'DOMContentLoaded') ready = listener;
    });
    const set = jest.fn((values, callback) => callback?.());
    const context = vm.createContext({
      document, setTimeout, requestAnimationFrame: fn => fn(),
      window: { location: {}, I18n: { init: async () => {}, applyToDOM() {}, getMessage: key => key } },
      chrome: { runtime: {}, storage: { local: { get: (keys, callback) => callback({}), set } } },
    });
    vm.runInContext(fs.readFileSync(path.join(root, 'onboarding.js'), 'utf8'), context);
    await ready();
    document.getElementById('onboarding-database-id').value = 'a'.repeat(32);
    document.getElementById('save-settings').click();
    await jest.runAllTimersAsync();
    expect(set).not.toHaveBeenCalled();
    document.getElementById('onboarding-token').value = 'synthetic-token';
    document.getElementById('onboarding-title-prop').value = ' ';
    document.getElementById('save-settings').click();
    await jest.runAllTimersAsync();
    expect(set).not.toHaveBeenCalled();
    document.getElementById('onboarding-title-prop').value = 'Book Title';
    const button = document.getElementById('save-settings');
    context.chrome.runtime.lastError = { message: 'Write failed' };
    button.click();
    expect(button.disabled).toBe(false);
    expect(context.window.location.href).toBeUndefined();
    expect(document.body.textContent).toContain('onboardingSaveFailed');
    delete context.chrome.runtime.lastError;
    document.getElementById('save-settings').click();
    await jest.runAllTimersAsync();
    expect(context.window.location.href).toBe('popup.html');
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ token: 'synthetic-token', databaseId: 'a'.repeat(32) }), expect.any(Function));
  });
});
