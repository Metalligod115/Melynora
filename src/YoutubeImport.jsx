import { useEffect, useRef, useState } from 'react';
import { clearYoutubeHistory, readYoutubeHistory, rememberYoutubeVideo } from './youtube-history.js';
import { cacheYoutubeAudio, clearCachedYoutubeAudio, pruneYoutubeAudio, readCachedYoutubeAudio } from './youtube-cache.js';

const EXTENSIONS = {
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
};

async function downloadVideo(url, signal) {
  // Lyrics are not fetched here: the practice page offers a "Find lyrics" search.
  const response = await fetch('/api/youtube', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    signal,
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
  return { title, file, leadFile: null, solo: true, lyrics: null };
}

function VideoList({ label, videos, onPick }) {
  return (
    <ul className="youtube-results" aria-label={label}>
      {videos.map(video => (
        <li key={video.id}>
          <button type="button" onClick={() => onPick(video)}>
            <img src={`https://i.ytimg.com/vi/${video.id}/mqdefault.jpg`} alt="" loading="lazy" />
            <span>{video.title}<small>{video.channel}</small></span>
            {video.duration && <small>{Math.floor(video.duration / 60)}:{String(video.duration % 60).padStart(2, '0')}</small>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function YoutubeImport({ onImport }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(readYoutubeHistory);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  async function run(video) {
    if (busy || (!video && !query.trim())) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      if (video) {
        // Reuse audio already saved in this browser; only download when it is missing.
        const cached = await readCachedYoutubeAudio(video.id);
        let selection;
        if (cached) {
          setStatus(`Opening saved audio for ${video.title}…`);
          selection = { title: cached.title, file: cached.file, leadFile: null, solo: true, lyrics: null };
        } else {
          setStatus(`Downloading audio for ${video.title}…`);
          selection = await downloadVideo(video.id, controller.signal);
          if (controller.signal.aborted) return;
          void cacheYoutubeAudio(video.id, { title: selection.title, file: selection.file });
        }
        if (controller.signal.aborted) return;
        onImport(selection);
        const next = rememberYoutubeVideo(video);
        setHistory(next);
        void pruneYoutubeAudio(next.map((item) => item.id));
        setResults([]);
        setStatus('');
      } else {
        setResults([]);
        setStatus('Searching YouTube…');
        const response = await fetch('/api/youtube/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: query.trim() }),
          signal: controller.signal,
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(data?.results)) {
          throw new Error(data?.error || 'YouTube search is unavailable. Restart the server and try again.');
        }
        setResults(data.results);
        setStatus(data.results.length ? 'Choose a video to practice.' : 'No matching videos up to 15 minutes. Try another search.');
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        controller.abort();
        setStatus(error instanceof TypeError ? 'Could not reach the server. Please try again.' : error.message);
      }
    } finally {
      setBusy(false);
    }
  }

  function clearResults() {
    setResults([]);
    setStatus('');
  }

  return (
    <form className="youtube-import" onSubmit={event => { event.preventDefault(); run(); }}>
      <input type="search" aria-label="Song or artist" placeholder="Song or artist" maxLength={200}
        value={query} disabled={busy} onChange={event => { setQuery(event.target.value); clearResults(); }} />
      <button className="button secondary" disabled={busy || !query.trim()}>Search YouTube</button>
      <p className="youtube-status" role="status">{status}</p>
      {results.length > 0 && !busy && (
        <>
          <VideoList label="YouTube results" videos={results} onPick={run} />
          <button className="button quiet" type="button" onClick={clearResults}>Close results</button>
        </>
      )}
      {results.length === 0 && !busy && history.length > 0 && (
        <section className="youtube-recent" aria-label="Recently imported">
          <div className="youtube-recent-heading">
            <span>Recent imports</span>
            <button className="button quiet" type="button" onClick={() => { void clearCachedYoutubeAudio(); setHistory(clearYoutubeHistory()); }}>Clear history</button>
          </div>
          <VideoList label="Recently imported videos" videos={history} onPick={run} />
        </section>
      )}
    </form>
  );
}
