// What a reward-share declaration means in words, and when it takes effect. The terms are stored by the network and
// pay nothing; they take effect from the first interval start of their own grid (multiples of the interval length from
// the network epoch) that is at least 24 hours after the block that holds the declaration (indexer.md 6.1).

import { formatCalendarTime } from "./calendar";

const DAY_SECONDS = 86_400;

/** About when a declaration made at `nowMs` takes effect, in milliseconds, or null when the epoch is not known. The block that holds it comes a little after `nowMs`. */
export function estimatedActivationMs(nowMs: number, intervalDays: number, epochUnix: number | null): number | null {
  if (epochUnix === null || !Number.isSafeInteger(epochUnix) || (intervalDays !== 1 && intervalDays !== 7)) return null;
  const since = Math.max(0, Math.floor(nowMs / 1000) - epochUnix);
  const length = intervalDays * DAY_SECONDS;
  return (epochUnix + Math.ceil((since + DAY_SECONDS) / length) * length) * 1000;
}

/** The review's explanation of a declaration: when it takes effect and who pays the voters. */
export function shareDeclareMeaning(intervalDays: number, estimateMs: number | null): string {
  const schedule = intervalDays === 1 ? "daily" : `${intervalDays}-day`;
  const when = estimateMs === null ? "" : ` (estimated: ${formatCalendarTime(estimateMs)})`;
  return `This transaction only records your reward-sharing terms. They take effect at the first start of an interval on the network's ${schedule} schedule that is at least 24 hours after the block that holds this transaction${when}; until then the terms already in force apply. `
    + "The network does not pay the voters: you must send their payments yourself, from the address above, which must hold the funds when a payment is due. Only payments from that address count toward the share you declare.";
}
