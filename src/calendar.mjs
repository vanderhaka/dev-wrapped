export const DAY_MS = 86_400_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export const dayMs = (day) => Date.parse(`${day}T00:00:00Z`);
export const dayFromMs = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (day, count) => dayFromMs(dayMs(day) + count * DAY_MS);
export const isDay = (day) => typeof day === "string" && DAY.test(day) && Number.isFinite(dayMs(day)) && dayFromMs(dayMs(day)) === day;
export const inWindow = (window, day) => day !== null && day >= window.from && day <= window.to;

export function timestamp(value) {
  if (value instanceof Date || typeof value === "number") return new Date(value).getTime();
  return typeof value === "string" && INSTANT.test(value) && isDay(value.slice(0, 10)) ? Date.parse(value) : NaN;
}

export function calendarFor(zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (typeof zone !== "string" || !/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/.test(zone)) {
    throw new RangeError("Invalid IANA time zone.");
  }
  let format;
  try {
    format = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone, calendar: "iso8601", numberingSystem: "latn",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short",
    });
  } catch {
    throw new RangeError("Invalid IANA time zone.");
  }
  const timeZone = format.resolvedOptions().timeZone;
  const dayFormat = new Intl.DateTimeFormat("en-CA", {
    timeZone, calendar: "iso8601", numberingSystem: "latn", year: "numeric", month: "2-digit", day: "2-digit",
  });
  const day = (when) => {
    const instant = timestamp(when);
    if (!Number.isFinite(instant)) return null;
    const result = dayFormat.format(instant);
    return DAY.test(result) ? result : null;
  };

  return {
    timeZone,
    day,
    clock(when) {
      const fields = Object.fromEntries(format.formatToParts(timestamp(when)).map(({ type, value }) => [type, value]));
      return { hour: Number(fields.hour), weekday: WEEKDAYS.indexOf(fields.weekday) };
    },
    start(date) {
      const utc = dayMs(date);
      let low = utc - 2 * DAY_MS;
      let high = utc + 2 * DAY_MS;
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2);
        if (day(middle) < date) low = middle;
        else high = middle;
      }
      return high;
    },
    window(now = new Date()) {
      const to = day(now);
      const [year, month, date] = to.split("-").map(Number);
      const priorMonthEnd = new Date(Date.UTC(year - 1, month, 0)).getUTCDate();
      const anniversary = dayFromMs(Date.UTC(year - 1, month - 1, Math.min(date, priorMonthEnd)));
      return { from: addDays(anniversary, 1), to, timeZone };
    },
  };
}

export function createActivity(window, calendar) {
  const daily = {};
  const hours = Array(24).fill(0);
  const weekdays = Array(7).fill(0);
  const addClock = (when, count) => {
    const { hour, weekday } = calendar.clock(when);
    hours[hour] += count;
    weekdays[weekday] += count;
  };
  const addDay = (day, count = 1) => {
    if (!inWindow(window, day) || count <= 0) return;
    daily[day] = (daily[day] ?? 0) + count;
  };

  return {
    addDay,
    add(when, count = 1) {
      const day = calendar.day(when);
      if (!inWindow(window, day) || count <= 0) return;
      addDay(day, count);
      addClock(when, count);
    },
    addClock(when, count = 1) {
      if (inWindow(window, calendar.day(when)) && count > 0) addClock(when, count);
    },
    data() {
      return { daily, hours, weekdays };
    },
  };
}

export function coverageFor(window, { from, to } = {}, incomplete = false) {
  const first = from && (from < window.from ? window.from : from);
  const last = to && (to > window.to ? window.to : to);
  const coverage = first && last && first <= last ? { from: first, to: last } : null;
  return { coverage, partial: Boolean(incomplete || !coverage || first > window.from || last < window.to) };
}

export function observedRange(calendar, first, last) {
  return { from: calendar.day(first), to: calendar.day(last) };
}
