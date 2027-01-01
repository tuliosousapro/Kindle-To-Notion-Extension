
async function fetchWithTimeout(url, options = {}, timeout = 10000, readResponse) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { ...options, redirect: 'error', signal: controller.signal });
    // Keep the deadline active while a caller consumes a response body.
    return readResponse ? await readResponse(response) : response;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(`Request timed out after ${timeout / 1000} seconds`, { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

// ========================================
// OAuth Configuration and Handlers
// ========================================
// Custom I18n Storage helper
let customMessages = null;

async function loadCustomI18n() {
  const result = await chrome.storage.local.get(['ui_language']);
  const lang = result.ui_language;
  if (typeof lang === 'string' && /^[a-z]{2}(?:_[A-Z]{2})?$/.test(lang)) {
    try {
      const url = chrome.runtime.getURL(`_locales/${lang}/messages.json`);
      const response = await fetch(url);
      if (response.ok) {
        customMessages = await response.json();
      } else {
        customMessages = null;
      }
    } catch (e) {
      customMessages = null;
    }
  } else {
    customMessages = null;
  }
}

// Background custom I18n helper
function getBgMessage(key, substitutions) {
  if (customMessages && customMessages[key]) {
    let msg = customMessages[key].message;
    if (substitutions) {
      if (!Array.isArray(substitutions)) substitutions = [substitutions];
      // First resolve positional $1$, $2$ etc.
      substitutions.forEach((sub, i) => {
        msg = msg.replace(new RegExp(`\\$${i + 1}\\$`, 'g'), sub);
      });
      // Then resolve named placeholders (e.g. $HIGHLIGHTS$) via the placeholders map
      const placeholders = customMessages[key].placeholders;
      if (placeholders) {
        for (const [name, def] of Object.entries(placeholders)) {
          const idx = parseInt(def.content?.replace('$', ''), 10);
          if (!isNaN(idx) && substitutions[idx - 1] !== undefined) {
            msg = msg.replace(new RegExp(`\\$${name}\\$`, 'gi'), substitutions[idx - 1]);
          }
        }
      }
    }
    return msg;
  }
  return chrome.i18n.getMessage(key, substitutions);
}

// Notebook content scripts communicate through the worker and need no stored credentials.
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })
  .catch(() => console.error('Could not restrict extension storage access'));

loadCustomI18n();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.ui_language) {
    loadCustomI18n();
  }
});

// ========================================
import { OAUTH_CONFIG, getOAuthRedirectUri, buildAuthorizationUrl } from './oauth-config.js';
import { initSRS, cacheHighlights, handleReviewAlarm, getDailyReview, markReviewed, getStats, getStarred, updateSettings, clearVault, SRS_ALARM } from './backend/srs.js';

// Initialize SRS daily review alarm
initSRS();

// Initialize Engagement SRS alarm (checks every 3 days)
const ENGAGEMENT_ALARM = 'k2n-engagement';
(async () => {
  const existing = await chrome.alarms.get(ENGAGEMENT_ALARM);
  if (!existing) {
    chrome.alarms.create(ENGAGEMENT_ALARM, {
      periodInMinutes: 4320,   // 3 days
      delayInMinutes: 180      // First check after 3 hours
    });
    console.log('[Engagement] Alarm registered (3-day cycle).');
  }
})();

// Discard provider error bodies. They can echo credentials or reading data.
async function fetchProvider(url, options) {
  const response = await fetchWithTimeout(url, options);
  if (response.ok) return response;

  await response.body?.cancel();
  const error = new Error('Provider request failed');
  error.status = response.status;
  throw error;
}

// Only a fixed operation label and a numeric HTTP status may reach callers or logs.
function providerFailure(label, error) {
  const status = error?.status;
  const message = Number.isInteger(status) && status >= 400 && status <= 599
    ? `${label} (HTTP ${status})` : label;
  console.error(message);
  return message;
}

