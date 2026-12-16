import { test } from 'node:test';
import { equal, ok } from 'node:assert/strict';
import { timeAtX, TIMELINE_PLOT_LEFT, TIMELINE_PLOT_RIGHT_INSET, visibleWindow } from '../src/timeline.js';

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

test('a dragged selection between two x positions spans the expected seconds', () => {
  const width = 1000;
  const win = visibleWindow(200, 100, 20); // 90..110
  const plotWidth = width - TIMELINE_PLOT_LEFT - TIMELINE_PLOT_RIGHT_INSET;
  const from = timeAtX(TIMELINE_PLOT_LEFT + plotWidth * 0.25, width, win);
  const to = timeAtX(TIMELINE_PLOT_LEFT + plotWidth * 0.75, width, win);
  equal(from, 95);
  equal(to, 105);
});
