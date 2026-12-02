const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { test } = require('node:test');

test('GET /health returns the OAuth proxy status', { timeout: 10_000 }, async (t) => {
  const proxy = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: '0',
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

  const response = await fetch(`http://127.0.0.1:${port}/health`, {
    signal: AbortSignal.timeout(5_000),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/json\b/);
  const body = await response.json();
  assert.equal(body.status, 'ok');
  assert.ok(Number.isFinite(Date.parse(body.timestamp)));
});
