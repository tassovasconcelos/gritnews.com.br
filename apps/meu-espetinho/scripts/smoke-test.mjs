import assert from 'node:assert/strict';
import { isInsideStaticRoot } from '../staticRequest.mjs';
import { spawn } from 'node:child_process';

const port = 4177;
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['server.js'], {
  cwd: new URL('..', import.meta.url),
  env: { ...process.env, PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
});

server.stdout.on('data', d => process.stdout.write(`[server] ${d}`));
server.stderr.on('data', d => process.stderr.write(`[server] ${d}`));

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitForHealth() {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`${base}/health`);
      if (r.ok) return await r.json();
    } catch {}
    await sleep(250);
  }
  throw new Error('Servidor não respondeu /health');
}

try {
  const health = await waitForHealth();
  if (!health.ok || !health.dist) throw new Error(`Health inválido: ${JSON.stringify(health)}`);
  console.log('✓ /health', health);

  for (const path of ['/', '/cadastro', '/app', '/app/orlandinhobar', '/instalar?cliente=orlandinhobar', '/admin']) {
    const r = await fetch(`${base}${path}`);
    const html = await r.text();
    if (r.status !== 200) throw new Error(`${path}: HTTP ${r.status}`);
    if (!html.includes('<div id="root"></div>')) throw new Error(`${path}: index do app não encontrado`);
    console.log(`✓ ${path} HTTP 200`);
  }

  assert.equal(isInsideStaticRoot('/release/public-assets', '/release/public-assets/index.html'), true);
  assert.equal(isInsideStaticRoot('/release/public-assets', '/release/internal/notes.txt'), false);
  assert.equal(isInsideStaticRoot('/release/public-assets', '/release/public-assets-archive/index.html'), false);

  for (const route of ['/admin/operacoes', '/auth/callback']) {
    const response = await fetch(`${base}${route}`, { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('content-security-policy'), "frame-ancestors 'none'");
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(await response.text(), '');
  }

  const logo = await fetch(`${base}/brand-icon-v3.svg`);
  assert.equal(logo.status, 200);
  assert.match(logo.headers.get('content-type'), /^image\/svg\+xml/);
  assert.match(await logo.text(), /<svg\b/);
  const method = await fetch(`${base}/health`, { method: 'POST' });
  assert.equal(method.status, 405);
  assert.equal(method.headers.get('allow'), 'GET, HEAD');

  console.log('Smoke test Meu Espetinho: APROVADO');
} finally {
  server.kill('SIGTERM');
}
