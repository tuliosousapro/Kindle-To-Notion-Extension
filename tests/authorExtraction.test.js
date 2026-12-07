const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

describe.each(['chrome', 'edge', 'mozilla'])('%s notebook extraction', browser => {
  function parseBatchNotebook(html, notebookUrl) {
    const context = vm.createContext({
      document, DOMParser, URL, window: { location: new URL(notebookUrl) },
      chrome: { runtime: { onMessage: { addListener() {} } } }, console
    });
    for (const file of ['contentScript.js', 'batchExport.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'source', browser, file), 'utf8'), context);
    }
    return context.parseNotebookHTML(html, { title: 'Book', author: 'Author' });
  }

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

  it('extracts a German bookmark from the fetched notebook document', () => {
    const result = parseBatchNotebook(
      '<div class="notebook-editable-item"><p class="grouped-annotation_title">Lesezeichen • Seite 18</p></div>',
      'https://read.amazon.de/notebook'
    );
    expect(result.highlights).toHaveLength(0);
    expect(result.bookmarks).toHaveLength(1);
    expect(result.bookmarks[0].location).toBe('Seite 18');
  });

  it('keeps both annotation layouts and their adjacent notes during batch export', () => {
    const notebook = `
      <div class="kp-notebook-highlight"><span id="highlight">First</span></div><div id="note">First note</div>
      <div data-testid="highlight" class="highlight-color-blue"><span class="highlight-text">Second</span></div>
      <div data-testid="note"><span class="note-text">Second note</span></div>`;
    const result = parseBatchNotebook(notebook, 'https://read.amazon.com/notebook');
    expect(result.highlights.map(({ text, note, color }) => [text, note, color])).toEqual([
      ['First', 'First note', 'default'], ['Second', 'Second note', 'blue']
    ]);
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
    document.body.insertAdjacentHTML('beforeend', `
      <div id="kr-scrubber-bar" aria-label="Page 97"></div>
      <div class="kp-notebook-row-separator"><span id="excerpt"></span>
        <input id="kp-annotation-location" value="42"></div>`);
    expect(context.extractLocation(document.querySelector('#excerpt'))).toBe('Posição 42');
    document.querySelector('#kp-annotation-location').remove();
    expect(context.extractLocation(document.querySelector('#excerpt'))).toBe('');
    handler({ action: 'export' }, {}, jest.fn());
    expect(sendMessage.mock.calls[0][0].data.author).toBe('F. Scott Fitzgerald');
  });
});
