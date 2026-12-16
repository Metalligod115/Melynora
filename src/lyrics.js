// Timed-lyrics parsing shared by every source: uploaded .lrc/.srt/.vtt/.txt
// files, subtitle lines from the YouTube import endpoint, and the demo.
// A lyric line is { start, end, text } in seconds.

function cleanText(text) {
  return String(text ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitize(lines, duration) {
  const limit = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  return lines
    .map((line) => {
      const start = Number(line?.start);
      const text = cleanText(line?.text);
      if (!Number.isFinite(start) || start < 0 || start >= limit || !text) return null;
      let end = Number(line?.end);
      if (!Number.isFinite(end) || end <= start) end = start + 2;
      end = Math.min(end, limit);
      if (end <= start) end = limit; // start < limit, so this stays after start
      return { start, end, text };
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start);
}

function parseLrc(text) {
  const lines = [];
  for (const row of text.split(/\r?\n/)) {
    const tags = [...row.matchAll(/\[(\d+):(\d{1,2}(?:\.\d+)?)\]/g)];
    if (!tags.length) continue;
    const lyric = cleanText(row.replace(/\[[^\]]*\]/g, ''));
    if (!lyric) continue;
    for (const [, minutes, seconds] of tags) {
      lines.push({ start: Number(minutes) * 60 + Number(seconds), end: Number(minutes) * 60 + Number(seconds) + 3, text: lyric });
    }
  }
  return lines.length ? lines : null;
}

function parseTimestamp(value) {
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(value.trim());
  if (!match) return null;
  const [, hours, minutes, seconds, fraction] = match;
  return Number(hours || 0) * 3600 + Number(minutes) * 60 + Number(seconds) + (fraction ? Number(`0.${fraction}`) : 0);
}

function parseTimedBlocks(text) {
  const lines = [];
  for (const block of text.split(/\r?\n\r?\n+/)) {
    const rows = block.split(/\r?\n/);
    const timing = rows.findIndex((row) => row.includes('-->'));
    if (timing < 0) continue;
    const [rawStart, rawEnd] = rows[timing].split('-->');
    const start = parseTimestamp(rawStart);
    const end = parseTimestamp(rawEnd);
    const lyric = cleanText(rows.slice(timing + 1).join(' '));
    if (start === null || end === null || !lyric) continue;
    lines.push({ start, end, text: lyric });
  }
  return lines.length ? lines : null;
}

export function parseLyrics(input, duration = 0) {
  if (Array.isArray(input)) return sanitize(input, duration);
  if (typeof input !== 'string' || !input.trim()) return [];
  const fromLrc = parseLrc(input);
  if (fromLrc) return sanitize(withSequentialEnds(fromLrc), duration);
  const fromBlocks = parseTimedBlocks(input);
  if (fromBlocks) return sanitize(fromBlocks, duration);
  // Plain text: one line per lyric line, spread evenly over the song.
  const rows = input.split(/\r?\n/).map(cleanText).filter(Boolean);
  if (!rows.length || !(duration > 0)) return [];
  const span = duration / rows.length;
  return rows.map((text, index) => ({ start: index * span, end: (index + 1) * span, text }));
}

// LRC tags usually only mark starts; extend each line to the next start.
function withSequentialEnds(lines) {
  const sorted = [...lines].sort((a, b) => a.start - b.start);
  return sorted.map((line, index) => ({
    ...line,
    end: index + 1 < sorted.length ? sorted[index + 1].start : line.start + 4,
  }));
}

// Index of the line being sung at `time`, or -1 before the first line.
export function lyricIndexAt(lines, time) {
  let index = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].start <= time) index = i;
    else break;
  }
  return index;
}
