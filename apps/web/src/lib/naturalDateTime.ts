/**
 * Parses typed English run times such as "tmr 3pm", "tomorrow at 19:00", "in 5 days",
 * "in 45 hours", "friday at 11", "dec 20 15:00" and "2026-12-20 15:00" into a local time.
 *
 * Results carry the wall-clock components as a `datetime-local` value so callers can keep their
 * own checks for times that daylight saving skips or repeats.
 */

export type NaturalDateTimeResult =
  | { readonly type: "ok"; readonly date: Date; readonly local: string }
  /** The text named a clock time that daylight saving skips in this time zone. */
  | { readonly type: "nonexistent"; readonly local: string }
  | { readonly type: "empty" }
  | { readonly type: "invalid" };

export interface NaturalDateTimeOptions {
  /** Whether the user reads a 12-hour clock. Bare hours such as "at 3" then lean toward the afternoon. */
  readonly hour12: boolean;
  /** Clock time used when the text names only a day, such as "tomorrow". Defaults to 09:00. */
  readonly defaultTime?: { readonly hour: number; readonly minute: number };
}

const pad = (value: number) => String(value).padStart(2, "0");

export function formatLocalDateTimeValue(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): string {
  return `${String(year).padStart(4, "0")}-${pad(month + 1)}-${pad(day)}T${pad(hour)}:${pad(minute)}`;
}

function localValueOf(date: Date): string {
  return formatLocalDateTimeValue(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
  );
}

/** Editable text for a `datetime-local` value that this parser reads back to the same time. */
export function naturalDateTimeText(local: string, hour12: boolean): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!match) return "";
  const [, year, month, day, hourText, minute] = match;
  const hour = Number(hourText);
  if (!hour12) return `${year}-${month}-${day} ${hourText}:${minute}`;
  const meridiem = hour < 12 ? "am" : "pm";
  return `${year}-${month}-${day} ${hour % 12 === 0 ? 12 : hour % 12}:${minute}${meridiem}`;
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  "forty-five": 45,
  "a couple": 2,
  "a couple of": 2,
  "a few": 3,
  half: 0.5,
  "half a": 0.5,
  "half an": 0.5,
};

type DurationUnit = "minute" | "hour" | "day" | "week" | "month";

const UNIT_PATTERN = "(minutes?|mins?|m|hours?|hrs?|hr|h|days?|d|weeks?|wks?|wk|w|months?|mos?|mo)";
const AMOUNT_PATTERN =
  "(\\d+(?:\\.\\d+)?|a couple(?: of)?|a few|half an?|half|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty-five)";
const DURATION_PART = new RegExp(
  `^${AMOUNT_PATTERN}\\s*${UNIT_PATTERN}(?![a-z])\\s*(?:,|and)?\\s*`,
);

function unitOf(text: string): DurationUnit {
  if (text.startsWith("mo")) return "month";
  if (text.startsWith("m")) return "minute";
  if (text.startsWith("h")) return "hour";
  if (text.startsWith("d")) return "day";
  return "week";
}

const WEEKDAYS: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  weds: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const MONTHS: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const TODAY_WORDS = new Set(["today", "tdy", "tod"]);
const TOMORROW_WORDS = new Set([
  "tomorrow",
  "tmr",
  "tmrw",
  "tmw",
  "tom",
  "tomo",
  "tomorow",
  "tommorow",
  "tommorrow",
  "2moro",
  "2morrow",
]);

/** Times of day named by words. `afternoon` marks bare hours after it as p.m. */
const PART_OF_DAY: Record<string, { hour: number; minute: number; afternoon: boolean }> = {
  morning: { hour: 9, minute: 0, afternoon: false },
  noon: { hour: 12, minute: 0, afternoon: true },
  midday: { hour: 12, minute: 0, afternoon: true },
  afternoon: { hour: 15, minute: 0, afternoon: true },
  evening: { hour: 18, minute: 0, afternoon: true },
  night: { hour: 20, minute: 0, afternoon: true },
  tonight: { hour: 20, minute: 0, afternoon: true },
  midnight: { hour: 0, minute: 0, afternoon: false },
  eod: { hour: 17, minute: 0, afternoon: true },
};

function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Rounds up to a whole minute, since schedules store no seconds. */
function ceilMinute(ms: number): Date {
  return new Date(Math.ceil(ms / 60_000) * 60_000);
}

function normalize(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/a\.m\.?/g, "am")
      .replace(/p\.m\.?/g, "pm")
      .replace(/o'?clock/g, "")
      .replace(/@/g, " at ")
      .replace(/[,;]/g, " ")
      .replace(/\s+/g, " ")
      // "3 pm" and "7:45 am" read as one clock token.
      .replace(/(\d) (am|pm|a|p)(?![a-z])/g, "$1$2")
      .trim()
  );
}

