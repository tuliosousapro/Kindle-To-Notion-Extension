/**
 * OAuth Proxy Server for Kindle to Notion Extension
 *
 * This server acts as a secure proxy for OAuth token exchange.
 * It keeps the Notion Client Secret secure on the server side.
 *
 * Deploy this to your preferred hosting service:
 * - Vercel (serverless)
 * - Heroku
 * - AWS Lambda
 * - Google Cloud Functions
 * - Your own server
 */

const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

// Exact redirects registered for this Notion integration; do not normalize inputs.
const ALLOWED_REDIRECT_URIS = new Set([
  'https://camgnmkmolfidaefoidblkkloimnmalo.chromiumapp.org',
  'https://camgnmkmolfidaefoidblkkloimnmalo.chromiumapp.org/oauth',
]);

// OAuth values are opaque strings. Bound their size without rewriting them.
function isValidOAuthField(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 4096;
}

function isValidRedirectUri(value) {
  if (!isValidOAuthField(value) || !/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    return !url.username && !url.password && !value.includes('#');
  } catch {
    return false;
  }
}

const app = express();
const PORT = process.env.PORT || 3000;

// Environment variables - MUST be set
const NOTION_CLIENT_ID = process.env.NOTION_CLIENT_ID;
const NOTION_CLIENT_SECRET = process.env.NOTION_CLIENT_SECRET;
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS?.split(',') || [];

// Validate environment variables
function validateConfiguration() {
  if (!NOTION_CLIENT_ID || !NOTION_CLIENT_SECRET) {
    throw new Error('NOTION_CLIENT_ID and NOTION_CLIENT_SECRET must be set in environment variables');
  }
}

// Set cache headers before CORS and body parsing so OAuth errors receive them too.
app.use('/oauth', (req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'Pragma': 'no-cache' });
  next();
});

// CORS configuration - only allow requests from your extension
app.use(cors({
  origin: function (origin, callback) {
    // Allow Chrome extension origins
    if (!origin || origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://')) {
      callback(null, true);
    }
    // Allow configured origins (for development/testing)
    else if (ALLOWED_ORIGINS.includes(origin)) {
      callback(null, true);
    }
    else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true
}));

// Bound requests to this process. Vercel's Firewall supplies the shared edge limit.
const tokenLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({
    error: 'rate_limited',
    error_description: 'Too many OAuth requests; try again later'
  })
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    message: 'Notion OAuth Proxy Server is running',
    timestamp: new Date().toISOString()
  });
});

/**
 * Token Exchange Endpoint
 * POST /oauth/token
 *
 * Exchanges authorization code for access token
 */
app.post('/oauth/token', tokenLimiter, express.json(), async (req, res) => {
  const controller = new AbortController();
  let timeoutId;
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({
        error: 'invalid_request',
        error_description: 'Expected a JSON object'
      });
    }
    const { code, redirect_uri } = req.body;

    // Validate request
    if (!isValidOAuthField(code)) {
      return res.status(400).json({
        error: 'invalid_request',
        error_description: 'Invalid or missing authorization code'
      });
    }

    if (!isValidRedirectUri(redirect_uri) || !ALLOWED_REDIRECT_URIS.has(redirect_uri)) {
      return res.status(400).json({
        error: 'invalid_request',
        error_description: 'Invalid or missing redirect_uri'
      });
    }

    // Exchange code for token with Notion
    // Finish before the extension's ten-second timeout, including response-body reads.
    timeoutId = setTimeout(() => controller.abort(), 8000);
    const tokenResponse = await fetch('https://api.notion.com/v1/oauth/token', {
      signal: controller.signal,
      method: 'POST',
      headers: {
        'Authorization': `Basic ${Buffer.from(`${NOTION_CLIENT_ID}:${NOTION_CLIENT_SECRET}`).toString('base64')}`,
        'Content-Type': 'application/json',
        'Notion-Version': '2025-09-03'
      },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code: code,
        redirect_uri: redirect_uri
      })
    });

    if (!tokenResponse.ok) {
      await tokenResponse.body?.cancel();
      console.error('❌ Notion token exchange failed with HTTP status', tokenResponse.status);
      return res.status(tokenResponse.status).json({
        error: 'token_exchange_failed',
        error_description: 'Notion rejected the token exchange'
      });
    }

    const tokenData = await tokenResponse.json();

    console.log('✅ Token exchange successful');

    // Return token data to extension
    res.json({
      access_token: tokenData.access_token,
      workspace_id: tokenData.workspace_id,
      workspace_name: tokenData.workspace_name,
      workspace_icon: tokenData.workspace_icon,
      bot_id: tokenData.bot_id,
      owner: tokenData.owner
    });

  } catch {
    if (controller.signal.aborted) {
      console.error('❌ Notion token exchange timed out');
      return res.status(504).json({
        error: 'token_exchange_timeout',
        error_description: 'Notion token exchange timed out'
      });
    }
    console.error('❌ Error during token exchange');
    res.status(500).json({
      error: 'server_error',
      error_description: 'An internal server error occurred'
    });
  } finally {
    clearTimeout(timeoutId);
  }
});

// Retired callback: never reflect or forward authorization codes, state or errors.
app.get('/oauth/callback', (req, res) => {
  res.status(410).type('text/plain').send(
    'This OAuth callback is no longer supported. Start login from the extension.'
  );
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('❌ Proxy request failed');
  const isClientError = Number.isInteger(err.status) && err.status >= 400 && err.status < 500;
  res.status(isClientError ? err.status : 500).json({
    error: isClientError ? 'invalid_request' : 'server_error',
    error_description: isClientError ? 'Invalid request' : 'An internal server error occurred'
  });
});

function startServer() {
  validateConfiguration();
  const server = app.listen(PORT, () => {
  console.log('🚀 Notion OAuth Proxy Server started');
  console.log(`   Port: ${server.address().port}`);
  console.log(`   Client ID: ${NOTION_CLIENT_ID}`);
  console.log(`   Allowed Origins: ${ALLOWED_ORIGINS.join(', ') || 'Chrome/Firefox extensions only'}`);
  console.log('\n📝 Endpoints:');
  console.log(`   GET  /health         - Health check`);
  console.log(`   POST /oauth/token    - Token exchange`);
  console.log(`   GET  /oauth/callback - Retired callback (410)`);
  });
  return server;
}

module.exports = app;
module.exports.startServer = startServer;

if (require.main === module) {
  try { startServer(); } catch (error) {
    console.error(`❌ ERROR: ${error.message}`);
    process.exitCode = 1;
  }
}
