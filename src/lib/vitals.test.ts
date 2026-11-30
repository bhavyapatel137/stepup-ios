/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergedMinutes, restingHrLevel, sleepWindow, spo2Level, summarizeHeartRate, summarizeSpo2, toPercent } from './vitals.ts';

const t = (h: number, m = 0) => new Date(2026, 10, 30, h, m).toISOString();

test('heart rate summary ignores impossible values and picks the latest', () => {
  const s = summarizeHeartRate([
    { value: 72, time: t(9) },
    { value: 130, time: t(18) },
    { value: 400, time: t(19) }, // sensor glitch
    { value: 64, time: t(7) },
  ]);
  assert.deepEqual([s?.latest.value, s?.min, s?.max, s?.avg, s?.count], [130, 64, 130, 89, 3]);
  assert.equal(summarizeHeartRate([]), null);
});

test('SpO2 accepts fractions or percentages', () => {
  assert.equal(Math.round(toPercent(0.97)), 97);
  assert.equal(toPercent(96), 96);
  const s = summarizeSpo2([
    { value: 0.98, time: t(2) },
    { value: 94, time: t(3) },
    { value: 0.2, time: t(4) }, // invalid
  ]);
  assert.deepEqual([s?.latest.value, s?.min, s?.avg], [94, 94, 96]);
});

test('sleep merges overlapping phone + watch records', () => {
  const r = mergedMinutes([
    { start: t(0), end: t(6) },
    { start: t(5), end: t(7) }, // overlaps
    { start: t(23 - 24 + 24, 30), end: t(23, 45) }, // separate 15 min nap later
  ]);
  assert.equal(r?.minutes, 7 * 60 + 15);
  assert.equal(mergedMinutes([]), null);
});

test('sleep window covers last night', () => {
  const w = sleepWindow(new Date(2026, 10, 30, 20));
  assert.equal(w.start.getDate(), 29);
  assert.equal(w.start.getHours(), 18);
  assert.equal(w.end.getHours(), 14);
});

test('wellness labels', () => {
  assert.equal(spo2Level(97).tone, 'good');
  assert.equal(spo2Level(92).tone, 'ok');
  assert.equal(spo2Level(85).tone, 'warn');
  assert.equal(restingHrLevel(55).tone, 'good');
  assert.equal(restingHrLevel(110).tone, 'warn');
});
