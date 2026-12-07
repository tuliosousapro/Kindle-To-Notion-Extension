/* exported seedEngagement, checkEngagement, recordEngagementShown, snoozeEngagement, dismissEngagement, copyShareLink */
// ========================================
// Engagement System — SRS-based Review & Share Prompts
// ========================================

const ENGAGEMENT_CONFIG = {
  cwsUrl: 'https://chromewebstore.google.com/detail/kindle-to-notion-export-h/camgnmkmolfidaefoidblkkloimnmalo',
  reviewUrl: 'https://chromewebstore.google.com/detail/kindle-to-notion-export-h/camgnmkmolfidaefoidblkkloimnmalo/reviews',
  feedbackUrl: 'https://github.com/tuliosousapro/Kindle-To-Notion-Extension/issues/new',
  shareText: 'Check out Kindle to Notion — export your Kindle highlights to Notion in one click! 📚'
};

function requestEngagement(operation) {
  return new Promise(resolve => {
    chrome.runtime.sendMessage({ action: 'engagement', operation }, response => {
      resolve(chrome.runtime.lastError ? null : response);
    });
  });
}

function seedEngagement() { return requestEngagement('seed'); }
function checkEngagement() { return requestEngagement('check'); }
function recordEngagementShown() { return requestEngagement('claim'); }
function snoozeEngagement() { return requestEngagement('snooze'); }
function dismissEngagement() { return requestEngagement('dismiss'); }

/**
 * Copy share link to clipboard.
 * @returns {Promise<boolean>} Success status.
 */
async function copyShareLink() {
  const text = `${ENGAGEMENT_CONFIG.shareText}\n${ENGAGEMENT_CONFIG.cwsUrl}`;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  }
}
