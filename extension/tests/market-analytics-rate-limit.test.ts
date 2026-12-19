import { describe, expect, it } from 'vitest';
import {
  AUTO_SYNC_BUDGET,
  MANUAL_SYNC_BUDGET,
  decideRateLimit,
  readAccountRateLimit,
} from '@/utils/market-analytics/rate-limit';

const NOW = Date.parse('2026-12-11T12:00:00Z');
const ACCOUNT = '5:60:60,10:600:120,15:10800:3600';

describe('readAccountRateLimit', () => {
  it('keeps each shorter rule with its used count, and the 3-hour remaining for display', () => {
    expect(
      readAccountRateLimit(
        { account: ACCOUNT, accountState: '2:60:0,4:600:0,7:10800:0' },
        200,
        NOW,
      ),
    ).toEqual({
      remaining: 8,
      limit: 15,
      resetAt: NOW + 10800 * 1000,
      rules: [
        { limit: 5, period: 60, used: 2 },
        { limit: 10, period: 600, used: 4 },
      ],
      observedAt: NOW,
    });
  });

  it('keeps the 3-hour quota after a 429 for a short limit', () => {
    const state = readAccountRateLimit(
      { account: ACCOUNT, accountState: '6:60:60,6:600:0,6:10800:0' },
      429,
      NOW,
    )!;
    expect(state).toMatchObject({ remaining: 9, blockedUntil: NOW + 60_000 });
    expect(decideRateLimit(state, NOW + 30_000, MANUAL_SYNC_BUDGET)).toMatchObject({
      reason: 'locked',
    });
    expect(decideRateLimit(state, NOW + 60_000, MANUAL_SYNC_BUDGET)).toEqual({ allowed: true });
  });

  it('ends a 429 without headers once its cooldown passes', () => {
    const state = readAccountRateLimit({ retryAfter: '120' }, 429, NOW)!;
    expect(state).toEqual({ blockedUntil: NOW + 120_000, observedAt: NOW });
    expect(decideRateLimit(state, NOW + 120_000, MANUAL_SYNC_BUDGET)).toEqual({ allowed: true });
  });

  it('still checks the 10-minute rule when the 3-hour state is missing', () => {
    const state = readAccountRateLimit(
      { account: ACCOUNT, accountState: '2:60:0,10:600:0' },
      200,
      NOW,
    )!;
    expect(decideRateLimit(state, NOW, MANUAL_SYNC_BUDGET)).toMatchObject({
      allowed: false,
      reason: 'throttled',
      retryAt: NOW + 600_000,
    });
  });
});

describe('decideRateLimit', () => {
  const observe = (state: string) =>
    readAccountRateLimit({ account: ACCOUNT, accountState: state }, 200, NOW)!;

  it('allows a manual sync while every rule has a request left', () => {
    expect(decideRateLimit(observe('4:60:0,9:600:0,14:10800:0'), NOW, MANUAL_SYNC_BUDGET)).toEqual({
      allowed: true,
    });
  });

  it('stops at the per-minute limit until a full minute after the observation', () => {
    const state = observe('5:60:0,5:600:0,5:10800:0');
    expect(decideRateLimit(state, NOW + 30_000, MANUAL_SYNC_BUDGET)).toEqual({
      allowed: false,
      reason: 'throttled',
      retryAt: NOW + 60_000,
      remaining: 10,
    });
    expect(decideRateLimit(state, NOW + 60_000, MANUAL_SYNC_BUDGET)).toEqual({ allowed: true });
  });

  it('reports the latest release time when both short limits are full', () => {
    expect(
      decideRateLimit(observe('5:60:0,10:600:0,10:10800:0'), NOW, MANUAL_SYNC_BUDGET),
    ).toMatchObject({ reason: 'throttled', retryAt: NOW + 600_000 });
  });

  it('reports the 3-hour quota first when it is used up', () => {
    expect(decideRateLimit(observe('5:60:0,10:600:0,15:10800:0'), NOW, MANUAL_SYNC_BUDGET)).toEqual(
      { allowed: false, reason: 'quota', remaining: 0, retryAt: NOW + 10800 * 1000 },
    );
  });

  it('keeps headroom for the user in automatic polling', () => {
    expect(
      decideRateLimit(observe('4:60:0,1:600:0,1:10800:0'), NOW, AUTO_SYNC_BUDGET),
    ).toMatchObject({ allowed: false, reason: 'throttled' });
    expect(
      decideRateLimit(observe('1:60:0,1:600:0,10:10800:0'), NOW, AUTO_SYNC_BUDGET),
    ).toMatchObject({ allowed: false, reason: 'quota', remaining: 5 });
    expect(decideRateLimit(observe('3:60:0,8:600:0,9:10800:0'), NOW, AUTO_SYNC_BUDGET)).toEqual({
      allowed: true,
    });
  });

  it('still reads a state saved before short rules were recorded', () => {
    const legacy = { remaining: 3, limit: 15, resetAt: NOW + 3_600_000, observedAt: NOW };
    expect(decideRateLimit(legacy, NOW, MANUAL_SYNC_BUDGET)).toEqual({ allowed: true });
    expect(decideRateLimit(legacy, NOW, AUTO_SYNC_BUDGET)).toMatchObject({ reason: 'quota' });
  });
});
