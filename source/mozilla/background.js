
async function fetchWithTimeout(url, options = {}, timeout = 10000, readResponse) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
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

async function fetchNotionWithTimeout(url, options = {}) {
  return fetchWithTimeout(url, options, 10000, async response => {
    const body = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      text: async () => body,
      json: async () => JSON.parse(body)
    };
  });
}

// ========================================
// OAuth Configuration and Handlers
// ========================================
// Custom I18n Storage helper
let customMessages = null;

async function loadCustomI18n() {
  const result = await chrome.storage.local.get(['ui_language']);
  const lang = result.ui_language;
  if (lang && lang !== 'browser_default') {
    try {
      const url = chrome.runtime.getURL(`_locales/${lang}/messages.json`);
      const response = await fetch(url);
      if (response.ok) {
        customMessages = await response.json();
      } else {
        customMessages = null;
      }
    } catch {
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

// Ensure it loads early
loadCustomI18n();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.ui_language) {
    loadCustomI18n();
  }
});

// ========================================
import { OAUTH_CONFIG, getOAuthRedirectUri, buildAuthorizationUrl } from './oauth-config.js';
import { createQueue } from './backend/queue.js';
import { initSRS, cacheHighlights, handleReviewAlarm, getDailyReview, markReviewed, getStats, getStarred, updateSettings, clearVault } from './backend/srs.js';

// Load OAuth configuration from storage (allows overriding defaults)
async function loadOAuthConfig() {
  const result = await chrome.storage.local.get(['oauthClientId', 'oauthProxyUrl']);
  if (result.oauthClientId) OAUTH_CONFIG.clientId = result.oauthClientId;
  if (result.oauthProxyUrl) OAUTH_CONFIG.proxyServerUrl = result.oauthProxyUrl;
}

// Initialize OAuth config on startup
loadOAuthConfig();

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

// Handle OAuth token exchange via proxy server
async function exchangeCodeForToken(code, state, savedState) {
  // Verify state matches (CSRF protection)
  if (state !== savedState) {
    throw new Error('OAuth state mismatch - possible CSRF attack');
  }

  const redirectUri = getOAuthRedirectUri();

  try {
    // Call proxy server to exchange code for token
    const response = await fetchWithTimeout(`${OAUTH_CONFIG.proxyServerUrl}/oauth/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        code: code,
        redirect_uri: redirectUri
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Token exchange failed: ${errorText}`);
    }

    const data = await response.json();

    if (!data.access_token) {
      throw new Error('No access token received from proxy server');
    }

    return {
      access_token: data.access_token,
      workspace_id: data.workspace_id,
      workspace_name: data.workspace_name,
      bot_id: data.bot_id,
      owner: data.owner
    };
  } catch (error) {
    console.error('Token exchange error:', error);
    throw error;
  }
}

