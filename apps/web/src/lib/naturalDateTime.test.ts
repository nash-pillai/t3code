import { afterEach, describe, expect, it } from "vite-plus/test";
import { naturalDateTimeText, parseNaturalDateTime } from "./naturalDateTime";

// Wednesday, December 16, 2026, 14:30:20 local time.
const NOW = new Date(2026, 11, 16, 14, 30, 20);

function local(text: string, hour12 = false, now = NOW): string | null {
  const result = parseNaturalDateTime(text, now, { hour12 });
  return result.type === "ok" ? result.local : null;
}

describe("parseNaturalDateTime", () => {
  it.each([
    ["tmr 3pm", "2026-12-17T15:00"],
    ["tmrw 3 pm", "2026-12-17T15:00"],
    ["tomorrow at 19:00", "2026-12-17T19:00"],
    ["tomorrow @ 7:45 p.m.", "2026-12-17T19:45"],
    ["in 5 days", "2026-12-21T14:30"],
    ["in 45 hours", "2026-12-18T11:31"],
    ["45h", "2026-12-18T11:31"],
    ["in 10 minutes", "2026-12-16T14:41"],
    ["in 1h 30m", "2026-12-16T16:01"],
    ["in 2 hours and 15 minutes", "2026-12-16T16:46"],
    ["in an hour and a half", "2026-12-16T16:01"],
    ["in half an hour", "2026-12-16T15:01"],
    ["in a week", "2026-12-23T14:30"],
    ["in 2 weeks", "2026-12-30T14:30"],
    ["in a month", "2027-01-16T14:30"],
    ["in 5 days at 3pm", "2026-12-21T15:00"],
    ["in 3 days at 08:15", "2026-12-19T08:15"],
    ["friday at 11", "2026-12-18T11:00"],
    ["fri 11am", "2026-12-18T11:00"],
    ["next friday 9:30", "2026-12-25T09:30"],
    ["next mon", "2026-12-21T09:00"],
    ["this friday at 5 pm", "2026-12-18T17:00"],
    ["friday", "2026-12-18T09:00"],
    ["wednesday 6pm", "2026-12-16T18:00"],
    ["wed", "2026-12-23T09:00"],
    ["next wed", "2026-12-23T09:00"],
    ["19:00", "2026-12-16T19:00"],
    ["at 15", "2026-12-16T15:00"],
    ["9:00", "2026-12-17T09:00"],
    ["noon", "2026-12-17T12:00"],
    ["midnight", "2026-12-17T00:00"],
    ["tomorrow midnight", "2026-12-18T00:00"],
    ["tonight", "2026-12-16T20:00"],
    ["tonight at 9", "2026-12-16T21:00"],
    ["tomorrow morning", "2026-12-17T09:00"],
    ["tomorrow afternoon", "2026-12-17T15:00"],
    ["tomorrow at 7 in the evening", "2026-12-17T19:00"],
    ["day after tomorrow", "2026-12-18T09:00"],
    ["next week", "2026-12-23T09:00"],
    ["dec 20 15:00", "2026-12-20T15:00"],
    ["20 dec at 3pm", "2026-12-20T15:00"],
    ["December 20th, 2027 at 8am", "2027-12-20T08:00"],
    ["thu, dec 31 23:59", "2026-12-31T23:59"],
    ["jan 5", "2027-01-05T09:00"],
    ["dec 1", "2027-12-01T09:00"],
    ["2026-12-20 15:00", "2026-12-20T15:00"],
    ["2026-12-20T15:00", "2026-12-20T15:00"],
    ["2026-12-20 3:00pm", "2026-12-20T15:00"],
    ["  Tomorrow   AT 3PM ", "2026-12-17T15:00"],
  ])("reads %j", (text, expected) => {
    expect(local(text)).toBe(expected);
  });

  it("reads bare hours on the user's clock", () => {
    // A 24-hour reader means the hour they typed.
    expect(local("fri at 3")).toBe("2026-12-18T03:00");
    expect(local("at 5")).toBe("2026-12-17T05:00");
    // A 12-hour reader means the afternoon for small hours, and the next 5 o'clock today.
    expect(local("fri at 3", true)).toBe("2026-12-18T15:00");
    expect(local("friday at 11", true)).toBe("2026-12-18T11:00");
    expect(local("at 5", true)).toBe("2026-12-16T17:00");
    expect(local("at 2", true)).toBe("2026-12-17T02:00");
    // A leading zero or minutes past 12 fix the reading for everyone.
    expect(local("fri at 03:00", true)).toBe("2026-12-18T03:00");
    expect(local("fri 15:00", true)).toBe("2026-12-18T15:00");
  });

  it("rounds relative times up to the next whole minute", () => {
    const onTheMinute = new Date(2026, 11, 16, 14, 30, 0);
    expect(local("in 10 minutes", false, onTheMinute)).toBe("2026-12-16T14:40");
    expect(local("now", false, onTheMinute)).toBe("2026-12-16T14:31");
  });

  it.each([
    "banana",
    "in 2",
    "feb 30",
    "25:00",
    "13pm",
    "constructor",
    "tomorrow friday",
    "today tomorrow",
    "dec",
    "next",
    "in 2 hours at 3pm",
    "in 1.5 months",
  ])("rejects %j", (text) => {
    expect(parseNaturalDateTime(text, NOW, { hour12: false }).type).toBe("invalid");
  });

  it("reports empty text separately", () => {
    expect(parseNaturalDateTime("   ", NOW, { hour12: false })).toEqual({ type: "empty" });
  });

  it("returns times that already passed so callers can say so", () => {
    expect(local("today 9am")).toBe("2026-12-16T09:00");
    expect(local("2026-01-01 10:00")).toBe("2026-01-01T10:00");
  });

  it.each([false, true])("reads back its own editable text (hour12: %s)", (hour12) => {
    for (const value of [
      "2026-12-20T15:00",
      "2027-01-05T00:00",
      "2026-12-17T12:30",
      "2026-12-17T09:05",
    ]) {
      expect(local(naturalDateTimeText(value, hour12), hour12)).toBe(value);
    }
    expect(naturalDateTimeText("2026-12-20T15:00", false)).toBe("2026-12-20 15:00");
    expect(naturalDateTimeText("2026-12-20T15:00", true)).toBe("2026-12-20 3:00pm");
    expect(naturalDateTimeText("", true)).toBe("");
  });

  describe("across daylight saving", () => {
    const zone = process.env.TZ;
    afterEach(() => {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    });

    it("flags a skipped clock time and keeps a calendar day's wall time", () => {
      process.env.TZ = "America/New_York";
      const now = new Date(2027, 2, 12, 10, 0);
      expect(parseNaturalDateTime("2027-03-14 2:30am", now, { hour12: true })).toEqual({
        type: "nonexistent",
        local: "2027-03-14T02:30",
      });
      // Clocks spring forward on March 14, but "in 3 days" keeps 10:00.
      expect(local("in 3 days", false, now)).toBe("2027-03-15T10:00");
      expect(local("in 72 hours", false, now)).toBe("2027-03-15T11:00");
    });
  });
});