// Handle OAuth token exchange via proxy server
async function exchangeCodeForToken(redirectUrl, expectedState) {
  const redirectUri = getOAuthRedirectUri();
  if (typeof redirectUrl !== 'string' || !redirectUrl.startsWith(redirectUri + '?') || redirectUrl.includes('#')) {
    throw new Error('Unexpected OAuth redirect');
  }

  const params = new URL(redirectUrl).searchParams;
  const codes = params.getAll('code');
  const states = params.getAll('state');
  if (params.has('error') || states.length !== 1 || states[0] !== expectedState ||
      codes.length !== 1 || !isNonBlankString(codes[0]) || codes[0].length > 4096) {
    throw new Error('Invalid OAuth callback');
  }

  const response = await fetchProvider(`${OAUTH_CONFIG.proxyServerUrl}/oauth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      code: codes[0],
      redirect_uri: redirectUri
    })
  });

  const data = await response.json();

  if (!isNonBlankString(data?.access_token) || /\s/.test(data.access_token)) {
    throw new Error('No access token received from proxy server');
  }

  return {
    access_token: data.access_token,
    workspace_id: data.workspace_id,
    workspace_name: data.workspace_name,
    bot_id: data.bot_id,
    owner: data.owner
  };
}

// Search for databases in Notion workspace
async function searchNotionDatabases(token) {
  const response = await fetchProvider('https://api.notion.com/v1/search', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Notion-Version': '2025-09-03'
    },
    body: JSON.stringify({
      filter: {
        value: 'data_source',
        property: 'object'
      },
      sort: {
        direction: 'descending',
        timestamp: 'last_edited_time'
      }
    })
  });

  return response.json();
}

// ========================================
// Notion API Helpers
// ========================================

const colorMap = {
  'blue': 'blue_background',
  'yellow': 'yellow_background',
  'green': 'green_background',
  'red': 'red_background',
  'default': 'gray_background',
  'pink': 'pink_background',
  'orange': 'orange_background'
};

// Helper function to group highlights by chapter
function groupHighlightsByChapter(highlights) {
  const groups = new Map();
  const noChapter = [];

  highlights.forEach(highlight => {
    if (highlight.chapter) {
      if (!groups.has(highlight.chapter)) {
        groups.set(highlight.chapter, []);
      }
      groups.get(highlight.chapter).push(highlight);
    } else {
      noChapter.push(highlight);
    }
  });

  return { groups, noChapter };
}

const NOTION_TEXT_LIMIT = 2000;

// Highlights and notes can span rich-text elements. Metadata must fit in one.
function splitTextIntoRichTextElements(content, annotations) {
  if (content.length <= NOTION_TEXT_LIMIT) {
    const el = { text: { content } };
    if (annotations) el.annotations = annotations;
    return [el];
  }
  const elements = [];
  for (let i = 0; i < content.length; i += NOTION_TEXT_LIMIT) {
    const el = { text: { content: content.slice(i, i + NOTION_TEXT_LIMIT) } };
    if (annotations) el.annotations = annotations;
    elements.push(el);
  }
  return elements;
}

// Helper function to create a highlight block with location
function createHighlightBlock(highlight) {
  const { text, color, note, location } = highlight;
  const colorKey = color?.toLowerCase();
  const notionColor = Object.hasOwn(colorMap, colorKey) ? colorMap[colorKey] : colorMap.default;

  const blocks = [];

  // Create quote block with location info — split long text to stay within 2000 char limit
  const richText = splitTextIntoRichTextElements(text);

  // Add location info to the quote if available
  if (location) {
    richText.push(
      { text: { content: '\n' } },
      {
        text: { content: '📍 ' + location },
        annotations: { color: 'gray', italic: true }
      }
    );
  }

  blocks.push({
    type: 'quote',
    quote: {
      rich_text: richText,
      color: notionColor
    }
  });

  // Add note callout if exists
  if (note) {
    blocks.push({
      type: 'callout',
      callout: {
        rich_text: [
          {
            text: { content: 'Note:' },
            annotations: { bold: true, color: 'red' }
          },
          { text: { content: ' ' } },
          ...splitTextIntoRichTextElements(note, { italic: true })
        ],
        icon: {
          type: 'emoji',
          emoji: '🔖'
        }
      }
    });
  }

  return blocks;
}

// Helper function to create bookmark block
function createBookmarkBlock(bookmark) {
  const { location, chapter } = bookmark;

  let content = 'Bookmark';
  if (location) {
    content += ' • ' + location;
  }

  return {
    type: 'callout',
    callout: {
      rich_text: [
        {
          text: { content: content },
          annotations: { bold: true }
        }
      ],
      icon: {
        type: 'emoji',
        emoji: '📌'
      },
      color: 'gray_background'
    }
  };
}

// Helper function to create chapter heading block
function createChapterHeading(chapterName) {
  return {
    type: 'heading_2',
    heading_2: {
      rich_text: [{
        text: { content: chapterName }
      }],
      color: 'default'
    }
  };
}

// Helper function to generate all blocks with chapter grouping
function generateBlocksWithChapterGrouping(highlights, bookmarks = []) {
  const allBlocks = [];
  const { groups, noChapter } = groupHighlightsByChapter(highlights);

  // Add highlights grouped by chapter
  groups.forEach((chapterHighlights, chapterName) => {
    // Add chapter heading
    allBlocks.push(createChapterHeading(chapterName));

    // Add highlights for this chapter
    chapterHighlights.forEach(highlight => {
      allBlocks.push(...createHighlightBlock(highlight));
    });

    // Add bookmarks for this chapter
    bookmarks.filter(b => b.chapter === chapterName).forEach(bookmark => {
      allBlocks.push(createBookmarkBlock(bookmark));
    });
  });

  // Add highlights without chapter
  if (noChapter.length > 0) {
    if (groups.size > 0) {
      // Add separator heading for ungrouped highlights
      allBlocks.push(createChapterHeading(getBgMessage('bgOtherHighlights')));
    }

    noChapter.forEach(highlight => {
      allBlocks.push(...createHighlightBlock(highlight));
    });

    // Add bookmarks without chapter
    bookmarks.filter(b => !b.chapter).forEach(bookmark => {
      allBlocks.push(createBookmarkBlock(bookmark));
    });
  }

  return allBlocks;
}

// Open welcome page on install
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    chrome.tabs.create({
      url: 'https://tuliosousapro.github.io/Kindle-To-Notion-Extension/welcome.html'
    });
  }
});

// These are the notebook/store pairs permitted by the extension manifests.
const AMAZON_REGIONS = {
  'ler.amazon.com.br': 'www.amazon.com.br',
  'read.amazon.com': 'www.amazon.com',
  'read.amazon.ca': 'www.amazon.ca',
  'read.amazon.co.uk': 'www.amazon.co.uk',
  'read.amazon.de': 'www.amazon.de',
  'read.amazon.fr': 'www.amazon.fr',
  'read.amazon.es': 'www.amazon.es',
  'read.amazon.it': 'www.amazon.it',
  'read.amazon.co.jp': 'www.amazon.co.jp',
  'read.amazon.com.au': 'www.amazon.com.au',
  'read.amazon.in': 'www.amazon.in',
  'read.amazon.com.mx': 'www.amazon.com.mx'
};

function parseAmazonUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash ? url : null;
  } catch {
    return null;
  }
}

function getNotebookSenderUrl(sender) {
  const source = parseAmazonUrl(sender?.url);
  if (!source || sender.id !== chrome.runtime.id || !Number.isInteger(sender.tab?.id) || sender.frameId !== 0) return null;
  if (!Object.hasOwn(AMAZON_REGIONS, source.hostname) || !/^\/notebook\/?$/.test(source.pathname)) return null;
  return source;
}

function getNotebookFetchUrl(value, sender) {
  const url = parseAmazonUrl(value);
  const source = getNotebookSenderUrl(sender);
  if (!url || !source || url.origin !== source.origin || !/^\/notebook\/?$/.test(url.pathname)) return null;
  const asins = url.searchParams.getAll('asin');
  if (asins.length !== 1 || !/^[A-Z0-9]{10}$/.test(asins[0])) return null;
  return `${source.origin}/notebook?asin=${asins[0]}`;
}

const COVER_IMAGE_HOSTS = new Set([
  'm.media-amazon.com',
  'images-na.ssl-images-amazon.com',
  'images-eu.ssl-images-amazon.com',
  'images-fe.ssl-images-amazon.com'
]);

function getCoverFetchUrl(value) {
  const url = parseAmazonUrl(value);
  if (!url) return null;
  const hostname = url.hostname.startsWith('www.') ? url.hostname : `www.${url.hostname}`;
  const asin = url.pathname.match(/^\/dp\/([A-Z0-9]{10})(?:\/|$)/)?.[1];
  if (!Object.values(AMAZON_REGIONS).includes(hostname) || !asin) return null;
  return `https://${hostname}/dp/${asin}`;
}

// Bound decoded HTML bytes, including chunked responses without Content-Length.
async function readAmazonHTML(response) {
  const maxBytes = 32 * 1024 * 1024;
  if (response.redirected || response.type === 'opaqueredirect') {
    await response.body?.cancel();
    throw new Error('Unexpected Amazon redirect');
  }
  if (!response.ok) {
    await response.body?.cancel();
    return { response, html: '' };
  }
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new Error('Amazon response exceeds the 32 MiB limit');
  }
  if (!response.body) return { response, html: '' };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let html = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new Error('Amazon response exceeds the 32 MiB limit');
      }
      html += decoder.decode(value, { stream: true });
    }
    return { response, html: html + decoder.decode() };
  } finally {
    reader.releaseLock();
  }
}

