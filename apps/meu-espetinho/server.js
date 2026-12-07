import { mobileManifest } from './mobileManifest.mjs';
import http from 'node:http';
import { pipeline } from 'node:stream';
import { isInsideStaticRoot, parseRequestPath } from './staticRequest.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dist = path.join(__dirname, 'dist');
const port = Number(process.env.PORT || 3000);

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

function fail(res, status, message) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(message);
}

async function regularFileInside(root, candidate) {
  let file;
  try {
    file = await fs.promises.realpath(candidate);
    if (!isInsideStaticRoot(root, file)) return null;
    return (await fs.promises.stat(file)).isFile() ? file : null;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

async function sendFile(req, res, requested, privateRoute) {
  let root;
  try {
    root = await fs.promises.realpath(dist);
  } catch (error) {
    if (error.code === 'ENOENT') return fail(res, 503, 'Build unavailable');
    throw error;
  }

  // Resolve symlinks for both the requested file and the SPA fallback.
  const file = await regularFileInside(root, path.join(root, requested))
    || await regularFileInside(root, path.join(root, 'index.html'));
  if (!file) return fail(res, 503, 'Build unavailable');

  const handle = await fs.promises.open(file, 'r');
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': Object.hasOwn(contentTypes, ext) ? contentTypes[ext] : 'application/octet-stream',
    'Cache-Control': privateRoute ? 'no-store' : ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
  if (req.method === 'HEAD') {
    await handle.close();
    res.end();
    return;
  }
  pipeline(handle.createReadStream(), res, (error) => {
    if (error && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') res.destroy();
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return fail(res, 405, 'Method not allowed');
  }

  const request = parseRequestPath(req.url || '/');
  if (!request) return fail(res, 400, 'Bad request');
  const { url, pathname, relative } = request;
  const privateRoute = /^\/(admin|auth)/i.test(pathname);
  if (privateRoute) {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.setHeader('Referrer-Policy', 'no-referrer');
  }

  if (pathname === '/manifest-mobile.webmanifest') {
    try {
      const manifest = mobileManifest(url.searchParams.get('mode'), url.searchParams.get('operation_scope'));
      res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify(manifest));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: 'invalid_manifest' }));
    }
    return;
  }

  if (pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, app: 'meu-espetinho', node: process.version, dist: fs.existsSync(path.join(dist, 'index.html')) }));
    return;
  }

  try {
    await sendFile(req, res, relative, privateRoute);
  } catch {
    fail(res, 500, 'Unable to serve request');
  }
});

server.on('error', (error) => {
  console.error('Meu Espetinho server error:', error);
  process.exitCode = 1;
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Meu Espetinho online na porta ${port}`);
  console.log(`Build encontrado: ${fs.existsSync(path.join(dist, 'index.html'))}`);
});
