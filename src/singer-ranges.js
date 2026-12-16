// Working ("sheet music") ranges: lowest to highest note across each singer's
// officially published songs (Musicnotes arrangements, via FindKaraoke).
// These are deliberately NOT lifetime extremes from press/fan databases, which
// often include one-off falsetto, whistle or fry notes spanning 3-5 octaves.
// A working range is comparable to the comfortable notes this app's test
// measures, so the bars on the chart genuinely line up. Figures are still
// approximate: they depend on which songs were sampled, and sources disagree
// by a semitone or two. MIDI notes: C4 (middle C) = 60, A4 = 69.
export const SINGERS = [
  // Lower male voices
  { name: 'Brad Delp', low: 40, high: 66 }, // E2-F#4
  { name: 'Frank Sinatra', low: 41, high: 67 }, // F2-G4
  { name: 'Johnny Cash', low: 41, high: 67 }, // F2-G4 (same range as Sinatra; de-duplicated in matches)
  { name: 'Randy Travis', low: 43, high: 64 }, // G2-E4
  { name: 'Willie Nelson', low: 44, high: 64 }, // G#2-E4
  { name: 'Elvis Presley', low: 43, high: 69 }, // G2-A4
  { name: 'Leonard Cohen', low: 45, high: 69 }, // A2-A4
  { name: 'Prince', low: 46, high: 69 }, // Bb2-A4
  { name: 'John Mayer', low: 41, high: 69 }, // F2-A4
  { name: 'Josh Groban', low: 43, high: 70 }, // G2-Bb4
  { name: 'George Michael', low: 42, high: 72 }, // F#2-C5
  // Tenors
  { name: 'Jim Morrison', low: 48, high: 69 }, // C3-A4
  { name: 'Phil Collins', low: 48, high: 71 }, // C3-B4
  { name: 'Michael Jackson', low: 44, high: 73 }, // G#2-C#5
  { name: 'Stevie Wonder', low: 45, high: 73 }, // A2-Db5
  { name: 'Bruno Mars', low: 50, high: 74 }, // D3-D5
  { name: 'Harry Styles', low: 45, high: 74 }, // A2-D5
  { name: 'The Weeknd', low: 48, high: 75 }, // C3-Eb5
  { name: 'Benson Boone', low: 50, high: 77 }, // D3-F5
  // Lower female voices
  { name: 'Nina Simone', low: 48, high: 73 }, // C3-C#5
  { name: 'Lana Del Rey', low: 49, high: 76 }, // C#3-E5
  { name: 'Karen Carpenter', low: 50, high: 76 }, // D3-E5
  { name: 'Dolly Parton', low: 52, high: 76 }, // E3-E5
  { name: 'Lady Gaga', low: 53, high: 76 }, // F3-E5
  { name: 'Kacey Musgraves', low: 51, high: 75 }, // D#3-Eb5
  { name: 'Taylor Swift', low: 50, high: 77 }, // D3-F5 (same range as Benson Boone; de-duplicated)
  { name: 'Billie Eilish', low: 52, high: 79 }, // E3-G5
  { name: 'Madonna', low: 55, high: 79 }, // G3-G5
  { name: 'Whitney Houston', low: 49, high: 81 }, // Db3-A5
  { name: 'Diana Ross', low: 53, high: 81 }, // F3-A5
  { name: 'Kelly Clarkson', low: 53, high: 84 }, // F3-C6
];

// A singer only counts as similar when both endpoints are close: each within
// 5 semitones and 7 semitones apart in total. That keeps the chart bars
// visibly aligned instead of forcing a "closest" singer whose range is
// really a different size or position. Singers with an identical range to a
// closer-ranked match are skipped so the slots show distinct bars.
export function findSimilarSingers(low, high) {
  if (!Number.isFinite(low) || !Number.isFinite(high) || low > high) return [];
  const seen = new Set();
  return SINGERS
    .map((singer) => ({ ...singer, distance: Math.abs(singer.low - low) + Math.abs(singer.high - high) }))
    .filter((singer) => Math.abs(singer.low - low) <= 5 && Math.abs(singer.high - high) <= 5 && singer.distance <= 7)
    .sort((a, b) => a.distance - b.distance)
    .filter((singer) => {
      const key = `${singer.low}-${singer.high}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 3);
}