function getFallbackDomainUrl(amazonLink, normalizedUrl, retryCount) {
  const asinMatch = amazonLink.match(/\/dp\/([A-Z0-9]{10})/);
  if (!asinMatch) return null;

  const asin = asinMatch[1];
  let altUrl = null;

  if (retryCount === 0) {
    altUrl = `https://www.amazon.com.br/dp/${asin}`;
  } else if (retryCount === 1) {
    altUrl = `https://www.amazon.com/dp/${asin}`;
  }

  if (altUrl && altUrl !== normalizedUrl) {
    return altUrl;
  }
  return null;
}

async function fetchHighResCover(amazonLink, retryCount = 0) {
  const maxRetries = 2;

  try {
    const normalizedUrl = getCoverFetchUrl(amazonLink);
    if (!normalizedUrl) {
      console.warn('Invalid Amazon link');
      return '';
    }

    console.log(`Cover fetch attempt ${retryCount + 1}/${maxRetries + 1}`);

    const { response, html: text } = await fetchWithTimeout(normalizedUrl, {
      method: 'GET', credentials: 'omit', redirect: 'error'
    }, 10000, readAmazonHTML);
    if (!response.ok) {
      console.warn('Failed to fetch Amazon page:', response.status);

      // Retry with different domain if first attempt failed
      if (retryCount < maxRetries) {
        console.log('Retrying with different approach...');
        const altUrl = getFallbackDomainUrl(amazonLink, normalizedUrl, retryCount);
        if (altUrl) {
          return await fetchHighResCover(altUrl, retryCount + 1);
        }
      }
      return '';
    }

    const patterns = [
      /data-old-hires="([^"]*_SL1500_\.jpg)"/,
      /"hiRes":"([^"]*_SL1500_\.jpg)"/,
      /src="([^"]*_SL1500_\.jpg)"/,
      /"large":"([^"]*_SL1500_\.jpg)"/
    ];

    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match && match[1]) {
        const coverUrl = parseAmazonUrl(match[1]);
        if (!coverUrl || !COVER_IMAGE_HOSTS.has(coverUrl.hostname)) continue;
        console.log('✅ Fetched high-res cover');
        return coverUrl.href;
      }
    }

    console.warn('❌ High-res cover image not found');

    // Retry with different domain
    if (retryCount < maxRetries) {
      const altUrl = getFallbackDomainUrl(amazonLink, normalizedUrl, retryCount);
      if (altUrl) {
        console.log(`Retrying with ${retryCount === 0 ? '.com.br' : '.com'} domain...`);
        return await fetchHighResCover(altUrl, retryCount + 1);
      }
    }

    return '';
  } catch {
    console.error('Error fetching high-res cover');

    // Retry on error
    if (retryCount < maxRetries) {
      console.log(`Retrying due to error (attempt ${retryCount + 2}/${maxRetries + 1})...`);
      await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1s before retry
      return await fetchHighResCover(amazonLink, retryCount + 1);
    }

    return '';
  }
}

