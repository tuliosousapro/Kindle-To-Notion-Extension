const fs = require('node:fs');
const { setImmediate } = require('node:timers');

describe.each(['chrome', 'edge', 'mozilla'])('%s manual connection', browser => {
  const id = 'a'.repeat(32);
  const load = ext => fs.readFileSync(`source/${browser}/onboarding.${ext}`, 'utf8');
  let fetch, save, button;

  beforeEach(async () => {
    jest.useFakeTimers();
    document.body.innerHTML = load('html');
    save = jest.fn().mockResolvedValue(undefined);
    fetch = jest.fn();
    const chrome = { storage: { local: { get: (_, cb) => cb({}), set: save } } };
    window.I18n = { init: jest.fn(), applyToDOM: jest.fn(), getMessage: key => key };
    const listener = jest.spyOn(document, 'addEventListener').mockImplementation(() => {});
    new Function('chrome', 'fetch', load('js'))(chrome, fetch);
    await listener.mock.calls.find(([event]) => event === 'DOMContentLoaded')[1]();
    listener.mockRestore();
    button = document.querySelector('#test-connection');
    document.querySelector('#onboarding-token').value = ' fake ';
    document.querySelector('#onboarding-database-id').value = id;
  });

  afterEach(() => {
    jest.useRealTimers();
    delete window.I18n;
  });

  test.each(['blank', 'denied', 'offline', 'wrong source', 'storage'])('rejects %s', async failure => {
    if (failure === 'blank') document.querySelector('#onboarding-token').value = ' ';
    if (failure === 'storage') save.mockRejectedValue(new Error('private'));
    if (failure === 'offline') fetch.mockRejectedValue(new Error('private'));
    else fetch.mockResolvedValue({ ok: failure !== 'denied', json: async () => ({
      object: 'data_source', id: failure === 'wrong source' ? 'b'.repeat(32) : id,
    }) });
    button.click();
    await new Promise(setImmediate);
    if (failure === 'blank') expect(fetch).not.toHaveBeenCalled();
    if (failure !== 'storage') expect(save).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
    expect(document.querySelector('.toast-error').textContent).not.toContain('private');
  });

  test('saves once after a matching read', async () => {
    fetch.mockResolvedValue({ ok: true, json: async () => ({ object: 'data_source', id }) });
    button.click();
    button.click();
    expect(save).not.toHaveBeenCalled();
    await new Promise(setImmediate);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('https://api.notion.com/v1/data_sources/' + id,
      expect.objectContaining({ redirect: 'error', headers: expect.objectContaining({ Authorization: 'Bearer fake' }) }));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ token: 'fake', databaseId: id, onboardingCompleted: true }));
    expect(document.querySelector('.toast-success')).toBeTruthy();
  });
});