// Search for databases in Notion workspace
async function searchNotionDatabases(token) {
  try {
    const results = [];
    let startCursor;
    let searchData;
    do {
      const response = await fetchNotionWithTimeout('https://api.notion.com/v1/search', {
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
          },
          ...(startCursor ? { start_cursor: startCursor } : {})
        })
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to search databases: ${errorText}`);
      }

      searchData = await response.json();
      results.push(...(searchData.results || []));
      if (searchData.has_more && !searchData.next_cursor) {
        throw new Error('Database search returned more results without a cursor');
      }
      startCursor = searchData.has_more ? searchData.next_cursor : undefined;
    } while (startCursor);

    return { ...searchData, results };
  } catch (error) {
    console.error('Database search error:', error);
    throw error;
  }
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

// Helper: split text into chunks of maxLen to respect Notion's 2000 char limit per rich_text element
function splitTextIntoRichTextElements(content, annotations) {
  const MAX_LEN = 2000;
  if (content.length <= MAX_LEN) {
    const el = { text: { content } };
    if (annotations) el.annotations = annotations;
    return [el];
  }
  const elements = [];
  for (let i = 0; i < content.length; i += MAX_LEN) {
    const el = { text: { content: content.slice(i, i + MAX_LEN) } };
    if (annotations) el.annotations = annotations;
    elements.push(el);
  }
  return elements;
}

// Helper function to create a highlight block with location
function createHighlightBlock(highlight) {
  const { text, color, note, location } = highlight;
  const notionColor = colorMap[color?.toLowerCase()] || 'gray_background';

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
  const { location } = bookmark;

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
function blockBatches(blocks) {
  const batches = [];
  for (let start = 0; start < blocks.length;) {
    let end = Math.min(start + 100, blocks.length);
    // Keep a quote and its note in the same Notion write so retries see both.
    if (blocks[end - 1].type === 'quote' && blocks[end]?.type === 'callout' && blocks[end].callout.icon?.emoji !== '📌') end--;
    batches.push(blocks.slice(start, end));
    start = end;
  }
  return batches;
}

function generateBlocksWithChapterGrouping(highlights, bookmarks = []) {
  const allBlocks = [];
  const { groups, noChapter } = groupHighlightsByChapter(highlights);

  for (const bookmark of bookmarks) {
    if (bookmark.chapter && !groups.has(bookmark.chapter)) groups.set(bookmark.chapter, []);
  }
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
  if (noChapter.length > 0 || bookmarks.some(bookmark => !bookmark.chapter)) {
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
        const coverUrl = match[1];
        console.log('✅ Fetched high-res cover');
        return coverUrl;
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

const queueExport = createQueue();
const queueEngagement = createQueue();
async function engagement(operation) {
  return queueEngagement(async () => {
    const { engagementSRS } = await chrome.storage.local.get(['engagementSRS']);
    if (!engagementSRS && !['seed', 'dismiss'].includes(operation)) return null;
    const day = 86_400_000;
    const state = engagementSRS || { interval: 3, nextPromptAt: Date.now() + 3 * day, promptCount: 0, dismissed: false };
    const due = !state.dismissed && Date.now() >= state.nextPromptAt;
    const type = due ? (state.promptCount % 2 === 0 ? 'rate' : 'share') : null;
    switch (operation) {
      case 'check': return type;
      case 'claim':
        if (!due) return null;
        state.promptCount++;
        state.interval = Math.min(Math.ceil(state.interval * 1.5), 30);
        state.nextPromptAt = Date.now() + state.interval * day;
        break;
      case 'seed':
        if (engagementSRS) return null;
        break;
      case 'dismiss': state.dismissed = true; break;
      case 'snooze': state.nextPromptAt = Date.now() + 3 * day; break;
      default: return null;
    }
    await chrome.storage.local.set({ engagementSRS: state });
    return operation === 'claim' ? type : null;
  });
}

const UI_ACTIONS = new Set([
  'engagement', 'startOAuth', 'fetchDatabases', 'srs_getDailyReview', 'srs_markReviewed',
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

  if (message.action === 'engagement') {
    engagement(message.operation).then(sendResponse).catch(() => sendResponse(null));
    return true;
  }

  // Handle OAuth initiation
  if (message.action === 'startOAuth') {
    (async () => {
      try {
        // Validate OAuth configuration
        if (!OAUTH_CONFIG.clientId || !OAUTH_CONFIG.proxyServerUrl) {
          sendResponse({
            success: false,
            error: getBgMessage('bgErrorOAuthNotConfigured')
          });
          return;
        }

        // Build authorization URL
        const { url, state } = buildAuthorizationUrl();

        // Save state for verification
        await chrome.storage.local.set({ oauth_state: state });

        // Launch OAuth flow
        chrome.identity.launchWebAuthFlow(
          {
            url: url,
            interactive: true
          },
          async (redirectUrl) => {
            if (chrome.runtime.lastError) {
              console.error('OAuth error:', chrome.runtime.lastError);
              sendResponse({
                success: false,
                error: chrome.runtime.lastError.message
              });
              return;
            }

            try {
              // Parse the redirect URL to extract code and state
              const urlParams = new URL(redirectUrl);
              const code = urlParams.searchParams.get('code');
              const returnedState = urlParams.searchParams.get('state');

              if (!code) {
                throw new Error('No authorization code received');
              }

              // Get saved state
              const { oauth_state } = await chrome.storage.local.get(['oauth_state']);

              // Exchange code for token
              const tokenData = await exchangeCodeForToken(code, returnedState, oauth_state);

              // Save token and workspace info
              await chrome.storage.local.set({
                token: tokenData.access_token,
                workspace_id: tokenData.workspace_id,
                workspace_name: tokenData.workspace_name,
                oauth_authenticated: true
              });

              // Clean up state
              await chrome.storage.local.remove(['oauth_state']);

              sendResponse({
                success: true,
                workspace_name: tokenData.workspace_name
              });
            } catch (error) {
              console.error('Token exchange failed:', error);
              sendResponse({
                success: false,
                error: error.message
              });
            }
          }
        );
      } catch (error) {
        console.error('OAuth initialization failed:', error);
        sendResponse({
          success: false,
          error: error.message
        });
      }
    })();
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
        console.error('Failed to fetch databases:', error);
        sendResponse({
          success: false,
          error: error.message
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
        console.error('❌ Error fetching chapter data');
        sendResponse({ success: false, error: error.message });
      }
    })();
    return true; // Keep message channel open for async response
  }

  if (message.action === 'sendToNotion') {
    queueExport(async () => {
      try {
        const { token, databaseId, titleProperty, authorProperty } = await chrome.storage.local.get(['token', 'databaseId', 'titleProperty', 'authorProperty']);
        if (!token || !databaseId) {
          sendResponse({ success: false, status: getBgMessage('bgErrorMissingTokenOrDb') });
          return;
        }
        if (!titleProperty || !authorProperty) {
          console.error('Missing title or author property names');
          sendResponse({ success: false, status: getBgMessage('bgErrorMissingProperties') });
          return;
        }

        let { title, author, amazonLink, highlights, bookmarks } = message.data;

        if (!Array.isArray(highlights) || (!highlights.length && !bookmarks?.length)) {
          console.warn('No highlights data received');
          sendResponse({ success: false, status: getBgMessage('bgErrorNoHighlightsData') });
          return;
        }

        const bookUrl = getCoverFetchUrl(amazonLink);
        // Fetch high-res cover if amazonLink is provided
        let coverUrl = '';
        if (amazonLink) {
          chrome.runtime.sendMessage({ action: 'progress', status: getBgMessage('bgProgressFetchingCover') });
          coverUrl = await fetchHighResCover(amazonLink);
        }

        chrome.runtime.sendMessage({ action: 'progress', status: getBgMessage('bgProgressCheckingDuplicates') });
        console.log('Sent initial response, proceeding with duplicate check');

        let searchResponse;
        try {
          // Notion API 2025-09-03: Use /v1/data_sources for querying
          searchResponse = await fetchNotionWithTimeout('https://api.notion.com/v1/data_sources/' + databaseId + '/query', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${token}`,
              'Content-Type': 'application/json',
              'Notion-Version': '2025-09-03'
            },
            body: JSON.stringify({
              page_size: 2,
              filter: {
                property: titleProperty,
                title: { equals: title }
              }
            })
          });
          if (!searchResponse.ok) throw new Error('Search failed: ' + await searchResponse.text());
        } catch (fetchError) {
          console.error('Search fetch failed');
          sendResponse({ success: false, status: 'Error: Failed to search existing pages - ' + fetchError.message });
          return;
        }
        const searchData = await searchResponse.json();
        console.log('Search results length:', searchData.results.length);

        if (searchData.results.length > 1 || searchData.has_more) {
          sendResponse({ success: false, code: 'ambiguousTitle', status: getBgMessage('bgErrorAmbiguousTitle') });
          return;
        }

        if (searchData.results.length > 0) {
          const existingPage = searchData.results[0];
          const titleParts = existingPage.properties?.[titleProperty]?.title || [];
          const savedUrl = titleParts.map(part => getCoverFetchUrl(part.text?.link?.url)).find(Boolean);
          const savedAuthor = existingPage.properties?.[authorProperty]?.rich_text?.map(part => part.plain_text ?? part.text?.content).join('').trim();
          const matches = savedUrl && bookUrl
            ? savedUrl.split('/').pop() === bookUrl.split('/').pop()
            : savedAuthor && author?.trim() && !/^unknown author$/i.test(author.trim()) &&
              savedAuthor.toLowerCase() === author.trim().toLowerCase() && !savedUrl;
          if (!matches) {
            sendResponse({ success: false, status: getBgMessage('bgBookIdentityUncertain') });
            return;
          }
          const pageId = existingPage.id;
          chrome.runtime.sendMessage({ action: 'progress', status: getBgMessage('bgProgressFetchingHighlights') });
          let allBlocks = [];
          let startCursor = null;

          do {
            let blocksResponse;
            try {
              blocksResponse = await fetchNotionWithTimeout('https://api.notion.com/v1/blocks/' + pageId + '/children?page_size=100' + (startCursor ? '&start_cursor=' + startCursor : ''), {
                headers: {
                  'Authorization': `Bearer ${token}`,
                  'Notion-Version': '2025-09-03'
                }
              });
              if (!blocksResponse.ok) throw new Error('Blocks fetch failed: ' + await blocksResponse.text());
            } catch (fetchError) {
              console.error('Blocks fetch failed');
              sendResponse({ success: false, status: 'Error: Failed to fetch existing blocks - ' + fetchError.message });
              return;
            }
            const blocksData = await blocksResponse.json();
            if (!blocksData.results) {
              console.warn('No results in blocks data, stopping pagination');
              throw new Error('Incomplete Notion block response');
            }
            allBlocks = allBlocks.concat(blocksData.results);
            startCursor = blocksData.next_cursor;
          } while (startCursor);

          const existingHighlights = [];
          const bookmarkKeys = new Set();
          let currentChapter = '';
          let countBlockId = null;
          let countText = '';

          for (let i = 0; i < allBlocks.length; i++) {
            // Check if this is the count block (paragraph with highlight/note count)
            if (allBlocks[i]?.type === 'paragraph' &&
              allBlocks[i].paragraph?.rich_text?.[0]?.text?.content?.match(/^\d+\s*(?:Highlight|Destaque|Subrayado|Surlignage|Evidenziazione|Markierung|件のハイライト)/i)) {
              countBlockId = allBlocks[i].id;
              countText = allBlocks[i].paragraph.rich_text[0].text.content;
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
              currentChapter = allBlocks[i].heading_2.rich_text.map(part => part.text?.content || '').join('');
              if (currentChapter === getBgMessage('bgOtherHighlights')) currentChapter = '';
              console.log('Skipping chapter heading at index:', i);
            } else if (allBlocks[i]?.type === 'callout' && allBlocks[i].callout?.icon?.emoji === '📌') {
              bookmarkKeys.add(JSON.stringify([currentChapter, allBlocks[i].callout.rich_text[0]?.text?.content]));
              console.log('Skipping bookmark at index:', i);
            } else {
              console.log('Skipping non-quote block or malformed data at index:', i);
            }
          }
          console.log('Total existing highlights count:', existingHighlights.length);

          const newHighlights = highlights.filter(h => !existingHighlights.some(eh => eh.text === h.text.trim() && eh.note === (h.note?.trim() || '')));
          const newBookmarks = (bookmarks || []).filter(bookmark => !bookmarkKeys.has(JSON.stringify([
            bookmark.chapter || '', createBookmarkBlock(bookmark).callout.rich_text[0].text.content
          ])));
          chrome.runtime.sendMessage({ action: 'progress', status: getBgMessage('bgProgressAppendingHighlights', [newHighlights.length.toString()]) });

          // Use chapter grouping for new highlights
          const newBlocksToAppend = generateBlocksWithChapterGrouping(newHighlights, newBookmarks);
          console.log(`Generated ${newBlocksToAppend.length} blocks for ${newHighlights.length} highlights`);

          for (const batch of blockBatches(newBlocksToAppend)) {
            let appendResponse;
            try {
              appendResponse = await fetchNotionWithTimeout(`https://api.notion.com/v1/blocks/${pageId}/children`, {
                method: 'PATCH',
                headers: {
                  'Authorization': `Bearer ${token}`,
                  'Content-Type': 'application/json',
                  'Notion-Version': '2025-09-03'
                },
                body: JSON.stringify({ children: batch })
              });
              if (!appendResponse.ok) throw new Error('Append failed: ' + await appendResponse.text());
            } catch (appendError) {
              console.error('Append failed');
              sendResponse({ success: false, status: 'Error: Failed to append blocks - ' + appendError.message });
              return;
            }
          }
          // Update count block if it exists
          if (countBlockId) {
            const totalHighlights = existingHighlights.length + newHighlights.length;
            const totalNotes = existingHighlights.filter(h => h.note).length + newHighlights.filter(h => h.note?.trim()).length;
            const expectedCount = getBgMessage('bgCountBlock', [String(totalHighlights), String(totalNotes)]);
            if (countText !== expectedCount) {
              try {
                const updateResponse = await fetchNotionWithTimeout(`https://api.notion.com/v1/blocks/${countBlockId}`, {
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
                          text: { content: expectedCount },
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
          }

          console.log('All append batches completed successfully');
          await cacheHighlights({ title, author, highlights, notionPageId: pageId })
            .catch(() => console.warn('[SRS] Failed to cache highlights'));
          if (!newHighlights.length && !newBookmarks.length) {
            sendResponse({ success: true, status: getBgMessage('bgInfoNoNewHighlights') });
            return;
          }
          sendResponse({ success: true, status: getBgMessage('bgStatusUpdatedBook', [newHighlights.length.toString(), newHighlights.filter(h => h.note).length.toString()]) });
          return;
        }

        chrome.runtime.sendMessage({ action: 'progress', status: getBgMessage('bgProgressExporting') });

        // Generate all blocks with chapter grouping
        const allChildren = generateBlocksWithChapterGrouping(highlights, bookmarks || []);
        console.log(`Generated ${allChildren.length} blocks for ${highlights.length} highlights`);

        // Count block uses the user's locale; recognize all supported labels on updates.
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

        const batches = blockBatches([countBlock, ...allChildren]);
        const firstBatch = batches[0];

        const createPayload = {
          // Notion API 2025-09-03: Use data_source_id for parent
          parent: { type: 'data_source_id', data_source_id: databaseId },
          properties: {
            [titleProperty]: { title: [{ text: { content: title, ...(bookUrl && { link: { url: bookUrl } }) } }] },
            [authorProperty]: { rich_text: [{ text: { content: author } }] }
          },
          cover: coverUrl ? { type: 'external', external: { url: coverUrl } } : null,
          children: firstBatch
        };

        let createResponse;
        try {
          createResponse = await fetchNotionWithTimeout('https://api.notion.com/v1/pages', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${token}`,
              'Content-Type': 'application/json',
              'Notion-Version': '2025-09-03'
            },
            body: JSON.stringify(createPayload)
          });
          if (!createResponse.ok) throw new Error('Create failed: ' + await createResponse.text());
        } catch (createError) {
          console.error('Create failed');
          sendResponse({ success: false, status: 'Error: Failed to create page - ' + createError.message });
          return;
        }
        const createData = await createResponse.json();
        if (createData.object !== 'page') {
          throw new Error('Failed to create page: ' + JSON.stringify(createData));
        }

        const pageId = createData.id;
        console.log('Page created, starting appends');
        for (let i = 1; i < batches.length; i++) {
          console.log(`Appending batch ${i + 1} of ${batches.length}`);
          let appendResponse;
          try {
            appendResponse = await fetchNotionWithTimeout(`https://api.notion.com/v1/blocks/${pageId}/children`, {
              method: 'PATCH',
              headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json',
                'Notion-Version': '2022-06-28'
              },
              body: JSON.stringify({ children: batches[i] })
            });
            if (!appendResponse.ok) throw new Error('Append failed: ' + await appendResponse.text());
          } catch (appendError) {
            console.error('Append failed');
            sendResponse({ success: false, status: 'Error: Failed to append blocks - ' + appendError.message });
            return;
          }
        }
        console.log('All appends completed successfully');
        sendResponse({ success: true, status: getBgMessage('bgStatusExportSuccess', [highlights.length.toString(), highlights.filter(h => h.note).length.toString()]) });

        // Cache highlights in SRS vault for daily review
        cacheHighlights({ title, author, highlights, notionPageId: pageId || createData?.id })
          .catch(() => console.warn('[SRS] Failed to cache highlights'));

      } catch (error) {
        console.error('Export failed');
        sendResponse({ success: false, status: 'Error: ' + error.message });
      }
    });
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
      const type = await engagement('claim');
      if (!type) return;
      await loadCustomI18n();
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
