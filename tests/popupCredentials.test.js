const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const byId = id => document.getElementById(id);

describe.each(['chrome', 'edge', 'mozilla'])('%s popup credentials', browser => {
  const root = path.join(__dirname, '..', 'source', browser);
  const oauth = { token: 'worker-token', oauth_authenticated: true, workspace_name: 'Test' };

  async function openPopup(initial = {}) {
    document.body.innerHTML = fs.readFileSync(path.join(root, 'popup.html'), 'utf8');
    const stored = { databaseId: 'a'.repeat(32), ...initial };
    const local = {
      get: (keys, reply) => reply({ ...stored }),
      set: jest.fn((values, reply) => { Object.assign(stored, values); reply?.(); }),
      remove: (keys, reply) => { keys.forEach(key => delete stored[key]); reply(); },
    };
    const runtime = {
      id: 'extension',
      getURL: file => file,
      onMessage: { addListener: jest.fn() },
      sendMessage({ action }, reply) {
        if (action === 'startOAuth') {
          Object.assign(stored, oauth);
          reply({ success: true, workspace_name: oauth.workspace_name });
        } else if (action === 'fetchDatabases') {
          reply({ success: true, databases: [] });
        }
      },
    };
    const create = jest.fn();
    let ready;
    jest.spyOn(document, 'addEventListener').mockImplementationOnce((event, listener) => { ready = listener; });
    vm.runInNewContext(fs.readFileSync(path.join(root, 'popup.js'), 'utf8'), {
      document, setTimeout: jest.fn(), checkEngagement: async () => null,
      chrome: { storage: { local }, runtime, tabs: { create, query: async () => [] } },
      window: { I18n: { init: async () => {}, applyToDOM() {}, getMessage: key => key } },
      fetch: async () => ({ json: async () => ({ version: 'test' }) }),
    });
    await ready();
    return { stored, local, create, receive: runtime.onMessage.addListener.mock.calls[0][0] };
  }

  afterEach(() => jest.restoreAllMocks());

  test('only displays progress text from the extension background', async () => {
    const { receive } = await openPopup();
    const text = document.querySelector('.spinner-text');
    receive({ action: 'progress', status: 'Reading' }, { id: 'extension' });
    receive({ action: 'progress', status: 'Other' }, { id: 'other' });
    receive({ action: 'progress', status: 'Tab' }, { id: 'extension', tab: { id: 1 } });
    receive({ action: 'progress', status: {} }, { id: 'extension' });
    expect(text.textContent).toBe('Reading');
  });

  test('navigation accepts only configured regions, including after storage changes', async () => {
    const { stored, create } = await openPopup({ kindleRegion: 'https://example.org/notebook' });
    const regions = Array.from(byId('kindleRegion').options, option => option.value);
    const fallback = 'https://read.amazon.com/notebook';
    expect(byId('kindleRegion').value).toBe(fallback);
    for (const value of [...regions, stored.kindleRegion, fallback + '?next=other', [fallback], null]) {
      stored.kindleRegion = value;
      const expected = regions.includes(value) ? value : fallback;
      byId('navigateHighlights').click();
      byId('navigateLibrary').click();
      expect(create.mock.calls).toEqual([
        [{ url: expected }], [{ url: expected.replace('/notebook', '/kindle-library') }],
      ]);
      create.mockClear();
    }
  });

  test.each(['', 'old-manual-token'])('Save after OAuth ignores prior input "%s"', async token => {
    const { stored, local } = await openPopup({ token });
    byId('connectNotion').click();
    byId('titleProperty').value = 'Book';
    byId('save').click();
    expect(stored).toMatchObject({ ...oauth, titleProperty: 'Book' });
    expect(local.set.mock.calls[0][0]).not.toHaveProperty('token');
    expect(byId('token').value).toBe('');
  });

  test('reopening settings and expanding manual entry leaves OAuth intact until a token is supplied', async () => {
    const { stored, local } = await openPopup(oauth);
    byId('manualSetupToggle').click();
    expect(byId('token').value).toBe('');
    byId('save').click();
    expect(local.set.mock.calls[0][0]).not.toHaveProperty('token');
    expect(stored.token).toBe(oauth.token);
    byId('token').value = '  manual-token  ';
    byId('save').click();
    expect(stored.token).toBe('manual-token');
  });

  test('collapsing manual setup excludes an unsaved replacement from Save', async () => {
    const { stored } = await openPopup(oauth);
    byId('manualSetupToggle').click();
    byId('token').value = 'draft-token';
    byId('manualSetupToggle').click();
    byId('save').click();
    expect(stored.token).toBe(oauth.token);
  });

  test('disconnect removes the credential and manual setup still requires a token', async () => {
    const { stored, local } = await openPopup(oauth);
    byId('disconnectNotion').click();
    byId('save').click();
    expect(local.set).not.toHaveBeenCalled();
    expect(stored).not.toHaveProperty('token');
    expect(stored).not.toHaveProperty('oauth_authenticated');
    byId('token').value = 'manual-token';
    byId('save').click();
    expect(stored.token).toBe('manual-token');
  });
});
