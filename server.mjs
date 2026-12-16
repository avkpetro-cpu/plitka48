import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readGallery } from './scripts/gallery.mjs';

const projectDirectory = path.dirname(fileURLToPath(import.meta.url));
const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.ico', 'image/x-icon'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.avif', 'image/avif'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.otf', 'font/otf'],
  ['.xml', 'application/xml; charset=utf-8'],
]);

function sendText(response, status, text, method = 'GET') {
  response.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  response.end(method === 'HEAD' ? undefined : text);
}

async function resolvePublicFile(publicDirectory, pathname) {
  const relativePath = pathname === '/' ? 'index.html' : pathname.slice(1);
  const segments = relativePath.split('/');
  if (segments.some(segment => !segment || segment.startsWith('.'))) return null;

  let absolutePath = publicDirectory;
  let stat;
  try {
    for (const segment of segments) {
      absolutePath = path.join(absolutePath, segment);
      stat = await lstat(absolutePath);
      if (stat.isSymbolicLink()) return null;
    }
    if (!stat?.isFile()) return null;
  } catch {
    return null;
  }

  const extension = path.extname(absolutePath).toLowerCase();
  const type = pathname === '/robots.txt' ? 'text/plain; charset=utf-8' : MIME_TYPES.get(extension);
  if (!type) return null;
  return { absolutePath, stat, type };
}

/** Exported for short-lived integration tests; importing does not start a server. */
export function createAppServer({ publicDirectory = path.join(projectDirectory, 'public') } = {}) {
  const publicRoot = path.resolve(publicDirectory);
  return http.createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    const method = request.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      response.setHeader('Allow', 'GET, HEAD');
      sendText(response, 405, 'Method not allowed', method);
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent((request.url || '/').split(/[?#]/, 1)[0]);
    } catch {
      sendText(response, 400, 'Bad request', method);
      return;
    }
    if (!pathname.startsWith('/') || pathname.includes('\\') || pathname.includes('\0')) {
      sendText(response, 400, 'Bad request', method);
      return;
    }

    // The .php alias returns JSON here; PHP source is never served as a file.
    if (pathname === '/api/works' || pathname === '/api/works.php') {
      try {
        const body = JSON.stringify(await readGallery(path.join(publicRoot, 'works')));
        response.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store, max-age=0',
          'Content-Length': Buffer.byteLength(body),
        });
        response.end(method === 'HEAD' ? undefined : body);
      } catch {
        sendText(response, 503, 'Gallery is temporarily unavailable', method);
      }
      return;
    }

    const file = await resolvePublicFile(publicRoot, pathname);
    if (!file) {
      sendText(response, 404, 'Not found', method);
      return;
    }
    const etag = `"${file.stat.size.toString(16)}-${Math.trunc(file.stat.mtimeMs).toString(16)}"`;
    response.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    response.setHeader('ETag', etag);
    response.setHeader('Last-Modified', file.stat.mtime.toUTCString());
    if (request.headers['if-none-match'] === etag) {
      response.writeHead(304);
      response.end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': file.type,
      'Content-Length': file.stat.size,
    });
    if (method === 'HEAD') {
      response.end();
      return;
    }
    const stream = createReadStream(file.absolutePath);
    stream.on('error', () => response.destroy());
    response.on('close', () => stream.destroy());
    stream.pipe(response);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('PORT must be an integer between 1 and 65535.');
    process.exitCode = 1;
  } else {
    const publicDirectory = path.join(projectDirectory, process.argv.includes('--static') ? 'dist' : 'public');
    const server = createAppServer({ publicDirectory });
    server.on('error', error => {
      console.error(`Could not start the site: ${error.message}`);
      process.exitCode = 1;
    });
    server.listen(port, host, () => console.log(`Oleg's tile site is ready at http://${host}:${port}`));
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, () => server.close(() => process.exit(0)));
    }
  }
}