function isNonBlankString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNotionId(value) {
  return typeof value === 'string' && /^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(value);
}

function isNotionCursor(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 1024 && !/[\s\\]/.test(value);
}

function isValidExportData(data) {
  const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const fitsField = (value, prefix = '') => typeof value === 'string' && value.length + prefix.length <= NOTION_TEXT_LIMIT;
  const validPosition = (item, prefix) => isRecord(item) &&
    (item.chapter === undefined || fitsField(item.chapter)) &&
    (item.location === undefined || fitsField(item.location, prefix));

  if (!isRecord(data) || !fitsField(data.title) || !data.title.trim() || !fitsField(data.author)) return false;
  const { highlights, bookmarks = [] } = data;
  if (!Array.isArray(highlights) || !Array.isArray(bookmarks) || highlights.length > 10000 || bookmarks.length > 10000) return false;

  for (const highlight of highlights) {
    if (!validPosition(highlight, '📍 ') || !isNonBlankString(highlight.text) || highlight.text.length > 100000 ||
        (highlight.note !== undefined && (typeof highlight.note !== 'string' || highlight.note.length > 100000)) ||
        (highlight.color !== undefined && !fitsField(highlight.color))) return false;
  }
  for (const bookmark of bookmarks) {
    if (!validPosition(bookmark, 'Bookmark • ') ||
        (bookmark.text !== undefined && (typeof bookmark.text !== 'string' || bookmark.text.length > 100000))) return false;
  }
  return true;
}

function isTrustedUiSender(sender) {
  if (sender?.id !== chrome.runtime.id || (sender.frameId !== undefined && sender.frameId !== 0)) return false;
  try {
    const url = new URL(sender.url);
    url.search = '';
    url.hash = '';
    // Compare full extension URLs: Firefox extension origins can serialize as "null".
    return url.href === chrome.runtime.getURL('popup.html') || url.href === chrome.runtime.getURL('onboarding.html');
  } catch {
    return false;
  }
}

