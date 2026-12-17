// YouTube link parsing shared by the server (youtube-import.js) and the browser
// (src/YoutubeImport.jsx). Keep it free of Node-only imports.

export function youtubeVideoId(input) {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) return value;
  let parsed;
  try {
    parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^www\.|^m\./, '');
  let id = null;
  if (host === 'youtu.be') id = parsed.pathname.split('/')[1];
  else if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
    if (parsed.pathname === '/watch') id = parsed.searchParams.get('v');
    else {
      const match = /^\/(?:shorts|live|embed|v)\/([A-Za-z0-9_-]{11})/.exec(parsed.pathname);
      id = match?.[1];
    }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

// The video ID when the search box holds a YouTube link. A bare 11-character
// word stays a search, since song or artist names can look like an ID.
export function youtubeLinkId(input) {
  if (typeof input !== 'string' || !/youtu\.?be/i.test(input)) return null;
  return youtubeVideoId(input);
}
