import { useEffect } from 'react';

const EXTENSIONS = {
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
};

// Paste-a-YouTube-URL import: the local server (server.js + yt-dlp) extracts
// the audio and returns it as a file, which is then loaded exactly like an
// uploaded lead recording so its pitch lands on the timeline. Only import
// videos you own or have permission to use.
export default function YoutubeImport({ onImport }) {
  useEffect(() => {
    const form = document.getElementById('youtube-form');
    const input = document.getElementById('youtube-url');
    const button = document.getElementById('youtube-import');
    const status = document.getElementById('youtube-status');
    if (!form || !input || !button || !status) return;
    const controller = new AbortController();

    async function submit(event) {
      event.preventDefault();
      const url = input.value.trim();
      if (!url) return;
      button.disabled = true;
      input.disabled = true;
      status.textContent = 'Downloading audio from YouTube…';
      // Subtitles fetch in parallel with the audio; missing/unavailable
      // subtitles just mean the song loads without a lyric strip.
      const fetchLyrics = async () => {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            const res = await fetch('/api/youtube/lyrics', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url }),
              signal: controller.signal,
            });
            if (!res.ok) {
              if (res.status >= 500 && attempt === 0) continue; // transient (e.g. rate-limited): retry once
              return null;
            }
            const data = await res.json().catch(() => null);
            return data?.lines?.length ? data.lines : null;
          } catch {
            if (attempt === 0 && !controller.signal.aborted) continue;
            return null;
          }
        }
        return null;
      };
      let lyricsSettled = false;
      const lyricsPromise = fetchLyrics().finally(() => { lyricsSettled = true; });
      try {
        const response = await fetch('/api/youtube', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url }),
          signal: controller.signal,
        });
        if (!response.ok) {
          let message = response.status === 405
            ? 'This server answered the page but does not support YouTube import (405). Restart the server running this page (npm start, or npm run dev) on the latest code, then try again.'
            : `YouTube import failed (${response.status}).`;
          try {
            message = (await response.json()).error || message;
          } catch { /* keep the status-based message */ }
          throw new Error(message);
        }
        const blob = await response.blob();
        const type = response.headers.get('content-type')?.split(';')[0].trim() || 'audio/mp4';
        let title = 'YouTube audio';
        try {
          title = decodeURIComponent(response.headers.get('x-video-title') || '') || title;
        } catch { /* keep the fallback title */ }
        title = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim() || 'YouTube audio';
        const file = new File([blob], `${title}.${EXTENSIONS[type] || 'm4a'}`, { type });
        if (!lyricsSettled) status.textContent = 'Syncing lyrics with audio…';
        const lyrics = await lyricsPromise;
        status.textContent = '';
        onImport({ title, file, leadFile: null, solo: true, lyrics });
      } catch (error) {
        if (controller.signal.aborted) return;
        status.textContent = error instanceof TypeError
          ? 'Could not reach the server for YouTube import. When using the Vite dev server, also run npm start so /api/youtube is available.'
          : error.message;
      } finally {
        if (!controller.signal.aborted) {
          button.disabled = false;
          input.disabled = false;
        }
      }
    }

    form.addEventListener('submit', submit);
    return () => {
      controller.abort();
      form.removeEventListener('submit', submit);
    };
  }, [onImport]);

  return null;
}
