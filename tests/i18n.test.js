const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/**
 * Test case for XSS vulnerability mitigation in i18n
 */

describe.each(['chrome', 'edge', 'mozilla'])('%s shipped I18n', browser => {
  let setSafeHTML;
  let context;
  beforeEach(() => {
    context = vm.createContext({ document, DOMParser, Node, URL, window: { location: window.location },
      chrome: { i18n: { getMessage: jest.fn(() => 'native fallback') } } });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'source', browser, 'i18n.js'), 'utf8'), context);
    setSafeHTML = context.setSafeHTML;
    document.body.innerHTML = '<div data-i18n="test"></div>';
  });

  it('should allow simple allowed tags', () => {
    const el = document.querySelector('div');
    setSafeHTML(el, 'Hello <b>World</b> <i>Test</i>');
    expect(el.innerHTML).toBe('Hello <b>World</b> <i>Test</i>');
  });

  it('should strip disallowed tags but keep inner text', () => {
    const el = document.querySelector('div');
    setSafeHTML(el, 'Hello <script>alert(1)</script> <img src="x" onerror="alert(2)"> World');
    expect(el.innerHTML).toBe('Hello alert(1)  World'); // <script> inner text is kept
  });

  it('should process A tags properly and sanitize attributes', () => {
    const el = document.querySelector('div');
    setSafeHTML(el, 'Click <a href="https://example.com" onclick="alert(1)">Here</a>');

    const a = el.querySelector('a');
    expect(a).not.toBeNull();
    expect(a.getAttribute('href')).toBe('https://example.com');
    expect(a.hasAttribute('onclick')).toBe(false);
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('should block javascript: protocols in A tags', () => {
    const el = document.querySelector('div');
    setSafeHTML(el, '<a href="javascript:alert(1)">XSS</a>');

    const a = el.querySelector('a');
    expect(a).not.toBeNull();
    expect(a.hasAttribute('href')).toBe(false);
  });

  it('should block javascript: protocols with leading whitespaces', () => {
    const el = document.querySelector('div');
    setSafeHTML(el, '<a href=" javascript:alert(1)">XSS</a>');

    const a = el.querySelector('a');
    expect(a).not.toBeNull();
    expect(a.hasAttribute('href')).toBe(false);
  });

  it('should block javascript: protocols with control characters', () => {
    const el = document.querySelector('div');
    setSafeHTML(el, '<a href="java\x09script:alert(1)">XSS</a>');

    const a = el.querySelector('a');
    expect(a).not.toBeNull();
    expect(a.hasAttribute('href')).toBe(false);
  });

  it('resolves actual locale placeholders and treats substitutions literally', () => {
    const messages = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'source', browser, '_locales/en/messages.json'), 'utf8'));
    context.window.I18n.customMessages = messages;
    expect(context.window.I18n.getMessage('bgCountBlock', ['2', '1'])).toBe('2 Highlight(s) | 1 Note(s)');
    context.window.I18n.customMessages = {
      sample: { message: '$VALUE$ / $1$', placeholders: { value: { content: '$1' } } }
    };
    expect(context.window.I18n.getMessage('sample', ['$&'])).toBe('$& / $&');
    expect(context.window.I18n.getMessage('missing')).toBe('native fallback');
  });
});
