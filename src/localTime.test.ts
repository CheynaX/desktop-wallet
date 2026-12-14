import { afterAll, beforeEach, expect, test } from "vitest";
import { localTimeMs, resolveLocalTime, scheduleTimeMs, toLocalInput, toUtcInput, utcTimeMs } from "./localTime";

// The device's time zone is what the field means, so each fixture sets TZ explicitly.
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const was = env["TZ"];
beforeEach(() => { env["TZ"] = "America/New_York"; });
afterAll(() => { if (was === undefined) delete env["TZ"]; else env["TZ"] = was; });

test("an ordinary local time is the instant it names, and reads back as itself", () => {
  const ms = localTimeMs("2026-06-01T12:00");
  expect(new Date(ms).toISOString()).toBe("2026-06-01T16:00:00.000Z");
  expect(toLocalInput(ms)).toBe("2026-06-01T12:00");
  expect(new Date(localTimeMs("2026-12-11T09:30")).toISOString()).toBe("2026-12-11T14:30:00.000Z");
});

test("a local time the clocks skip is refused, not moved to another", () => {
  // 2026-03-08, 02:00 to 03:00 does not exist in New York.
  expect(() => localTimeMs("2026-03-08T02:30")).toThrow(/does not exist/);
  expect(resolveLocalTime("2026-03-08T02:30").kind).toBe("skipped");
  expect(() => localTimeMs("2026-03-08T01:59")).not.toThrow();
  expect(() => localTimeMs("2026-03-08T03:00")).not.toThrow();
});

test("a repeated local time is refused without an offset, and resolves both valid instants when an offset is chosen", () => {
  // 2026-11-01, 01:00 to 02:00 happens twice in New York (EDT UTC-04:00, then EST UTC-05:00).
  expect(() => localTimeMs("2026-11-01T01:30")).toThrow(/happens twice/);
  const resolved = resolveLocalTime("2026-11-01T01:30");
  expect(resolved.kind).toBe("repeated");
  if (resolved.kind === "repeated") {
    expect(resolved.options.map(option => option.offsetLabel)).toEqual(["UTC-04:00", "UTC-05:00"]);
    expect(resolved.options.map(option => new Date(option.ms).toISOString())).toEqual([
      "2026-11-01T05:30:00.000Z",
      "2026-11-01T06:30:00.000Z",
    ]);
    expect(new Date(localTimeMs("2026-11-01T01:30", resolved.options[0]!.offsetMinutes)).toISOString()).toBe("2026-11-01T05:30:00.000Z");
    expect(new Date(localTimeMs("2026-11-01T01:30", resolved.options[1]!.offsetMinutes)).toISOString()).toBe("2026-11-01T06:30:00.000Z");
  }
  expect(() => localTimeMs("2026-11-01T01:30", 0)).toThrow(/happens twice/);
  expect(() => localTimeMs("2026-11-01T00:59")).not.toThrow();
  expect(() => localTimeMs("2026-11-01T02:00")).not.toThrow();
});

test("explicit UTC input resolves unambiguously across all daylight-saving transitions", () => {
  const first = scheduleTimeMs("2026-11-01T05:30", "utc");
  const second = scheduleTimeMs("2026-11-01T06:30", "utc");
  expect(new Date(first).toISOString()).toBe("2026-11-01T05:30:00.000Z");
  expect(new Date(second).toISOString()).toBe("2026-11-01T06:30:00.000Z");
  expect(toUtcInput(first)).toBe("2026-11-01T05:30");
  expect(() => utcTimeMs("2026-02-30T12:00")).toThrow(/Choose a date and time/);
});

test.each([
  {
    tz: "America/New_York",
    ordinary: "2027-06-15T10:00",
    ordinaryUtc: "2027-06-15T14:00:00.000Z",
    skipped: "2027-03-14T02:30",
    repeated: "2027-11-07T01:30",
    firstOffset: -240,
    firstUtc: "2027-11-07T05:30:00.000Z",
    secondOffset: -300,
    secondUtc: "2027-11-07T06:30:00.000Z",
  },
  {
    tz: "Europe/Berlin",
    ordinary: "2027-06-15T10:00",
    ordinaryUtc: "2027-06-15T08:00:00.000Z",
    skipped: "2027-03-28T02:30",
    repeated: "2027-10-31T02:30",
    firstOffset: 120,
    firstUtc: "2027-10-31T00:30:00.000Z",
    secondOffset: 60,
    secondUtc: "2027-10-31T01:30:00.000Z",
  },
  {
    tz: "Australia/Lord_Howe",
    ordinary: "2027-06-15T10:00",
    ordinaryUtc: "2027-06-14T23:30:00.000Z",
    skipped: "2027-10-03T02:15",
    repeated: "2027-04-04T01:45",
    firstOffset: 660,
    firstUtc: "2027-04-03T14:45:00.000Z",
    secondOffset: 630,
    secondUtc: "2027-04-03T15:15:00.000Z",
  },
])("timezone scheduling fixture $tz handles ordinary, skipped, and both repeated-hour instants", fixture => {
  env["TZ"] = fixture.tz;
  expect(new Date(scheduleTimeMs(fixture.ordinary, "local")).toISOString()).toBe(fixture.ordinaryUtc);
  expect(resolveLocalTime(fixture.skipped).kind).toBe("skipped");
  expect(() => scheduleTimeMs(fixture.skipped, "local")).toThrow(/does not exist/);
  expect(() => scheduleTimeMs(fixture.repeated, "local")).toThrow(/happens twice/);
  const repeated = resolveLocalTime(fixture.repeated);
  expect(repeated.kind).toBe("repeated");
  if (repeated.kind === "repeated") {
    expect(repeated.options.map(option => option.offsetMinutes)).toEqual([fixture.firstOffset, fixture.secondOffset]);
  }
  expect(new Date(scheduleTimeMs(fixture.repeated, "local", fixture.firstOffset)).toISOString()).toBe(fixture.firstUtc);
  expect(new Date(scheduleTimeMs(fixture.repeated, "local", fixture.secondOffset)).toISOString()).toBe(fixture.secondUtc);
});

test("an empty or malformed field is not a time", () => {
  for (const text of ["", "tomorrow", "2026-13-40T99:99", "2026-02-30T12:00"]) {
    expect(() => localTimeMs(text), text).toThrow(/Choose a date and time/);
    expect(() => utcTimeMs(text), text).toThrow(/Choose a date and time/);
  }
});
