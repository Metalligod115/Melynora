import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { handlePsarcImport } from './psarc-import.js';
import { handleLyricsFetch, handleLyricsSearch, handleLyricsSync, handleYoutubeImport, handleYoutubeSearch, handleYoutubeWarmups } from './youtube-import.js';

function importEndpointsPlugin() {
  return {
    name: 'melynora-import-endpoints',
    configureServer(server) {
      const handler = (handle) => async (request, response) => {
        if (request.method !== 'POST') {
          response.writeHead(405, { Allow: 'POST', 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ error: 'Use POST for this endpoint.' }));
          return;
        }
        await handle(request, response);
      };
      // Register specific routes before the /api/youtube prefix.
      server.middlewares.use('/api/youtube/search', handler(handleYoutubeSearch));
      server.middlewares.use('/api/youtube/warmups', handler(handleYoutubeWarmups));
      server.middlewares.use('/api/psarc', handler(handlePsarcImport));
      server.middlewares.use('/api/lyrics/sync', handler(handleLyricsSync));
      server.middlewares.use('/api/lyrics/search', handler(handleLyricsSearch));
      server.middlewares.use('/api/lyrics/fetch', handler(handleLyricsFetch));
      server.middlewares.use('/api/youtube', handler(handleYoutubeImport));
    },
  };
}

// `npm run dev:mobile` serves over HTTPS on the LAN so phones get microphone access
// (browsers only allow getUserMedia on HTTPS or localhost).
export default defineConfig(({ mode }) => {
  const mobile = mode === 'mobile';
  return {
    // VITE_BASE lets the GitHub Pages build serve from /<repo>/ (see .github/workflows/pages.yml).
    base: process.env.VITE_BASE ?? '/',
    plugins: [react(), importEndpointsPlugin(), ...(mobile ? [basicSsl()] : [])],
    server: { host: mobile ? true : '127.0.0.1' },
    build: { assetsInlineLimit: 0 },
  };
});
