'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { ProviderError, validateConnection, publicConnection, rewrite, contentVariants, ideaSentence, previewWordings, sectionTitle, sectionTitles, testConnection } = require('./lib/provider.cjs');
const { rewriteFluid } = require('./lib/fluid-rewrite.cjs');

const STATIC_FILES = new Map([
  ...['/', '/import', '/editor'].map(route => [route, ['web/fluid.html', 'text/html; charset=utf-8']]),
  ['/fluid.js', ['web/dist/fluid.js', 'text/javascript; charset=utf-8']],
  ['/fluid.css', ['web/dist/fluid.css', 'text/css; charset=utf-8']],
  ['/fluid-document.js', ['web/fluid-document.js', 'text/javascript; charset=utf-8']],
  ['/workspace', ['web/index.html', 'text/html; charset=utf-8']],
  ['/workspace/', ['web/index.html', 'text/html; charset=utf-8']],
  ...['app.js', 'document.js', 'diff.js', 'review.js', 'content.js', 'exchange-plans.js', 'content-ui.js', 'manuscript-demo.js', 'manuscript-import.js', 'surrogate-bar.js'].map(name => [`/${name}`, [`web/${name}`, 'text/javascript; charset=utf-8']]),
  ['/style.css', ['web/style.css', 'text/css; charset=utf-8']],
  ['/content.css', ['web/content.css', 'text/css; charset=utf-8']],
  ['/surrogate-bar.css', ['web/surrogate-bar.css', 'text/css; charset=utf-8']],
  ['/demo/', ['demo/dist/index.html', 'text/html; charset=utf-8']],
  ...['app.js', 'model.js', 'diff.js', 'review.js', 'presets.js'].map(name => [`/demo/${name}`, [`demo/dist/${name}`, 'text/javascript; charset=utf-8']]),
  ['/demo/style.css', ['demo/dist/style.css', 'text/css; charset=utf-8']]
]);

function json(res, status, value) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

function readJson(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
      reject(new ProviderError('invalid_content_type', 'Send JSON using Content-Type: application/json.', 415));
      req.resume();
      return;
    }
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new ProviderError('request_too_large', 'The request exceeds the allowed size.', 413));
        chunks.length = 0;
      } else chunks.push(chunk);
    });
    req.on('end', () => {
      if (size > maxBytes) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new ProviderError('invalid_json', 'The request body is not valid JSON.')); }
    });
    req.on('error', () => reject(new ProviderError('request_cancelled', 'The request was cancelled.', 499)));
    req.on('aborted', () => reject(new ProviderError('request_cancelled', 'The request was cancelled.', 499)));
  });
}

function localRequest(req, server) {
  if (req.rawHeaders.filter((_, index) => index % 2 === 0 && req.rawHeaders[index].toLowerCase() === 'host').length !== 1) return false;
  let host;
  try { host = new URL(`http://${req.headers.host}`); } catch { return false; }
  const port = String(server.address()?.port);
  const rawHost = req.headers.host.toLowerCase();
  const canonicalHost = host.hostname + (port === '80' ? '' : `:${port}`);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host.hostname) || (host.port || '80') !== port || (rawHost !== canonicalHost && !(port === '80' && rawHost === `${host.hostname}:80`))) return false;
  if (req.headers.origin !== undefined && req.headers.origin !== host.origin) return false;
  return !req.headers['sec-fetch-site'] || ['same-origin', 'none'].includes(req.headers['sec-fetch-site']);
}

