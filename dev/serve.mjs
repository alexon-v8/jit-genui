#!/usr/bin/env node
/**
 * JIT-genUI Local Static HTTP Server
 * Zero dependencies — uses Node.js (>=20) built-in modules ONLY:
 * node:http, node:fs, node:path, node:url.
 *
 * Usage:
 *   node dev/serve.mjs
 *   node dev/serve.mjs --port 8080
 *   PORT=8080 node dev/serve.mjs
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PARENT_ROOT = path.resolve(__dirname, '..');

// Serve the parent repo root if index.html exists beside dev/, otherwise serve dev/ itself.
const SERVE_ROOT = fs.existsSync(path.join(PARENT_ROOT, 'index.html'))
  ? PARENT_ROOT
  : __dirname;

const HOST = '127.0.0.1';
const DEFAULT_PORT = 4173;

function parsePort(argv, env) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--port' && i + 1 < argv.length) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) return parsed;
      throw new Error(`Invalid --port value: ${argv[i + 1]}`);
    }
    if (arg.startsWith('--port=')) {
      const parsed = Number.parseInt(arg.slice('--port='.length), 10);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) return parsed;
      throw new Error(`Invalid --port value: ${arg}`);
    }
  }
  if (env.PORT) {
    const parsed = Number.parseInt(env.PORT, 10);
    if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) return parsed;
    throw new Error(`Invalid PORT env var: ${env.PORT}`);
  }
  return DEFAULT_PORT;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

function getMimeType(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function sendError(res, status, message) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(`${status} ${message}\n`);
}

function resolveRequestPath(rawUrl) {
  const rawTarget = String(rawUrl || '/').split('?')[0].split('#')[0];
  let pathname;
  try {
    pathname = decodeURIComponent(rawTarget);
  } catch {
    return { error: 400, message: 'Bad Request' };
  }

  if (pathname.includes('\0')) {
    return { error: 400, message: 'Bad Request' };
  }

  // Reject path-traversal segments resolving outside SERVE_ROOT with 403 before URL normalization.
  const rel = pathname.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(SERVE_ROOT, rel);
  const rootWithSep = SERVE_ROOT.endsWith(path.sep) ? SERVE_ROOT : SERVE_ROOT + path.sep;

  if (resolved !== SERVE_ROOT && !resolved.startsWith(rootWithSep)) {
    return { error: 403, message: 'Forbidden' };
  }

  return { resolved, pathname };
}

function handleRequest(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendError(res, 405, 'Method Not Allowed');
    return;
  }

  const target = resolveRequestPath(req.url);
  if (target.error) {
    sendError(res, target.error, target.message);
    return;
  }

  let filePath = target.resolved;
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    sendError(res, 404, 'Not Found');
    return;
  }

  if (stat.isDirectory()) {
    const indexCandidate = path.join(filePath, 'index.html');
    try {
      const indexStat = fs.statSync(indexCandidate);
      if (!indexStat.isFile()) {
        sendError(res, 404, 'Not Found');
        return;
      }
      filePath = indexCandidate;
      stat = indexStat;
    } catch {
      sendError(res, 404, 'Not Found');
      return;
    }
  } else if (!stat.isFile()) {
    sendError(res, 404, 'Not Found');
    return;
  }

  const headers = {
    'Content-Type': getMimeType(filePath),
    'Content-Length': stat.size,
    'Cache-Control': 'no-store',
  };

  if (req.method === 'HEAD') {
    res.writeHead(200, headers);
    res.end();
    return;
  }

  res.writeHead(200, headers);
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      sendError(res, 500, 'Internal Server Error');
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
}

const port = parsePort(process.argv.slice(2), process.env);
const server = http.createServer(handleRequest);

server.listen(port, HOST, () => {
  const baseUrl = `http://${HOST}:${port}`;
  const studioUrl = SERVE_ROOT === PARENT_ROOT ? `${baseUrl}/dev/studio/` : `${baseUrl}/studio/`;
  console.log('');
  console.log('JIT-genUI Local Server');
  console.log('----------------------');
  console.log(`Root:    ${SERVE_ROOT}`);
  console.log(`App:     ${baseUrl}/`);
  console.log(`Studio:  ${studioUrl}`);
  console.log('Cache:   no-store (live reload ready)');
  console.log('Press Ctrl+C to stop.\n');
});

function shutdown(signal) {
  console.log(`\nReceived ${signal}, shutting down...`);
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
