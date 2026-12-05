import { addDays, dayFromMs, dayMs, DAY_MS } from "../calendar.mjs";
import { sum } from "../metrics.mjs";
import { SOURCES } from "../publication.mjs";

export function peak(values) {
  return values.reduce((at, value, index) => value > (values[at] ?? 0) ? index : at, -1);
}

export function monthsFor(window) {
  const months = [];
  for (let key = window.from.slice(0, 7); key <= window.to.slice(0, 7);) {
    const [year, month] = key.split("-").map(Number);
    const next = dayFromMs(Date.UTC(year, month, 1));
    const start = `${key}-01`;
    const end = addDays(next, -1);
    const from = start < window.from ? window.from : start;
    const to = end > window.to ? window.to : end;
    months.push({ key, from, to, full: start === from && end === to });
    key = next.slice(0, 7);
  }
  return months;
}

function monthCoverage(coverage, partial, window, month) {
  if (!coverage || month.to < coverage.from || month.from > coverage.to) return "missing";
  if (month.from < coverage.from || month.to > coverage.to) return "partial";
  if (partial && coverage.from === window.from && coverage.to === window.to) return "partial";
  return "covered";
}

function monthly(source, window, months) {
  const counts = new Map();
  for (const [day, value] of Object.entries(source.daily)) {
    const month = day.slice(0, 7);
    counts.set(month, (counts.get(month) ?? 0) + value);
  }
  return months.map((month) => ({
    count: counts.get(month.key) ?? 0,
    coverage: monthCoverage(source.coverage, source.partial, window, month),
  }));
}

export function derive({ window, sources }) {
  const available = Object.entries(sources).filter(([, source]) => source.status === "available");
  const github = sources.github.status === "available" ? sources.github : null;
  const ai = available.filter(([key]) => key !== "github");
  const clocks = available.filter(([, source]) => sum(source.hours) > 0);
  const active = [...new Set(available.flatMap(([, source]) => Object.keys(source.daily)))].sort();
  let longest = 0;
  let run = 0;
  let previous;
  for (const day of active) {
    run = previous && addDays(previous, 1) === day ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }

  const githubDays = Object.entries(github?.daily ?? {});
  const [biggestDay, mostContributions] = githubDays[peak(githubDays.map(([, count]) => count))] ?? [];
  const months = monthsFor(window);
  const promptTools = ai.filter(([, source]) => source.prompts !== null);
  const series = promptTools.map(([key, source]) => ({ key, ...SOURCES[key], values: monthly(source, window, months), total: source.prompts }));
  const promptsPartial = promptTools.some(([, source]) => source.partial);
  const totals = months.map((_, index) => sum(series.map((row) => row.values[index].count)));
  const comparablePeak = series.length >= 2 && !promptsPartial ? peak(totals.map((count, index) => months[index].full ? count : 0)) : -1;

  return {
    window, github, ai, clocks, available,
    days: Math.round((dayMs(window.to) - dayMs(window.from)) / DAY_MS) + 1,
    activeDays: active.length,
    longest,
    mostContributions,
    biggestDay,
    prompts: promptTools.length ? sum(promptTools.map(([, tool]) => tool.prompts)) : null,
    mix: { months, series, comparablePeak, promptsPartial, totals },
  };
}

export const HEAT_BINS = ["0", "1–4", "5–14", "15–39", "40+"];
const HEAT_STEPS = [1, 5, 15, 40];

export function heatLevel(count) {
  return HEAT_STEPS.filter((step) => count >= step).length;
}

export function weekGrid(daily, window) {
  const offset = (new Date(dayMs(window.from)).getUTCDay() + 6) % 7;
  const weeks = [];
  for (let day = addDays(window.from, -offset); day <= window.to;) {
    const week = [];
    for (let index = 0; index < 7; index++, day = addDays(day, 1)) {
      week.push(day >= window.from && day <= window.to ? { day, count: daily[day] ?? 0 } : null);
    }
    weeks.push(week);
  }
  return weeks;
}
