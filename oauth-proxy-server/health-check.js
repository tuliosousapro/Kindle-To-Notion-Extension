const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { test } = require('node:test');

test('OAuth proxy endpoints', { timeout: 10_000 }, async (t) => {
  // Stub the provider in the child so HTTP tests never exchange a real grant.
  function startTestProxy() {
    const assert = require('node:assert/strict');
    const setTimeout = globalThis.setTimeout;
    const clearTimeout = globalThis.clearTimeout;
    const deadlines = new Set();
    // Exercise the real deadline callback promptly while tracking timer cleanup.
    globalThis.setTimeout = (callback, ms, ...args) => {
      if (ms !== 8000) return setTimeout(callback, ms, ...args);
      const timer = setTimeout(() => {
        callback(...args);
      }, 30);
      deadlines.add(timer);
      return timer;
    };
    globalThis.clearTimeout = timer => {
      deadlines.delete(timer);
      return clearTimeout(timer);
    };
    globalThis.fetch = async (url, options) => {
      assert.equal(url, 'https://api.notion.com/v1/oauth/token');
      const payload = JSON.parse(options.body);
      assert.equal(payload.grant_type, 'authorization_code');
      if (payload.code === 'test-malformed-token') return Response.json({ access_token: {} });
      if (payload.code === 'test-upstream-failure') throw new Error('private-test-error');
      if (payload.code === 'test-deadline-cleanup') {
        assert.equal(options.redirect, 'error');
        assert.equal(deadlines.size, 1, 'Only the current exchange deadline may remain');
        assert.ok(options.signal instanceof AbortSignal);
      }
      if (payload.code === 'test-stalled-headers') {
        return new Promise((resolve, reject) => {
          options.signal?.addEventListener('abort', () => reject(new DOMException('private-timeout-marker', 'AbortError')));
        });
      }
      if (payload.code === 'test-stalled-body') {
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"access_token":"private-partial-token'));
            options.signal?.addEventListener('abort', () => controller.error(new DOMException('private-timeout-marker', 'AbortError')));
          },
        }));
      }
      if (payload.code === 'test-upstream-rejection') return new Response('private-provider-error', { status: 401 });
      if (payload.code === 'test-invalid-upstream-json') return new Response('{invalid-json');
      return Response.json({
        access_token: 'test-access-token',
        workspace_name: payload.code,
        bot_id: payload.redirect_uri,
      });
    };
    require('./server.js');
  }
  const proxy = spawn(process.execPath, ['--eval', '(' + startTestProxy.toString() + ')()'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: '0',
      ALLOWED_ORIGINS: ' https://test.example ,http://localhost:3000',
      NOTION_CLIENT_ID: 'health-test-client',
      NOTION_CLIENT_SECRET: 'health-test-placeholder',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: proxy.stdout });
  t.after(() => {
    lines.close();
    proxy.kill();
  });

  const port = await new Promise((resolve, reject) => {
    proxy.once('error', reject);
    lines.once('close', () => reject(new Error('OAuth proxy exited before reporting its port')));
    lines.on('line', (line) => {
      const match = line.match(/^\s*Port: (\d+)$/);
      if (match) resolve(Number(match[1]));
    });
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  await t.test('GET /health returns the OAuth proxy status', async () => {
    const response = await fetch(`${baseUrl}/health`, {
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^application\/json\b/);
    const body = await response.json();
    assert.equal(body.status, 'ok');
    assert.ok(Number.isFinite(Date.parse(body.timestamp)));
  });

  for (const path of [
    '/oauth/callback',
    '/oauth/callback?code=private-code&state=private-state',
    '/oauth/callback?error=private-error',
    '/oauth/callback?code=first&code=second',
    '/oauth/callback?code=%3Cscript%3Eprivate-marker%3C/script%3E',
    '/OAUTH/CALLBACK/?code=private-code',
  ]) {
    await t.test('retired callback returns only a fixed response: ' + path, async () => {
      const response = await fetch(baseUrl + path);
      assert.equal(response.status, 410);
      assert.match(response.headers.get('content-type'), /^text\/plain/);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('pragma'), 'no-cache');
      assert.equal(response.headers.get('location'), null);
      assert.equal(await response.text(), 'This OAuth callback is no longer supported. Start login from the extension.');
    });
  }
  await t.test('HEAD on the retired callback is also gone', async () => {
    const response = await fetch(baseUrl + '/oauth/callback?code=private-code', { method: 'HEAD' });
    assert.equal(response.status, 410);
    assert.equal(await response.text(), '');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });

  await t.test('token validation errors carry OAuth cache headers', async () => {
    const response = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'invalid_request');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('pragma'), 'no-cache');
  });
  const validRequest = {
    code: 'test-authorization-code',
    redirect_uri: 'https://camgnmkmolfidaefoidblkkloimnmalo.chromiumapp.org/oauth',
  };
  const extensionOrigin = 'chrome-extension://camgnmkmolfidaefoidblkkloimnmalo';
  for (const origin of [extensionOrigin, 'https://test.example', 'http://localhost:3000']) {
    await t.test('accepts exact browser origin ' + origin, async () => {
      const response = await fetch(baseUrl + '/oauth/token', {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(validRequest),
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('access-control-allow-origin'), origin);
      await response.body.cancel();
    });
  }
  for (const origin of ['null', 'https://other.example', extensionOrigin + '.other', 'moz-extension://other']) {
    await t.test('denies unlisted browser origin ' + origin, async () => {
      for (const method of ['OPTIONS', 'POST']) {
        const response = await fetch(baseUrl + '/oauth/token', {
          method, headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: method === 'POST' ? JSON.stringify(validRequest) : undefined,
        });
        assert.equal(response.status, 403);
        assert.equal(response.headers.get('access-control-allow-origin'), null);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        await response.body.cancel();
      }
    });
  }
  await t.test('rejects invalid provider credentials', async () => {
    const response = await fetch(baseUrl + '/oauth/token', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...validRequest, code: 'test-malformed-token' }),
    });
    assert.equal(response.status, 502);
    assert.equal((await response.json()).error, 'token_exchange_failed');
  });

  for (const stage of ['headers', 'body']) {
    await t.test(`aborts stalled upstream ${stage} with a generic HTTP 504`, async () => {
      const response = await fetch(baseUrl + '/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...validRequest, code: `test-stalled-${stage}` }),
        signal: AbortSignal.timeout(1000),
      });
      assert.equal(response.status, 504);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('pragma'), 'no-cache');
      assert.deepEqual(await response.json(), {
        error: 'token_exchange_timeout',
        error_description: 'Notion token exchange timed out',
      });
    });
  }
  for (const [code, status] of [
    [validRequest.code, 200],
    ['test-upstream-rejection', 401],
    ['test-invalid-upstream-json', 500],
    ['test-upstream-failure', 500],
  ]) {
    await t.test(`cleans up the deadline after ${code}`, async () => {
      const exchange = async code => fetch(baseUrl + '/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...validRequest, code }),
        signal: AbortSignal.timeout(1000),
      });
      const first = await exchange(code);
      assert.equal(first.status, status);
      await first.json();
      // The provider stub checks that no previous request's timer is still active.
      const next = await exchange('test-deadline-cleanup');
      assert.equal(next.status, 200);
      assert.equal((await next.json()).access_token, 'test-access-token');
    });
  }
  for (const redirect of [
    'https://camgnmkmolfidaefoidblkkloimnmalo.chromiumapp.org',
    validRequest.redirect_uri,
  ]) {
    await t.test('accepts registered redirect unchanged: ' + redirect, async () => {
      const response = await fetch(baseUrl + '/oauth/token', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...validRequest, redirect_uri: redirect }),
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).bot_id, redirect);
    });
  }
  for (const redirect of [
    'https://kindle2notion-drab.vercel.app/oauth/callback',
    'https://example.com/oauth',
    'https://enbikfmjfocokoeoieljbdpkfimnpjdb.chromiumapp.org/oauth',
    validRequest.redirect_uri + '/',
    validRequest.redirect_uri + '?extra=1',
    validRequest.redirect_uri.replace('https:', 'http:'),
    validRequest.redirect_uri.replace('/oauth', '/%6fauth'),
    validRequest.redirect_uri.replace('/oauth', '/other/../oauth'),
    validRequest.redirect_uri.replace('.org', '.org.evil.example'),
    validRequest.redirect_uri.replace('.org', '.org:443'),
    validRequest.redirect_uri.replace('/oauth', '/OAUTH'),
    validRequest.redirect_uri.replace('camgnm', 'CAMGNM'),
    'https://camgnmkmolfidaefoidblkkloimnmalo.chromiumapp.org/',
  ]) {
    await t.test('rejects unregistered redirect before exchange: ' + redirect, async () => {
      const response = await fetch(baseUrl + '/oauth/token', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...validRequest, redirect_uri: redirect }),
      });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error, 'invalid_request');
      assert.equal(response.headers.get('cache-control'), 'no-store');
    });
  }

  const invalidBodies = [
    ['missing body', undefined],
    ['array body', '[]'],
    ['null body', 'null'],
    ['malformed JSON', '{"code":'],
    ['whitespace code', JSON.stringify({ ...validRequest, code: '   ' })],
    ['array code', JSON.stringify({ ...validRequest, code: ['code'] })],
    ['oversized code', JSON.stringify({ ...validRequest, code: 'x'.repeat(4097) })],
    ['numeric redirect', JSON.stringify({ ...validRequest, redirect_uri: 42 })],
    ['array redirect', JSON.stringify({ ...validRequest, redirect_uri: [validRequest.redirect_uri] })],
    ['object redirect', JSON.stringify({ ...validRequest, redirect_uri: {} })],
    ['whitespace redirect', JSON.stringify({ ...validRequest, redirect_uri: '   ' })],
    ['oversized redirect', JSON.stringify({ ...validRequest, redirect_uri: 'https://example.com/' + 'x'.repeat(4096) })],
    ['relative redirect', JSON.stringify({ ...validRequest, redirect_uri: '/oauth' })],
    ['malformed redirect', JSON.stringify({ ...validRequest, redirect_uri: 'https://' })],
    ['padded redirect', JSON.stringify({ ...validRequest, redirect_uri: ' ' + validRequest.redirect_uri })],
    ['script redirect', JSON.stringify({ ...validRequest, redirect_uri: 'javascript:alert(1)' })],
    ['credentials in redirect', JSON.stringify({ ...validRequest, redirect_uri: 'https://user:pass@example.com/oauth' })],
    ['fragment in redirect', JSON.stringify({ ...validRequest, redirect_uri: validRequest.redirect_uri + '#fragment' })],
  ];
  for (const [name, body] of invalidBodies) {
    await t.test('rejects ' + name + ' with HTTP 400', async () => {
      const response = await fetch(baseUrl + '/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(5_000),
      });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error, 'invalid_request');
      assert.equal(response.headers.get('cache-control'), 'no-store');
    });
  }

  await t.test('an unparsed body receives HTTP 400', async () => {
    const response = await fetch(baseUrl + '/oauth/token', {
      method: 'POST',
      body: 'unparsed-body',
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'invalid_request');
  });

  await t.test('upstream exceptions remain HTTP 500 with a generic response', async () => {
    const response = await fetch(baseUrl + '/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...validRequest, code: 'test-upstream-failure' }),
    });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      error: 'server_error',
      error_description: 'An internal server error occurred',
    });
  });

  await t.test('oversized JSON keeps HTTP 413 and hides parser details', async () => {
    const response = await fetch(baseUrl + '/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'private-body-marker'.repeat(7000) }),
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(response.status, 413);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.text();
    assert.equal(JSON.parse(body).error, 'invalid_request');
    assert.doesNotMatch(body, /private-body-marker|stack|SyntaxError/);
  });

  for (const code of [validRequest.code, 'x'.repeat(4096)]) {
    await t.test('exchanges a valid ' + code.length + '-character code', async () => {
      const response = await fetch(baseUrl + '/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...validRequest, code }),
        signal: AbortSignal.timeout(5_000),
      });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.access_token, 'test-access-token');
      assert.equal(body.workspace_name, code);
      assert.equal(body.bot_id, validRequest.redirect_uri);
    });
  }

  await t.test('limits token requests without blocking health or preflight', async () => {
    let limited;
    for (let attempt = 0; attempt <= 100; attempt++) {
      const response = await fetch(baseUrl + '/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (response.status === 429) {
        limited = response;
        break;
      }
      assert.equal(response.status, 400);
      await response.body.cancel();
    }
    assert.ok(limited, 'token requests should reach the process limit');
    assert.equal((await limited.json()).error, 'rate_limited');
    assert.equal(limited.headers.get('cache-control'), 'no-store');
    assert.ok(Number(limited.headers.get('retry-after')) > 0);

    const spoofed = await fetch(baseUrl + '/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.42',
      },
      body: '{}',
    });
    assert.equal(spoofed.status, 429);
    await spoofed.body.cancel();

    const health = await fetch(baseUrl + '/health');
    assert.equal(health.status, 200);
    await health.body.cancel();

    const preflight = await fetch(baseUrl + '/oauth/token', {
      method: 'OPTIONS',
      headers: {
        Origin: extensionOrigin,
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.equal(preflight.status, 204);
    await preflight.body?.cancel();
  });

});
