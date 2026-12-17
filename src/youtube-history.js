const KEY = 'melynora.youtube-history.v1';
const LIMIT = 10;

// Recently imported YouTube videos, newest first. Storage can be unavailable
// (private windows, blocked site data), so every access degrades to empty.
export function readYoutubeHistory() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list)
      ? list.filter((video) => typeof video?.id === 'string' && typeof video?.title === 'string')
      : [];
  } catch {
    return [];
  }
}

export function rememberYoutubeVideo(video) {
  const entry = {
    id: video.id,
    title: video.title,
    channel: typeof video.channel === 'string' ? video.channel : '',
    duration: Number.isFinite(video.duration) ? video.duration : null,
  };
  const next = [entry, ...readYoutubeHistory().filter((item) => item.id !== video.id)].slice(0, LIMIT);
  writeYoutubeHistory(next);
  return next;
}

export function clearYoutubeHistory() {
  try {
    localStorage.removeItem(KEY);
  } catch { /* nothing stored to clear */ }
  return [];
}

function writeYoutubeHistory(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch { /* history is a convenience; the import itself already succeeded */ }
}
