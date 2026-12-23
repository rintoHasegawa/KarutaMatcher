// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { DAY_DECAY_DAYS } from '@/constants/match';

import { dayDecayWeight } from './decay';

const MS_PER_DAY = 1000 * 60 * 60 * 24;
const today = new Date('2026-04-03T00:00:00Z');
const todayMs = today.getTime();

describe('dayDecayWeight', () => {
  test('当日は最大値 1', () => {
    expect(dayDecayWeight('2026-04-03T00:00:00Z', todayMs)).toBe(1);
  });

  test('日数が経つほど減衰する', () => {
    const oneDayAgo = dayDecayWeight('2026-04-02T00:00:00Z', todayMs);
    const tenDaysAgo = dayDecayWeight('2026-03-24T00:00:00Z', todayMs);
    expect(oneDayAgo).toBeLessThan(1);
    expect(oneDayAgo).toBeGreaterThan(tenDaysAgo);
    expect(tenDaysAgo).toBeGreaterThan(0);
  });

  test('中間（15日前）は約 0.5', () => {
    const halfDecayMs = todayMs - 15 * MS_PER_DAY;
    const halfDecayDate = new Date(halfDecayMs).toISOString();
    expect(dayDecayWeight(halfDecayDate, todayMs)).toBeCloseTo(0.5, 5);
  });

  test('DAY_DECAY_DAYS 経過でちょうど 0', () => {
    const boundaryMs = todayMs - DAY_DECAY_DAYS * MS_PER_DAY;
    const boundaryDate = new Date(boundaryMs).toISOString();
    expect(dayDecayWeight(boundaryDate, todayMs)).toBe(0);
  });

  test('DAY_DECAY_DAYS を超えても 0 にクランプされる', () => {
    const pastMs = todayMs - (DAY_DECAY_DAYS + 10) * MS_PER_DAY;
    const pastDate = new Date(pastMs).toISOString();
    expect(dayDecayWeight(pastDate, todayMs)).toBe(0);
  });

  test('未来日は当日扱い（daysAgo が 0 にクランプ）で 1 を返す', () => {
    expect(dayDecayWeight('2026-04-10T00:00:00Z', todayMs)).toBe(1);
  });
});
