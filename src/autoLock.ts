// One device preference covers every profile. Only these choices are stored.
// "session" removes the inactivity timer, never the manual or session-end lock.
import { readSetting, writeSetting } from "./deviceSettings";

export const LOCK_MINUTES = [1, 5, 15, 30, 60, 240, 480] as const;
export type LockMinutes = (typeof LOCK_MINUTES)[number];
export const LOCK_PERIODS = [...LOCK_MINUTES, "session"] as const;
export type LockPeriod = (typeof LOCK_PERIODS)[number];
export const DEFAULT_LOCK_MINUTES: LockMinutes = 5;

export const LOCK_CHOICES: Readonly<Record<LockPeriod, string>> = {
  1: "1 minute", 5: "5 minutes", 15: "15 minutes", 30: "30 minutes",
  60: "1 hour", 240: "4 hours", 480: "8 hours", session: "Do not lock automatically",
};

export const LOCK_PERIOD_WORDS: Readonly<Record<LockMinutes, string>> = {
  1: "one minute", 5: "five minutes", 15: "fifteen minutes", 30: "thirty minutes",
  60: "one hour", 240: "four hours", 480: "eight hours",
};

/** Reject near misses and corrupted data rather than silently extending a session. */
export function parseLockMinutes(text: string | null): LockPeriod | null {
  return LOCK_PERIODS.find(period => String(period) === text) ?? null;
}

export function readLockMinutes(): LockPeriod {
  try { return parseLockMinutes(readSetting("lockMinutes")) ?? DEFAULT_LOCK_MINUTES; }
  catch { return DEFAULT_LOCK_MINUTES; }
}

export function writeLockMinutes(period: LockPeriod): boolean {
  try { writeSetting("lockMinutes", String(period)); return true; }
  catch { return false; }
}

export function readSystemLock(): boolean {
  try { return readSetting("lockOnSleep") !== "0"; }
  catch { return true; }
}

export function writeSystemLock(enabled: boolean): boolean {
  try { writeSetting("lockOnSleep", enabled ? "1" : "0"); return true; }
  catch { return false; }
}

export function lockMs(minutes: LockMinutes): number;
export function lockMs(minutes: LockPeriod): number | null;
export function lockMs(minutes: LockPeriod): number | null {
  return minutes === "session" ? null : minutes * 60_000;
}
