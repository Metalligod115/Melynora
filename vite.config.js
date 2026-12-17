import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { handleLyricsSync, handleYoutubeImport, handleYoutubeLyrics } from './youtube-import.js';

// Serves POST /api/youtube in dev too, so the YouTube import box works on
// the Vite dev server without a separate production server running.
function youtubeImportPlugin() {
  return {
    name: 'melynora-youtube-import',
    configureServer(server) {
      const handler = (handle) => async (request, response) => {
        if (request.method !== 'POST') {
          response.writeHead(405, { Allow: 'POST', 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ error: 'POST a YouTube URL here.' }));
          return;
        }
        await handle(request, response);
      };
      // Lyrics first: connect prefix matching would send /api/youtube/lyrics
      // to the /api/youtube handler otherwise.
      server.middlewares.use('/api/lyrics/sync', handler(handleLyricsSync));
      server.middlewares.use('/api/youtube/lyrics', handler(handleYoutubeLyrics));
      server.middlewares.use('/api/youtube', handler(handleYoutubeImport));
    },
  };
}

export default defineConfig({
  plugins: [react(), youtubeImportPlugin()],
  server: { host: '127.0.0.1' },
  build: { assetsInlineLimit: 0 },
});