const UI_ACTIONS = new Set([
  'startOAuth', 'fetchDatabases', 'srs_getDailyReview', 'srs_markReviewed',
  'srs_getStats', 'srs_getStarred', 'srs_updateSettings', 'srs_clearVault'
]);
const EXPORT_ACTIONS = new Set(['sendToNotion', 'fetchChapterData']);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Use browser-supplied sender metadata; never trust a sender claimed in the payload.
  const validMessage = message && typeof message === 'object' && !Array.isArray(message);
  const authorized = validMessage && (
    (UI_ACTIONS.has(message.action) && isTrustedUiSender(sender)) ||
    (EXPORT_ACTIONS.has(message.action) && getNotebookSenderUrl(sender))
  );
  if (!authorized) {
    sendResponse({ success: false, error: 'Unauthorized request' });
    return false;
  }

  // Handle OAuth initiation
  if (message.action === 'startOAuth') {
    try {
      // Validate OAuth configuration
      if (!OAUTH_CONFIG.clientId || !OAUTH_CONFIG.proxyServerUrl) {
        sendResponse({
          success: false,
          error: getBgMessage('bgErrorOAuthNotConfigured')
        });
        return;
      }

      // Keep the nonce in this callback's closure, separate from other sign-ins.
      const { url, state } = buildAuthorizationUrl();

      // Launch OAuth flow
      chrome.identity.launchWebAuthFlow(
        {
          url: url,
          interactive: true
        },
        async (redirectUrl) => {
          if (chrome.runtime.lastError) {
            sendResponse({
              success: false,
              error: providerFailure('Notion sign-in did not finish')
            });
            return;
          }

          try {
            const tokenData = await exchangeCodeForToken(redirectUrl, state);

            // Save token and workspace info
            await chrome.storage.local.set({
              token: tokenData.access_token,
              workspace_id: tokenData.workspace_id,
              workspace_name: tokenData.workspace_name,
              oauth_authenticated: true
            });

            sendResponse({
              success: true,
              workspace_name: tokenData.workspace_name
            });
          } catch (error) {
            sendResponse({
              success: false,
              error: providerFailure('Retry sign-in', error)
            });
          }
        }
      );
    } catch (error) {
      sendResponse({
        success: false,
        error: providerFailure('Could not start Notion sign-in', error)
      });
    }
    return true; // Keep message channel open for async response
  }

  // Handle fetching databases from Notion
  if (message.action === 'fetchDatabases') {
    (async () => {
      try {
        const { token } = await chrome.storage.local.get(['token']);
        if (!token) {
          sendResponse({
            success: false,
            error: getBgMessage('bgErrorNoAuthToken')
          });
          return;
        }

        console.log('Fetching databases from Notion...');
        const databasesData = await searchNotionDatabases(token);

        console.log(`Found ${databasesData.results.length} databases`);
        sendResponse({
          success: true,
          databases: databasesData.results
        });
      } catch (error) {
        sendResponse({
          success: false,
          error: providerFailure('Failed to fetch databases', error)
        });
      }
    })();
    return true; // Keep message channel open for async response
  }

  // Handle fetching chapter data from new UI page
  if (message.action === 'fetchChapterData') {
    const url = getNotebookFetchUrl(message.url, sender);
    if (!url) {
      sendResponse({ success: false, error: 'Invalid notebook request' });
      return true;
    }
    (async () => {
      try {
        console.log('🌐 Fetching notebook page');

        const { response, html } = await fetchWithTimeout(url, {
          method: 'GET',
          credentials: 'include', // Only the sender's validated notebook origin receives cookies.
          redirect: 'error',
          headers: {
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
          }
        }, 10000, readAmazonHTML);

        console.log('📍 Response status:', response.status);

        if (!response.ok) {
          console.error('❌ Failed to fetch notebook page:', response.status);
          sendResponse({ success: false, error: 'Failed to fetch page' });
          return;
        }

        console.log('✅ Fetched HTML, length:', html.length);

        // Send HTML back to content script for parsing
        // (DOMParser is not available in service workers)
        sendResponse({
          success: true,
          html: html
        });
      } catch (error) {
        sendResponse({ success: false, error: providerFailure('Failed to fetch page', error) });
      }
    })();
    return true; // Keep message channel open for async response
  }

  if (message.action === 'sendToNotion') {
    (async () => {
      try {
        const { token, databaseId, titleProperty, authorProperty } = await chrome.storage.local.get(['token', 'databaseId', 'titleProperty', 'authorProperty']);
        if (!isNonBlankString(token) || !databaseId) {
          sendResponse({ status: getBgMessage('bgErrorMissingTokenOrDb') });
          return;
        }
        // This ID becomes a URL path segment. Accept compact and hyphenated Notion UUIDs.
        if (typeof databaseId !== 'string' || !/^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(databaseId)) {
          sendResponse({ status: 'Error: ' + getBgMessage('toastInvalidDatabaseId') });
          return;
        }
        if (!isNonBlankString(titleProperty) || !isNonBlankString(authorProperty)) {
          console.error('Missing title or author property names');
          sendResponse({ status: getBgMessage('bgErrorMissingProperties') });
          return;
        }

        if (!isValidExportData(message.data)) {
          sendResponse({ status: 'Error: Invalid Kindle notebook data' });
          return;
        }
        const { title, author, amazonLink, highlights, bookmarks } = message.data;
        if (highlights.length === 0) {
          console.warn('No highlights data received');
          sendResponse({ status: getBgMessage('bgErrorNoHighlightsData') });
          return;
        }

        // Fetch high-res cover if amazonLink is provided
        let coverUrl = '';
        if (amazonLink) {
          chrome.runtime.sendMessage({ action: 'progress', status: getBgMessage('bgProgressFetchingCover') });
          coverUrl = await fetchHighResCover(amazonLink);
        }

        chrome.runtime.sendMessage({ action: 'progress', status: getBgMessage('bgProgressCheckingDuplicates') });
        console.log('Sent initial response, proceeding with duplicate check');

        let searchData;
        try {
          // Notion API 2025-09-03: Use /v1/data_sources for querying
          const searchResponse = await fetchProvider('https://api.notion.com/v1/data_sources/' + databaseId + '/query', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${token}`,
              'Content-Type': 'application/json',
              'Notion-Version': '2025-09-03'
            },
            body: JSON.stringify({
              filter: {
                property: titleProperty,
                title: { equals: title }
              }
            })
          });
          searchData = await searchResponse.json();
        } catch (error) {
          sendResponse({ status: providerFailure('Error: Page search failed', error) });
          return;
        }
        if (!Array.isArray(searchData?.results) || searchData.has_more !== false || searchData.results.length > 1) {
          sendResponse({ status: 'Error: Cannot identify a unique Notion page. Check for duplicate titles.' });
          return;
        }

        if (searchData.results.length > 0) {
          const existingPage = searchData.results[0];
          const pageId = existingPage.id;
          if (!isNotionId(pageId)) {
            sendResponse({ status: 'Error: Invalid Notion page identifier' });
            return;
          }
          chrome.runtime.sendMessage({ action: 'progress', status: getBgMessage('bgProgressFetchingHighlights') });
          let allBlocks = [];
          let startCursor = null;

          do {
            let blocksData;
            try {
              if (startCursor && !isNotionCursor(startCursor)) {
                sendResponse({ status: 'Error: Invalid Notion pagination cursor' });
                return;
              }
              const blocksResponse = await fetchProvider('https://api.notion.com/v1/blocks/' + pageId + '/children?page_size=100' + (startCursor ? '&start_cursor=' + encodeURIComponent(startCursor) : ''), {
                headers: {
                  'Authorization': `Bearer ${token}`,
                  'Notion-Version': '2025-09-03'
                }
              });
              blocksData = await blocksResponse.json();
            } catch (error) {
              sendResponse({ status: providerFailure('Error: Could not load blocks', error) });
              return;
            }
            if (!blocksData.results) {
              console.warn('No results in blocks data, stopping pagination');
              break;
            }
            allBlocks = allBlocks.concat(blocksData.results);
            startCursor = blocksData.next_cursor;
          } while (startCursor);

          const existingHighlights = [];
          let countBlockId = null;

          for (let i = 0; i < allBlocks.length; i++) {
            // Check if this is the count block (paragraph with highlight/note count)
            if (allBlocks[i]?.type === 'paragraph' &&
              allBlocks[i].paragraph?.rich_text?.[0]?.text?.content?.match(/\d+\s*Destaque/)) {
              countBlockId = isNotionId(allBlocks[i].id) ? allBlocks[i].id : null;
              console.log('Found count block at index:', i);
              continue;
            }

            if (allBlocks[i]?.type === 'quote' && allBlocks[i].quote?.rich_text?.[0]?.text) {
              // Concatenate all rich_text chunks for the highlight text (long text is split into ≤2000 char chunks)
              // Stop before location elements (which have gray/italic annotations or start with newline)
              const rtElements = allBlocks[i].quote.rich_text;
              let text = '';
              for (const rt of rtElements) {
                if (rt.text?.content === '\n' || rt.annotations?.color === 'gray') break;
                text += rt.text?.content || '';
              }
              let note = '';
              if (allBlocks[i + 1]?.type === 'callout' && allBlocks[i + 1].callout?.rich_text?.length >= 3) {
                // Concatenate all note content chunks (from index 2 onward, skipping "Note:" label and space)
                const noteRt = allBlocks[i + 1].callout.rich_text;
                for (let j = 2; j < noteRt.length; j++) {
                  note += noteRt[j].text?.content || '';
                }
                note = note.trim();
              }
              existingHighlights.push({ text: text.trim(), note: note || '' });
              i += note ? 1 : 0;
            } else if (allBlocks[i]?.type === 'heading_2') {
              // Skip chapter headings
              console.log('Skipping chapter heading at index:', i);
            } else if (allBlocks[i]?.type === 'callout' && allBlocks[i].callout?.icon?.emoji === '📌') {
              // Skip bookmark blocks
              console.log('Skipping bookmark at index:', i);
            } else {
              console.log('Skipping non-quote block or malformed data at index:', i);
            }
          }
          console.log('Total existing highlights count:', existingHighlights.length);

          const newHighlights = highlights.filter(h => !existingHighlights.some(eh => eh.text === h.text.trim() && eh.note === (h.note?.trim() || '')));
          if (newHighlights.length === 0) {
            console.log('No new highlights to add');
            sendResponse({ status: getBgMessage('bgInfoNoNewHighlights') });
            return;
          }

          chrome.runtime.sendMessage({ action: 'progress', status: getBgMessage('bgProgressAppendingHighlights', [newHighlights.length.toString()]) });

          // Update count block if it exists
          if (countBlockId) {
            const totalHighlights = existingHighlights.length + newHighlights.length;
            const totalNotes = highlights.filter(h => h.note).length;
            console.log('Updating count block with', totalHighlights, 'highlights and', totalNotes, 'notes');

            try {
              const updateResponse = await fetchWithTimeout(`https://api.notion.com/v1/blocks/${countBlockId}`, {
                method: 'PATCH',
                headers: {
                  'Authorization': `Bearer ${token}`,
                  'Content-Type': 'application/json',
                  'Notion-Version': '2025-09-03'
                },
                body: JSON.stringify({
                  paragraph: {
                    rich_text: [
                      {
                        text: { content: getBgMessage('bgCountBlock', [totalHighlights.toString(), totalNotes.toString()]) },
                        annotations: { bold: true }
                      }
                    ]
                  }
                })
              });
              if (!updateResponse.ok) {
                console.warn('Failed to update count block:', updateResponse.status);
              } else {
                console.log('Count block updated successfully');
              }
            } catch {
              console.warn('Error updating count block');
              // Don't fail the whole operation if count update fails
            }
          }

          // Use chapter grouping for new highlights
          const newBlocksToAppend = generateBlocksWithChapterGrouping(newHighlights, bookmarks || []);
          console.log(`Generated ${newBlocksToAppend.length} blocks for ${newHighlights.length} highlights`);

          for (let i = 0; i < newBlocksToAppend.length; i += 100) {
            const batch = newBlocksToAppend.slice(i, i + 100);
            console.log(`Appending batch ${Math.floor(i / 100) + 1} of ${Math.ceil(newBlocksToAppend.length / 100)} with ${batch.length} blocks`);
            try {
              await fetchProvider(`https://api.notion.com/v1/blocks/${pageId}/children`, {
                method: 'PATCH',
                headers: {
                  'Authorization': `Bearer ${token}`,
                  'Content-Type': 'application/json',
                  'Notion-Version': '2025-09-03'
                },
                body: JSON.stringify({ children: batch })
              });
            } catch (error) {
              sendResponse({ status: providerFailure('Error: Failed to append blocks', error) });
              return;
            }
          }
          console.log('All append batches completed successfully');
          sendResponse({ status: getBgMessage('bgStatusUpdatedBook', [newHighlights.length.toString(), newHighlights.filter(h => h.note).length.toString()]) });
          return;
        }

        chrome.runtime.sendMessage({ action: 'progress', status: getBgMessage('bgProgressExporting') });

        // Generate all blocks with chapter grouping
        const allChildren = generateBlocksWithChapterGrouping(highlights, bookmarks || []);
        console.log(`Generated ${allChildren.length} blocks for ${highlights.length} highlights`);

        // Count block with language-neutral format
        // If matching this block in the future, use regex: /\d+\s*(?:Highlight|Destaque|Subrayado|Surlignage|Evidenziazione|ハイライト)/i
        const countBlock = {
          type: 'paragraph',
          paragraph: {
            rich_text: [
              {
                text: { content: getBgMessage('bgCountBlock', [highlights.length.toString(), highlights.filter(h => h.note).length.toString()]) },
                annotations: { bold: true }
              }
            ]
          }
        };

        const batches = [];
        const firstBatch = [countBlock, ...allChildren.slice(0, 99)];
        batches.push(firstBatch);
        for (let i = 99; i < allChildren.length; i += 100) {
          batches.push(allChildren.slice(i, i + 100));
        }

        const createPayload = {
          // Notion API 2025-09-03: Use data_source_id for parent
          parent: { type: 'data_source_id', data_source_id: databaseId },
          properties: {
            [titleProperty]: { title: [{ text: { content: title } }] },
            [authorProperty]: { rich_text: [{ text: { content: author } }] }
          },
          cover: coverUrl ? { type: 'external', external: { url: coverUrl } } : null,
          children: firstBatch
        };

        let createData;
        try {
          const createResponse = await fetchProvider('https://api.notion.com/v1/pages', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${token}`,
              'Content-Type': 'application/json',
              'Notion-Version': '2025-09-03'
            },
            body: JSON.stringify(createPayload)
          });
          createData = await createResponse.json();
          if (createData.object !== 'page' || !isNotionId(createData.id)) throw new Error('Invalid page response');
        } catch (error) {
          sendResponse({ status: providerFailure('Error: Failed to create page', error) });
          return;
        }

        const pageId = createData.id;
        console.log('Page created, starting appends');
        for (let i = 1; i < batches.length; i++) {
          console.log(`Appending batch ${i + 1} of ${batches.length}`);
          try {
            await fetchProvider(`https://api.notion.com/v1/blocks/${pageId}/children`, {
              method: 'PATCH',
              headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json',
                'Notion-Version': '2022-06-28'
              },
              body: JSON.stringify({ children: batches[i] })
            });
          } catch (error) {
            sendResponse({ status: providerFailure('Error: Failed to append blocks', error) });
            return;
          }
        }
        console.log('All appends completed successfully');
        sendResponse({ status: getBgMessage('bgStatusExportSuccess', [highlights.length.toString(), highlights.filter(h => h.note).length.toString()]) });

        // Cache highlights in SRS vault for daily review
        cacheHighlights({ title, author, highlights, notionPageId: pageId || createData?.id })
          .catch(() => console.warn('[SRS] Failed to cache highlights'));

      } catch (error) {
        sendResponse({ status: providerFailure('Error: Export failed', error) });
      }
    })();
    return true;
  }

  // ========================================
  // SRS Message Handlers
  // ========================================

  if (message.action === 'srs_getDailyReview') {
    getDailyReview(message.count).then(sendResponse).catch(err => sendResponse({ error: err.message }));
    return true;
  }

  if (message.action === 'srs_markReviewed') {
    if (typeof message.highlightId !== 'string' || !message.highlightId ||
        !['dismiss', 'star', 'forgot'].includes(message.reviewAction)) {
      sendResponse({ error: 'Invalid review request' });
      return false;
    }
    markReviewed(message.highlightId, message.reviewAction).then(sendResponse).catch(err => sendResponse({ error: err.message }));
    return true;
  }

  if (message.action === 'srs_getStats') {
    getStats().then(sendResponse).catch(err => sendResponse({ error: err.message }));
    return true;
  }

  if (message.action === 'srs_getStarred') {
    getStarred().then(sendResponse).catch(err => sendResponse({ error: err.message }));
    return true;
  }

  if (message.action === 'srs_updateSettings') {
    updateSettings(message.settings).then(() => sendResponse({ success: true })).catch(err => sendResponse({ error: err.message }));
    return true;
  }

  if (message.action === 'srs_clearVault') {
    clearVault().then(() => sendResponse({ success: true })).catch(err => sendResponse({ error: err.message }));
    return true;
  }
});