function createServer({ rootDir = __dirname, providerTimeoutMs = 300000 } = {}) {
  let connection = null;
  const csrfToken = crypto.randomBytes(32).toString('hex');
  const server = http.createServer(async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (!localRequest(req, server)) {
      json(res, 403, { error: { code: 'invalid_origin', message: 'Open WordShift from this local server address.' } });
      req.resume();
      return;
    }
    let url;
    try { url = new URL(req.url, `http://${req.headers.host}`); }
    catch { json(res, 400, { error: { code: 'invalid_request', message: 'Invalid request URL.' } }); return; }
    const pathname = url.pathname;
    if (pathname.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
      const controller = new AbortController();
      res.on('close', () => { if (!res.writableEnded) controller.abort(); });
      const options = { signal: controller.signal, timeoutMs: providerTimeoutMs };
      try {
        if (req.method === 'GET' && pathname === '/api/session') { json(res, 200, { csrfToken, connection: publicConnection(connection) }); return; }
        if (!['PUT', 'POST', 'DELETE'].includes(req.method)) throw new ProviderError('not_found', 'This API route does not exist.', 404);
        if (req.headers['x-wordshift-token'] !== csrfToken) throw new ProviderError('invalid_token', 'Refresh WordShift before trying again.', 403);
        if (req.method === 'PUT' && pathname === '/api/connection') {
          const next = validateConnection(await readJson(req), connection);
          connection = next;
          json(res, 200, { connection: publicConnection(connection) });
          return;
        }
        if (req.method === 'DELETE' && pathname === '/api/connection') {
          connection = null;
          json(res, 200, { connection: publicConnection(connection) });
          return;
        }
        if (req.method === 'POST' && pathname === '/api/connection/test') {
          const hasBody = req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length'] || 0) > 0;
          const candidate = hasBody ? validateConnection(await readJson(req), connection) : connection;
          if (!candidate) throw new ProviderError('connection_required', 'Connect a model before testing.', 409);
          json(res, 200, await testConnection(candidate, options));
          return;
        }
        if (req.method === 'POST' && pathname === '/api/preview-wordings') {
          const activeConnection = connection;
          if (!activeConnection) throw new ProviderError('connection_required', 'Connect a model before preparing wording previews.', 409);
          json(res, 200, await previewWordings(activeConnection, await readJson(req, 64 * 1024), options));
          return;
        }
        if (req.method === 'POST' && pathname === '/api/idea-sentence') {
          if (!connection) throw new ProviderError('connection_required', 'Connect a model before drafting an idea.', 409);
          const activeConnection = connection;
          json(res, 200, await ideaSentence(activeConnection, await readJson(req), options));
          return;
        }
        if (req.method === 'POST' && pathname === '/api/fluid-rewrite') {
          const activeConnection = connection;
          const input = await readJson(req);
          if (!activeConnection) {
            const error = new ProviderError('connection_required', 'Connect a model before rewriting the manuscript.', 409);
            if (Number.isInteger(input?.targetWords) && input.targetWords > 0 && input.targetWords <= 2000)
              error.details = { targetWords: input.targetWords, closestWords: null, reason: error.code };
            throw error;
          }
          json(res, 200, await rewriteFluid(activeConnection, input, options));
          return;
        }
        if (req.method === 'POST' && (pathname === '/api/section-title' || pathname === '/api/section-titles')) {
          if (!connection) throw new ProviderError('connection_required', 'Connect a model before naming a section.', 409);
          const activeConnection = connection;
          const batch = pathname === '/api/section-titles';
          const input = await readJson(req, batch ? 2 * 1024 * 1024 : 96 * 1024);
          json(res, 200, await (batch ? sectionTitles : sectionTitle)(activeConnection, input, options));
          return;
        }
        if (req.method === 'POST' && (pathname === '/api/rewrite' || pathname === '/api/content-variants')) {
          if (!connection) throw new ProviderError('connection_required', 'Connect a model before requesting suggestions.', 409);
          const activeConnection = connection;
          const generate = pathname === '/api/rewrite' ? rewrite : contentVariants;
          // A rewrite can include the document, authored card information and current excerpts.
          const maxBytes = (generate === rewrite ? 8 : 2) * 1024 * 1024;
          const result = await generate(activeConnection, await readJson(req, maxBytes), options);
          json(res, 200, result);
          return;
        }
        throw new ProviderError('not_found', 'This API route does not exist.', 404);
      } catch (error) {
        const known = error instanceof ProviderError;
        json(res, known ? error.status : 500, { error: {
          code: known ? error.code : 'internal_error',
          message: known ? error.message : 'The request could not be completed. No draft was changed.',
          ...(known && pathname === '/api/fluid-rewrite' && error.details && { details: error.details })
        } });
        req.resume();
        return;
      }
    }
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }); res.end(); return; }
    if (pathname === '/WordShift.html' || pathname === '/demo') {
      res.writeHead(302, { Location: pathname === '/demo' ? '/demo/' : '/' }); res.end(); return;
    }
    const file = STATIC_FILES.get(pathname);
    if (!file) { res.writeHead(404); res.end('Not found.'); return; }
    try {
      const content = await fs.readFile(path.join(rootDir, file[0]));
      res.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-cache', 'Content-Length': content.length });
      res.end(req.method === 'HEAD' ? undefined : content);
    } catch { res.writeHead(404); res.end('Not found.'); }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.on('close', () => { connection = null; });
  return server;
}

if (require.main === module) {
  const port = process.env.PORT === undefined ? 8787 : Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('PORT must be an integer from 1 to 65535.');
    process.exitCode = 1;
  } else {
    const server = createServer();
    server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? `Port ${port} is already in use.` : 'Could not start the local server.'); process.exitCode = 1; });
    server.listen(port, '127.0.0.1', () => console.log(`WordShift is ready at http://127.0.0.1:${port}`));
  }
}

module.exports = { createServer };
