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