interface ClockTime {
  readonly hour: number;
  readonly minute: number;
  /** No a.m./p.m., no leading zero and no colon form that fixes a 24-hour reading. */
  readonly ambiguous: boolean;
}

function parseClock(token: string, allowBare: boolean): ClockTime | null {
  const meridiem = /^(\d{1,2})(?:[:.](\d{2}))?(am|pm|a|p)$/.exec(token);
  if (meridiem) {
    const hour = Number(meridiem[1]);
    const minute = meridiem[2] ? Number(meridiem[2]) : 0;
    if (hour < 1 || hour > 12 || minute > 59) return null;
    const pm = meridiem[3]!.startsWith("p");
    return { hour: (hour % 12) + (pm ? 12 : 0), minute, ambiguous: false };
  }
  const colon = /^(\d{1,2})[:h](\d{2})$/.exec(token);
  if (colon) {
    const hour = Number(colon[1]);
    const minute = Number(colon[2]);
    if (hour > 23 || minute > 59) return null;
    return { hour, minute, ambiguous: hour >= 1 && hour <= 12 && !colon[1]!.startsWith("0") };
  }
  const military = /^(\d{1,2})h$/.exec(token);
  if (military) {
    const hour = Number(military[1]);
    return hour > 23 ? null : { hour, minute: 0, ambiguous: false };
  }
  if (allowBare) {
    const bare = /^(\d{1,2})$/.exec(token);
    if (bare) {
      const hour = Number(bare[1]);
      if (hour > 23) return null;
      return { hour, minute: 0, ambiguous: hour >= 1 && hour <= 12 && !bare[1]!.startsWith("0") };
    }
  }
  return null;
}

function addCalendarDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function buildLocal(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): NaturalDateTimeResult {
  const local = formatLocalDateTimeValue(year, month, day, hour, minute);
  const date = new Date(year, month, day, hour, minute, 0, 0);
  if (Number.isNaN(date.getTime())) return { type: "invalid" };
  // Rolled-over calendar dates (Feb 30) are typos; a shifted clock time is a daylight saving gap.
  const probe = new Date(year, month, day, 12, 0, 0, 0);
  if (probe.getFullYear() !== year || probe.getMonth() !== month || probe.getDate() !== day) {
    return { type: "invalid" };
  }
  if (date.getHours() !== hour || date.getMinutes() !== minute)
    return { type: "nonexistent", local };
  return { type: "ok", date, local };
}

function parseRelative(text: string, now: Date, options: NaturalDateTimeOptions) {
  let rest = text.replace(/^(?:in|\+)\s*/, "");
  const hadPrefix = rest !== text;
  let calendarDays = 0;
  let calendarMonths = 0;
  let milliseconds = 0;
  let matched = false;
  for (;;) {
    const part = DURATION_PART.exec(rest);
    if (!part) break;
    // "a" and "an" only stand for one before a unit word, never a bare letter like "a m".
    const amount = own(NUMBER_WORDS, part[1]!) ?? Number(part[1]);
    if (!Number.isFinite(amount)) return null;
    matched = true;
    const unit = unitOf(part[2]!);
    if (unit === "minute") milliseconds += amount * 60_000;
    else if (unit === "hour") milliseconds += amount * 3_600_000;
    else if (unit === "day" && Number.isInteger(amount)) calendarDays += amount;
    else if (unit === "day") milliseconds += amount * 86_400_000;
    else if (unit === "week" && Number.isInteger(amount)) calendarDays += amount * 7;
    else if (unit === "week") milliseconds += amount * 7 * 86_400_000;
    else if (Number.isInteger(amount)) calendarMonths += amount;
    else return { type: "invalid" } as const;
    rest = rest.slice(part[0].length);
    // "an hour and a half"
    const half = /^(?:and )?a half\s*/.exec(rest);
    if (half && unit === "hour") {
      milliseconds += 1_800_000;
      rest = rest.slice(half[0].length);
    }
  }
  if (!matched) return null;
  rest = rest.replace(/^(?:from now|later|from today)\s*/, "").trim();
  if (rest === "") {
    const base = new Date(now);
    base.setMonth(base.getMonth() + calendarMonths, base.getDate() + calendarDays);
    // Whole days keep the current minute; hours and minutes round up so the wait is never short.
    const date =
      milliseconds === 0
        ? new Date(Math.floor(base.getTime() / 60_000) * 60_000)
        : ceilMinute(base.getTime() + milliseconds);
    return { type: "ok", date, local: localValueOf(date) } as const;
  }
  // "in 5 days at 3pm" keeps the day and takes the named time; hours and minutes can't take one.
  if (milliseconds !== 0) return { type: "invalid" } as const;
  const time = parseTimeWords(rest.replace(/^at\s+/, "").split(" "));
  if (!time) return hadPrefix ? ({ type: "invalid" } as const) : null;
  const day = new Date(
    now.getFullYear(),
    now.getMonth() + calendarMonths,
    now.getDate() + calendarDays,
  );
  const hour = resolveAmbiguousHour(time, true, options);
  return buildLocal(day.getFullYear(), day.getMonth(), day.getDate(), hour, time.clock.minute);
}

