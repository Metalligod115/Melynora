import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { handleYoutubeImport } from './youtube-import.js';

// Serves POST /api/youtube in dev too, so the YouTube import box works on
// the Vite dev server without a separate production server running.
function youtubeImportPlugin() {
  return {
    name: 'melynora-youtube-import',
    configureServer(server) {
      server.middlewares.use('/api/youtube', async (request, response) => {
        if (request.method !== 'POST') {
          response.writeHead(405, { Allow: 'POST', 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ error: 'POST a YouTube URL to /api/youtube.' }));
          return;
        }
        await handleYoutubeImport(request, response);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), youtubeImportPlugin()],
  server: { host: '127.0.0.1' },
  build: { assetsInlineLimit: 0 },
});
