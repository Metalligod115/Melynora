const KEY = 'melynora.history.v1';

export function readHistory() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

export function saveSongEntry(song, update) {
  const history = readHistory();
  const entry = history[song.id] ?? { title: song.title, results: [], flags: [] };
  update(entry);
  entry.title = song.title;
  history[song.id] = entry;
  localStorage.setItem(KEY, JSON.stringify(history));
}

export function deleteSongEntry(id) {
  const history = readHistory();
  delete history[id];
  localStorage.setItem(KEY, JSON.stringify(history));
}