// ========================================
// SRS Alarm & Notification Listeners
// ========================================

chrome.alarms.onAlarm.addListener(async (alarm) => {
  handleReviewAlarm(alarm.name);

  // Engagement SRS alarm
  if (alarm.name === ENGAGEMENT_ALARM) {
    try {
      const state = await new Promise(resolve => {
        chrome.storage.local.get(['engagementSRS'], (r) => resolve(r.engagementSRS));
      });
      if (!state || state.dismissed) return;
      if (Date.now() < state.nextPromptAt) return;

      await loadCustomI18n();
      const type = state.promptCount % 2 === 0 ? 'rate' : 'share';
      const notifId = `k2n-engagement-${type}`;

      if (type === 'rate') {
        chrome.notifications.create(notifId, {
          type: 'basic',
          iconUrl: 'icons/icon96.png',
          title: getBgMessage('engagementRateTitle') || 'Enjoying Kindle to Notion?',
          message: getBgMessage('engagementRateDesc') || 'Your review helps other readers discover this extension.',
          priority: 1
        });
      } else {
        chrome.notifications.create(notifId, {
          type: 'basic',
          iconUrl: 'icons/icon96.png',
          title: getBgMessage('engagementShareTitle') || 'Spread the Word!',
          message: getBgMessage('engagementShareDesc') || 'Know someone who reads on Kindle? Share this extension!',
          priority: 1
        });
      }

      // Advance the SRS interval
      state.promptCount++;
      state.interval = Math.min(
        Math.ceil(state.interval * 1.5),
        30
      );
      state.nextPromptAt = Date.now() + (state.interval * 86_400_000);
      await chrome.storage.local.set({ engagementSRS: state });
      console.log(`[Engagement] Push sent (${type}). Next in ${state.interval} days.`);
    } catch (e) {
      console.error('[Engagement] Alarm handler error:', e);
    }
  }
});

chrome.notifications.onClicked.addListener((notificationId) => {
  if (notificationId === 'k2n-daily-review') {
    chrome.action.openPopup?.() || chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') });
    chrome.notifications.clear(notificationId);
  }

  // Engagement notification clicks
  if (notificationId === 'k2n-engagement-rate') {
    chrome.tabs.create({ url: 'https://chromewebstore.google.com/detail/kindle-to-notion-export-h/camgnmkmolfidaefoidblkkloimnmalo/reviews' });
    chrome.notifications.clear(notificationId);
  }
  if (notificationId === 'k2n-engagement-share') {
    chrome.action.openPopup?.() || chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') });
    chrome.notifications.clear(notificationId);
  }
});
