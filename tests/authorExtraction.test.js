const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/**
 * Test case for author extraction bug in contentScript.js
 */

describe.each(['chrome', 'edge', 'mozilla'])('%s shipped author extraction', browser => {
  beforeEach(() => {
    // Set up the document body to simulate Kindle notebook page
    document.body.innerHTML = `
      <div id="kp-notebook">
        <h3 class="kp-notebook-metadata">The Great Gatsby</h3>
        <p class="a-spacing-none a-spacing-top-micro a-size-base a-color-secondary kp-notebook-selectable kp-notebook-metadata">Your Kindle Notes For:</p>
        <p class="a-spacing-none a-spacing-top-micro a-size-base a-color-secondary kp-notebook-selectable kp-notebook-metadata">F. Scott Fitzgerald</p>
      </div>
    `;
  });

  it('should correctly extract the author instead of the notes prefix', () => {

    let handler;
    const sendMessage = jest.fn((message, callback) => callback({ status: 'done' }));
    const context = vm.createContext({
      document, DOMParser, URL, URLSearchParams,
      window: { location: new URL('https://read.amazon.com/notebook') },
      chrome: { runtime: { onMessage: { addListener: listener => { handler = listener; } }, sendMessage } },
      console: { log: jest.fn(), warn: jest.fn(), error: jest.fn() }
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'source', browser, 'contentScript.js'), 'utf8'), context);
    handler({ action: 'export' }, {}, jest.fn());
    expect(sendMessage.mock.calls[0][0].data.author).toBe('F. Scott Fitzgerald');
  });
});
