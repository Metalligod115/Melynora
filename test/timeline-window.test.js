import { test } from 'node:test';
import { equal, ok } from 'node:assert/strict';
import { canScrubTimeline, timeAtX, TIMELINE_PLOT_LEFT, TIMELINE_PLOT_RIGHT_INSET, truncateSamples, visibleWindow } from '../src/timeline.js';

test('visible window centers on the playhead and clamps to the song edges', () => {
  const middle = visibleWindow(100, 50, 10);
  equal(middle.start, 45);
  equal(middle.end, 55);
  equal(visibleWindow(100, 1, 10).start, 0);
  equal(visibleWindow(100, 99, 10).end, 100);
  const short = visibleWindow(4, 2, 10); // snippet longer than the song
  equal(short.start, 0);
  equal(short.end, 4);
});

test('timeAtX maps plot edges to the window edges and clamps beyond them', () => {
  const width = 800;
  const win = visibleWindow(100, 50, 10); // 45..55
  const right = width - TIMELINE_PLOT_RIGHT_INSET;
  equal(timeAtX(TIMELINE_PLOT_LEFT, width, win), 45);
  equal(timeAtX(right, width, win), 55);
  equal(timeAtX(-50, width, win), 45);
  equal(timeAtX(width + 50, width, win), 55);
  ok(Math.abs(timeAtX((TIMELINE_PLOT_LEFT + right) / 2, width, win) - 50) < 1e-9);
});

test('truncateSamples drops recorded pitch at and after the scrub target', () => {
  const samples = Array.from({ length: 100 }, (_, index) => ({ hz: 440, index }));
  truncateSamples(samples, 0); // scrubbed back to 0:00: pitchline gone
  equal(samples.length, 0);

  const midSong = Array.from({ length: 100 }, (_, index) => ({ hz: 440, index }));
  truncateSamples(midSong, 1); // 1s at 0.05s frames keeps frames 0..19
  equal(midSong.length, 20);
  equal(midSong.at(-1).index, 19);

  truncateSamples(midSong, 99); // scrubbing forward past the recording keeps it
  equal(midSong.length, 20);
});

test('timeline can be scrubbed after a song finishes but not during a scored run', () => {
  equal(canScrubTimeline({ ready: true, scoredRun: false }), true); // finished song, sing mode
  equal(canScrubTimeline({ ready: true, scoredRun: true }), false); // scored run in progress
  equal(canScrubTimeline({ ready: false, scoredRun: false }), false); // nothing loaded
});

test('a dragged selection between two x positions spans the expected seconds', () => {
  const width = 1000;
  const win = visibleWindow(200, 100, 20); // 90..110
  const plotWidth = width - TIMELINE_PLOT_LEFT - TIMELINE_PLOT_RIGHT_INSET;
  const from = timeAtX(TIMELINE_PLOT_LEFT + plotWidth * 0.25, width, win);
  const to = timeAtX(TIMELINE_PLOT_LEFT + plotWidth * 0.75, width, win);
  equal(from, 95);
  equal(to, 105);
});

test('note scale groups labels into one band per visible octave', async () => {
  const { noteScaleLayout } = await import('../src/timeline.js');
  // B3 (59) .. D5 (74): parts of octaves 3, 4 and 5.
  const layout = noteScaleLayout({ low: 59, high: 74, top: 20, bottom: 230 });
  equal(layout.bands.map((band) => band.octave).join(), '3,4,5');
  const octave4 = layout.bands[1];
  ok(octave4.numbered);
  ok(octave4.top < octave4.bottom);
  // Labels inside a numbered band drop the octave digit; sharps are not labeled.
  const c4 = layout.labels.find((label) => label.note === 60);
  equal(c4.text, 'C');
  ok(layout.labels.every((label) => !label.text.includes('♯')));
});

test('note scale keeps labels apart and favors C when rows are tight', async () => {
  const { noteScaleLayout } = await import('../src/timeline.js');
  const layout = noteScaleLayout({ low: 48, high: 72, top: 20, bottom: 165 });
  const rows = layout.labels.map((label) => label.row).sort((a, b) => a - b);
  for (let i = 1; i < rows.length; i++) ok(rows[i] - rows[i - 1] >= 11);
  for (const c of [48, 60, 72]) ok(layout.labels.some((label) => label.note === c));
});

test('lit notes always get a label and hide only colliding neighbors', async () => {
  const { noteScaleLayout } = await import('../src/timeline.js');
  const base = { low: 55, high: 69, top: 20, bottom: 230 };
  const plain = noteScaleLayout(base);
  const lit = noteScaleLayout({ ...base, lit: [61] }); // C♯4 sits between C4 and D4
  const sharp = lit.labels.find((label) => label.note === 61);
  ok(sharp.lit);
  equal(sharp.text, 'C♯');
  // Grid rows don't move when a note lights up.
  equal(lit.gridRows.join(), plain.gridRows.join());
  ok(lit.labels.some((label) => label.note === 67)); // G4 is far away and stays
});

test('notesAtPlayhead reads the reference note and recent voice note', async () => {
  const { notesAtPlayhead } = await import('../src/timeline.js');
  const targets = [0, 0, 440, 440, 440];
  const voice = (index) => (index === 2 ? 69 : null);
  const at = notesAtPlayhead(0.2, targets, voice); // frame 4, voice lags two frames
  equal(at.reference, 69);
  equal(at.voice, 69);
  equal(notesAtPlayhead(0, targets, voice).reference, null);
});
