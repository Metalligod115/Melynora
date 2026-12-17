import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { handlePsarcImport } from './psarc-import.js';
import { handleLyricsFetch, handleLyricsSearch, handleLyricsSync, handleYoutubeImport, handleYoutubeSearch, handleYoutubeWarmups } from './youtube-import.js';

const desktop = process.argv.includes('--desktop');
const port = Number(process.env.PORT ?? (desktop ? 4174 : 4173));
const types = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', woff2: 'font/woff2',
};
const testPassword = process.env.MELYNORA_TEST_PASSWORD;
if (testPassword === '') throw new Error('MELYNORA_TEST_PASSWORD is set but empty.');
const hash = (bytes) => createHash('sha256').update(bytes).digest();
const testCredentials = testPassword === undefined ? null : hash(`tester:${testPassword}`);
const dist = new URL('./dist/', import.meta.url);

try {
  await access(new URL('index.html', dist));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  console.error('The production build is missing. Run npm run build before starting the server.');
  process.exit(1);
}

const server = createServer(async (request, response) => {
  if (testCredentials) {
    const credentials = /^Basic ([a-z0-9+/]+=*)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (!credentials || !timingSafeEqual(hash(Buffer.from(credentials, 'base64')), testCredentials)) {
      response.writeHead(401, {
        'WWW-Authenticate': 'Basic realm="Melynora private test", charset="UTF-8"',
        'Cache-Control': 'no-store',
      }).end();
      return;
    }
  }
  const path = request.url?.split('?')[0];
  if (path === '/api/psarc' || path === '/api/youtube' || path === '/api/youtube/search' || path === '/api/youtube/warmups' || path === '/api/lyrics/sync' || path === '/api/lyrics/search' || path === '/api/lyrics/fetch') {
    if (request.method !== 'POST') {
      response.writeHead(405, { Allow: 'POST', 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: `POST to ${path}.` }));
      return;
    }
    if (path === '/api/psarc') await handlePsarcImport(request, response);
    else if (path === '/api/lyrics/sync') await handleLyricsSync(request, response);
    else if (path === '/api/youtube/search') await handleYoutubeSearch(request, response);
    else if (path === '/api/youtube/warmups') await handleYoutubeWarmups(request, response);
    else if (path === '/api/lyrics/search') await handleLyricsSearch(request, response);
    else if (path === '/api/lyrics/fetch') await handleLyricsFetch(request, response);
    else await handleYoutubeImport(request, response);
    return;
  }
  const file = path === '/' ? 'index.html' : /^\/assets\/[A-Za-z0-9_-]+\.(?:js|css|svg|png|webp|woff2)$/.test(path) && path.slice(1);
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  if (!file) {
    response.writeHead(404).end();
    return;
  }

  const asset = new URL(file, dist);
  try {
    const { size } = await stat(asset);
    response.writeHead(200, {
      'Content-Type': types[file.split('.').at(-1)],
      'Content-Length': size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(asset).on('error', () => response.destroy()).pipe(response);
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
});

server.on('error', (error) => {
  if (!desktop || error.code !== 'EADDRINUSE' || !port) throw error;
  server.listen(0, '127.0.0.1');
});
server.listen(port, '127.0.0.1', () => {
  if (desktop) return console.log(server.address().port);
  console.log(`Melynora is running at http://127.0.0.1:${server.address().port}`);
  if (testCredentials) console.log('Shared tester access is enabled.');
});

if (desktop) {
  // The window owns the input pipe. Exit even if the launcher crashes.
  process.stdin.on('end', () => process.exit(0)).resume();
}