interface ParsedTime {
  readonly clock: ClockTime;
  readonly afternoon: boolean;
}

/** Reads time-only words, such as `3pm`, `19:00`, `11`, `noon` or `11 in the morning`. */
function parseTimeWords(words: readonly string[]): ParsedTime | null {
  let clock: ClockTime | null = null;
  let afternoon = false;
  let part: (typeof PART_OF_DAY)[string] | null = null;
  for (const word of words) {
    if (word === "" || word === "at" || word === "in" || word === "the" || word === "this")
      continue;
    const named = own(PART_OF_DAY, word);
    if (named) {
      if (part) return null;
      part = named;
      afternoon = named.afternoon;
      continue;
    }
    const parsed = parseClock(word, true);
    if (!parsed || clock) return null;
    clock = parsed;
  }
  if (clock) return { clock, afternoon };
  if (part) return { clock: { hour: part.hour, minute: part.minute, ambiguous: false }, afternoon };
  return null;
}

function resolveAmbiguousHour(
  time: ParsedTime,
  dayNamed: boolean,
  options: NaturalDateTimeOptions,
) {
  const { hour, ambiguous } = time.clock;
  if (!ambiguous) return hour;
  if (time.afternoon) return hour === 12 ? 12 : hour + 12;
  if (!options.hour12) return hour;
  // A 12-hour reader saying "friday at 3" means mid-afternoon, not 3 a.m.
  if (dayNamed) return hour === 12 || hour <= 7 ? (hour % 12) + 12 : hour;
  return hour;
}

