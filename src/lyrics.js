// Timed-lyrics parsing shared by every source: uploaded .lrc/.srt/.vtt/.txt
// files, subtitle/transcription lines from the server, and the demo.
// A lyric line is { start, end, text, words? } in seconds, where words is an
// optional array of { start, end, text } in seconds.

function decodeEntities(text) {
  return String(text ?? '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

function cleanText(text) {
  return decodeEntities(String(text ?? '').replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeWords(words, limit) {
  if (!Array.isArray(words) || !words.length) return null;
  const cleaned = words
    .map((word) => {
      const start = Number(word?.start);
      const text = cleanText(word?.text);
      if (!Number.isFinite(start) || start < 0 || start >= limit || !text) return null;
      let end = Number(word?.end);
      if (!Number.isFinite(end) || end <= start) end = start + 0.15;
      end = Math.min(end, limit);
      if (end <= start) end = limit;
      return { start, end, text };
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start);
  for (let i = 0; i < cleaned.length - 1; i += 1) {
    if (cleaned[i].end > cleaned[i + 1].start && cleaned[i + 1].start > cleaned[i].start) {
      cleaned[i].end = Math.max(cleaned[i].start + 0.03, cleaned[i + 1].start);
    }
  }
  return cleaned.length ? cleaned : null;
}

function sanitize(lines, duration) {
  const limit = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  return lines
    .map((line) => {
      const words = sanitizeWords(line?.words, limit);
      const rawStart = Number(line?.start);
      const start = Number.isFinite(rawStart) && rawStart >= 0 && rawStart < limit
        ? (words ? Math.min(rawStart, words[0].start) : rawStart)
        : (words ? words[0].start : NaN);
      const text = cleanText(line?.text) || (words ? words.map((w) => w.text).join(' ') : '');
      if (!Number.isFinite(start) || start < 0 || start >= limit || !text) return null;
      let end = Number(line?.end);
      if (!Number.isFinite(end) || end <= start) end = words ? words.at(-1).end : start + 2;
      if (words) end = Math.max(end, words.at(-1).end);
      end = Math.min(end, limit);
      if (end <= start) end = limit; // start < limit, so this stays after start
      return words ? { start, end, text, words } : { start, end, text };
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start);
}

function distributeTimedWords(tokens, start, end, words, joinPrev = false) {
  if (!tokens.length) return;
  const weights = tokens.map((token) => Math.max(1, token.length));
  const total = weights.reduce((sum, n) => sum + n, 0);
  const span = Math.max(0.05 * tokens.length, end - start);
  let cursor = start;
  tokens.forEach((token, index) => {
    const dur = span * (weights[index] / total);
    const wStart = cursor;
    const wEnd = Math.max(wStart + 0.04, cursor + dur);
    cursor += dur;
    if (index === 0 && joinPrev && words.length) {
      words[words.length - 1].text += token;
      words[words.length - 1].end = Math.max(words[words.length - 1].end, wEnd);
    } else {
      words.push({ start: wStart, end: wEnd, text: token });
    }
  });
}

function parseInlineTimedWords(rawText, cueStart, cueEnd, tagRegex, parseTagTime) {
  const matches = [...rawText.matchAll(tagRegex)];
  if (!matches.length) return null;
  const spans = [];
  let cursor = 0;
  let spanStart = cueStart;
  for (const match of matches) {
    const tagTime = parseTagTime(match);
    const chunk = decodeEntities(rawText.slice(cursor, match.index).replace(/<[^>]+>/g, ''));
    if (tagTime !== null) {
      spans.push({ start: spanStart, end: Math.max(spanStart + 0.04, tagTime), raw: chunk });
      spanStart = tagTime;
    }
    cursor = match.index + match[0].length;
  }
  const tail = decodeEntities(rawText.slice(cursor).replace(/<[^>]+>/g, ''));
  spans.push({ start: spanStart, end: Math.max(spanStart + 0.08, cueEnd), raw: tail });

  const words = [];
  let prevEndedWithSpace = true;
  for (const span of spans) {
    const trimmed = span.raw.replace(/\s+/g, ' ').trim();
    if (!trimmed) {
      if (/\s/.test(span.raw)) prevEndedWithSpace = true;
      continue;
    }
    const joinPrev = !prevEndedWithSpace && !/^\s/.test(span.raw) && words.length > 0 && !/^[(\["'“]/.test(trimmed);
    const tokens = trimmed.split(' ').filter(Boolean);
    distributeTimedWords(tokens, span.start, span.end, words, joinPrev);
    prevEndedWithSpace = /\s$/.test(span.raw);
  }
  return words.length ? words : null;
}

function parseLrc(text) {
  const lines = [];
  for (const row of text.split(/\r?\n/)) {
    const tags = [...row.matchAll(/\[(\d+):(\d{1,2}(?:\.\d+)?)\]/g)];
    if (!tags.length) continue;
    const body = row.replace(/\[[^\]]*\]/g, '');
    const lyric = cleanText(body);
    if (!lyric) continue;
    const hasWordTags = tags.length === 1 && /<(\d+):(\d{1,2}(?:\.\d+)?)>/.test(body);
    for (const [, minutes, seconds] of tags) {
      const start = Number(minutes) * 60 + Number(seconds);
      const entry = { start, end: start + 3, text: lyric };
      if (hasWordTags) {
        const words = parseInlineTimedWords(
          body,
          start,
          start + 3,
          /<(\d+):(\d{1,2}(?:\.\d+)?)>/g,
          (match) => Number(match[1]) * 60 + Number(match[2]),
        );
        if (words?.length) {
          entry.words = words;
          entry.end = words.at(-1).end;
        }
      }
      lines.push(entry);
    }
  }
  return lines.length ? lines : null;
}

function parseTimestamp(value) {
  const token = String(value ?? '').trim().split(/\s+/)[0];
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(token);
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
    if (start === null || end === null) continue;
    let contentRows = rows.slice(timing + 1).filter((row) => row.trim());
    if (!contentRows.length) continue;
    const last = lines.at(-1);
    while (contentRows.length > 1 && last && cleanText(contentRows[0]) === last.text) {
      contentRows = contentRows.slice(1);
    }
    const joinedRaw = contentRows.join(' ');
    const words = parseInlineTimedWords(
      joinedRaw,
      start,
      end,
      /<((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)>/g,
      (match) => parseTimestamp(match[1]),
    );
    if (words) {
      const lyric = words.map((w) => w.text).join(' ');
      if (!lyric || (last && lyric === last.text)) continue;
      lines.push({ start: words[0].start, end: words.at(-1).end, text: lyric, words });
      continue;
    }
    const lyric = cleanText(joinedRaw);
    if (!lyric) continue;
    if (last && lyric === last.text) {
      if (!last.words?.length) last.end = end;
      continue;
    }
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
  return sorted.map((line, index) => {
    const nextStart = index + 1 < sorted.length ? sorted[index + 1].start : line.start + 4;
    if (line.words?.length) {
      const lastWord = line.words.at(-1);
      if (nextStart > lastWord.start && lastWord.end > nextStart) lastWord.end = nextStart;
      return { ...line, end: Math.max(line.start, lastWord.end) };
    }
    return { ...line, end: nextStart };
  });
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

export function wordProgress(word, time) {
  if (!word) return 0;
  if (time <= word.start) return 0;
  if (time >= word.end) return 1;
  return (time - word.start) / Math.max(0.04, word.end - word.start);
}

export function lineProgress(line, time) {
  if (!line) return 0;
  if (time <= line.start) return 0;
  if (time >= line.end) return 1;
  return (time - line.start) / Math.max(0.1, line.end - line.start);
}

export function hasWordTimings(lines) {
  return Array.isArray(lines) && lines.some((line) => line?.words?.length > 0);
}

const AUDIO_EXTENSION = /\.(?:mp3|m4a|mp4|wav|flac|ogg|opus|webm|aac)$/i;
const NOISE_TAG = /official|video|audio|lyrics?|hd|4k|remaster(?:ed)?|explicit|visualizer|isolated|vocals?|stems?|instrumental|karaoke/i;

// Search text for a lyrics lookup, from an audio file name or a video title:
// drops the extension, promo tags like "(Official Video)" and vocal-stem labels.
export function lyricsSearchQuery(name) {
  return String(name ?? '')
    .replace(AUDIO_EXTENSION, '')
    .replace(/_+/g, ' ')
    .replace(/\s*[([][^)\]]*[)\]]/g, (group) => (NOISE_TAG.test(group) ? ' ' : group))
    .replace(/\s*[-–]\s*(?:isolated\s+vocals?|vocals?|instrumental)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// True when the input carries its own timestamps (LRC, SRT, VTT or timed
// arrays). Plain text does not: its times are only an even spread.
export function hasTimestamps(input) {
  if (Array.isArray(input)) return true;
  if (typeof input !== 'string' || !input.trim()) return false;
  return Boolean(parseLrc(input) || parseTimedBlocks(input));
}