export function parseNaturalDateTime(
  input: string,
  now: Date,
  options: NaturalDateTimeOptions,
): NaturalDateTimeResult {
  const text = normalize(input);
  if (text === "") return { type: "empty" };
  if (text === "now") {
    const date = ceilMinute(now.getTime() + 60_000);
    return { type: "ok", date, local: localValueOf(date) };
  }

  const relative = parseRelative(text, now, options);
  if (relative) return relative;

  // ISO dates, with an optional time: 2026-12-20, 2026-12-20T15:00, 2026-12-20 3pm.
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:t| |$)/.exec(text);
  let words: string[];
  let year: number | null = null;
  let month: number | null = null;
  let dayOfMonth: number | null = null;
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]) - 1;
    dayOfMonth = Number(isoMatch[3]);
    words = text.slice(isoMatch[0].length).split(" ");
  } else {
    words = text.split(" ");
  }

  let dayOffset: number | null = null;
  let weekday: number | null = null;
  let next = false;
  let partOfDay: (typeof PART_OF_DAY)[string] | null = null;
  let clock: ClockTime | null = null;
  let afterAt = false;

  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]!;
    if (word === "") continue;
    if (word === "at" || word === "@") {
      afterAt = true;
      continue;
    }
    if (word === "on" || word === "the" || word === "of" || word === "this") continue;
    // Only "in the morning" and the like; "in 2" names no time.
    if (word === "in" && words[index + 1] === "the") continue;
    if (word === "next") {
      next = true;
      continue;
    }
    if (TODAY_WORDS.has(word)) {
      if (dayOffset !== null) return { type: "invalid" };
      dayOffset = 0;
      continue;
    }
    if (TOMORROW_WORDS.has(word)) {
      if (dayOffset !== null) return { type: "invalid" };
      dayOffset = 1;
      continue;
    }
    if (
      word === "day" &&
      words[index + 1] === "after" &&
      TOMORROW_WORDS.has(words[index + 2] ?? "")
    ) {
      if (dayOffset !== null) return { type: "invalid" };
      dayOffset = 2;
      index += 2;
      continue;
    }
    if (word === "week" && next) {
      if (dayOffset !== null) return { type: "invalid" };
      dayOffset = 7;
      continue;
    }
    const weekdayIndex = own(WEEKDAYS, word);
    if (weekdayIndex !== undefined) {
      if (weekday !== null) return { type: "invalid" };
      weekday = weekdayIndex;
      continue;
    }
    const monthIndex = own(MONTHS, word);
    if (monthIndex !== undefined) {
      if (month !== null) return { type: "invalid" };
      month = monthIndex;
      continue;
    }
    const named = own(PART_OF_DAY, word);
    if (named) {
      if (partOfDay) return { type: "invalid" };
      partOfDay = named;
      if (word === "tonight") {
        if (dayOffset !== null && dayOffset !== 0) return { type: "invalid" };
        dayOffset = 0;
      }
      continue;
    }
    const ordinal = /^(\d{1,2})(st|nd|rd|th)$/.exec(word);
    if (ordinal) {
      if (dayOfMonth !== null) return { type: "invalid" };
      dayOfMonth = Number(ordinal[1]);
      continue;
    }
    // A plain number beside a month name is its day or year, unless "at" introduced it.
    const plain = /^\d+$/.test(word) ? Number(word) : null;
    if (plain !== null && !afterAt) {
      if (word.length === 4 && plain >= 1970 && month !== null && year === null) {
        year = plain;
        continue;
      }
      const besideMonth = month !== null || own(MONTHS, words[index + 1] ?? "") !== undefined;
      if (besideMonth && dayOfMonth === null && plain >= 1 && plain <= 31) {
        dayOfMonth = plain;
        continue;
      }
    }
    const parsed = parseClock(word, true);
    if (parsed && !clock) {
      clock = parsed;
      afterAt = false;
      continue;
    }
    return { type: "invalid" };
  }

  const dateNamed = month !== null || dayOfMonth !== null;
  if (dateNamed && (month === null || dayOfMonth === null)) return { type: "invalid" };
  if (dateNamed && dayOffset !== null) return { type: "invalid" };
  if (dayOffset !== null && weekday !== null) return { type: "invalid" };
  if (next && weekday === null && dayOffset !== 7) return { type: "invalid" };
  if (
    clock === null &&
    partOfDay === null &&
    dayOffset === null &&
    weekday === null &&
    !dateNamed
  ) {
    return { type: "invalid" };
  }

  const time: ParsedTime = clock
    ? { clock, afternoon: partOfDay?.afternoon ?? false }
    : partOfDay
      ? {
          clock: { hour: partOfDay.hour, minute: partOfDay.minute, ambiguous: false },
          afternoon: partOfDay.afternoon,
        }
      : {
          clock: {
            hour: options.defaultTime?.hour ?? 9,
            minute: options.defaultTime?.minute ?? 0,
            ambiguous: false,
          },
          afternoon: false,
        };
  const minute = time.clock.minute;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const at = (day: Date, hour: number) =>
    buildLocal(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute);
  const isFuture = (result: NaturalDateTimeResult) =>
    result.type !== "ok" || result.date.getTime() > now.getTime();

  if (dateNamed) {
    const hour = resolveAmbiguousHour(time, true, options);
    const first = buildLocal(year ?? now.getFullYear(), month!, dayOfMonth!, hour, minute);
    if (year !== null || isFuture(first)) return first;
    return buildLocal(now.getFullYear() + 1, month!, dayOfMonth!, hour, minute);
  }

  if (weekday !== null) {
    const hour = resolveAmbiguousHour(time, true, options);
    let diff = (weekday - today.getDay() + 7) % 7;
    // "next friday" is the Friday of next week, which starts on Monday.
    if (next) diff = ((8 - today.getDay()) % 7 || 7) + ((weekday + 6) % 7);
    const first = at(addCalendarDays(today, diff), hour);
    if (diff !== 0 || isFuture(first)) return first;
    return at(addCalendarDays(today, 7), hour);
  }

  if (dayOffset !== null) {
    // "tomorrow midnight" is the midnight that ends tomorrow, so it falls on the following date.
    const offset = clock === null && partOfDay?.hour === 0 ? dayOffset + 1 : dayOffset;
    return at(addCalendarDays(today, offset), resolveAmbiguousHour(time, true, options));
  }

  // A bare time means its next occurrence. For a 12-hour reader "at 5" is the sooner of 5:00 and 17:00.
  const candidates =
    time.clock.ambiguous && !time.afternoon && options.hour12
      ? [time.clock.hour % 12, (time.clock.hour % 12) + 12]
      : [resolveAmbiguousHour(time, false, options)];
  for (const dayShift of [0, 1]) {
    for (const hour of candidates) {
      const result = at(addCalendarDays(today, dayShift), hour);
      if (isFuture(result)) return result;
    }
  }
  return { type: "invalid" };
}
