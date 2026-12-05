import { dayMs } from "../calendar.mjs";
import { HEAT_BINS, heatLevel, peak, weekGrid } from "./derive.mjs";

const number = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const month = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });
const shortMonth = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" });
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const fmt = (value) => number.format(value);
export const short = (value) => value >= 100_000 ? compact.format(value) : fmt(value);
export const fullDate = (value) => date.format(dayMs(value));
export const monthName = (key) => month.format(dayMs(`${key}-01`));
export const pct = (value) => `${Math.round(value * 100)}%`;
export const range = (window) => `${fullDate(window.from)} to ${fullDate(window.to)}`;

const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (value) => String(value).replace(/[&<>"']/g, (char) => entities[char]);

export function heatmap(daily, window) {
  const weeks = weekGrid(daily, window);
  const half = Math.ceil(weeks.length / 2);
  const groups = [weeks.slice(0, half), weeks.slice(half)];
  const chunk = (group) => {
    const dates = group.flat().filter(Boolean);
    const cells = group.flatMap((week) => week.map((cell) => cell
      ? `<span class="heat-cell" data-level="${heatLevel(cell.count)}" title="${fmt(cell.count)} contributions on ${fullDate(cell.day)}"></span>`
      : '<span class="heat-cell" data-level="outside"></span>')).join("");
    return `<div class="heat-half"><p class="axis">${range({ from: dates[0].day, to: dates.at(-1).day })}</p>
      <div class="heat-plot"><ol aria-hidden="true"><li>Mon</li><li>Wed</li><li>Fri</li><li>Sun</li></ol>
      <div class="heat-grid" style="--weeks:${half}" aria-hidden="true">${cells}</div></div></div>`;
  };
  return `<figure class="heatmap" aria-label="GitHub contributions by day. Every column starts on Monday.">
    <div class="heat-pair">${groups.filter((group) => group.length).map(chunk).join("")}</div>
    <figcaption class="heat-legend"><span>Contributions per day</span>${HEAT_BINS.map((bin, n) =>
      `<span><i class="heat-cell" data-level="${n}"></i>${bin}</span>`).join("")}</figcaption>
  </figure>`;
}

export function stats(items) {
  const known = items.filter(([, value]) => value !== null && value !== undefined);
  if (!known.length) return "";
  return `<dl class="stats" data-count="${known.length}">${known.map(([label, value]) =>
    `<div class="tile"><dt>${esc(label)}</dt><dd>${typeof value === "number" ? `<span title="${fmt(value)}">${short(value)}</span>` : esc(value)}</dd></div>`).join("")}</dl>`;
}

export function shareBar(rows, label) {
  if (!rows.length) return "";
  const total = rows.reduce((value, item) => value + item.share, 0);
  const shown = [...rows];
  if (total < 0.995) shown.push({ name: "Remaining share", share: 1 - total });
  return `<figure class="shares"><figcaption class="axis">${esc(label)}</figcaption>
    <div class="share-bar" aria-hidden="true">${shown.map((item, i) =>
      `<i style="--value:${item.share};--shade:${i}"></i>`).join("")}</div>
    <ul class="legend">${shown.map((item, i) => `<li style="--shade:${i}"><span>${esc(item.name)}</span><strong>${pct(item.share)}</strong></li>`).join("")}</ul>
  </figure>`;
}

const hourLabel = (hour) => `${hour % 12 || 12}${hour < 12 ? "am" : "pm"}`;

export function clock(source, unit) {
  const peakHour = peak(source.hours);
  const peakWeekday = peak(source.weekdays);
  const maxWeekday = Math.max(1, source.weekdays[peakWeekday] ?? 0);
  const inner = 39;
  const outer = 89;
  const xy = (hour, length) => {
    const angle = (hour / 12 - 0.5) * Math.PI;
    return [Math.cos(angle) * length, Math.sin(angle) * length].map((value) => value.toFixed(2));
  };
  const spokes = source.hours.map((count, hour) => {
    const angle = hour + 0.5;
    const [x1, y1] = xy(angle, inner);
    const [x2, y2] = xy(angle, inner + (count / source.hours[peakHour]) * (outer - inner));
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"${hour === peakHour ? " data-peak" : ""}><title>${hourLabel(hour)} · ${fmt(count)} ${unit}</title></line>`;
  }).join("");
  const labels = [0, 6, 12, 18].map((hour) => {
    const [x, y] = xy(hour, 105);
    return `<text x="${x}" y="${y}">${hourLabel(hour)}</text>`;
  }).join("");
  const weekdaysBars = source.weekdays.map((count, index) =>
    `<li data-peak="${index === peakWeekday}" aria-label="${weekdays[index]} · ${fmt(count)} ${unit}"><span class="weekday-bar" style="--bar:${(count / maxWeekday) * 100}%"></span><span>${weekdays[index].slice(0, 3)}</span></li>`).join("");
  return `<div class="clock-layout">
    <svg class="clock" viewBox="-126 -122 252 244" role="img" aria-label="${unit} by hour. Peak at ${hourLabel(peakHour)}">
      <circle r="${inner - 9}"/><circle class="clock-ring" r="${outer}"/>${spokes}${labels}<text class="clock-peak" x="0" y="0">${hourLabel(peakHour)}</text>
    </svg>
    <div><p class="axis">By weekday</p><ol class="weekdays">${weekdaysBars}</ol></div>
  </div>`;
}

export function monthColumns(mix) {
  const max = Math.max(1, ...mix.totals);
  const columns = mix.months.map((item, i) => {
    const label = monthName(item.key);
    const missing = mix.series.some((source) => source.values[i].coverage !== "covered");
    const stripes = missing ? '<span class="month-gap"></span>' : "";
    const bars = mix.series.filter((source) => source.values[i].count > 0).map((source) =>
      `<span style="--bar:${(source.values[i].count / max) * 100}%;--color:${source.color}"></span>`).join("");
    const contents = mix.series.map((source) => {
      const entry = source.values[i];
      return `${source.name} ${entry.coverage === "missing" ? "has no coverage" : `${fmt(entry.count)}${entry.coverage === "partial" ? " (partial coverage)" : ""}`}`;
    }).join(". ");
    return `<div class="month"${i === mix.comparablePeak ? " data-peak" : ""} title="${esc(`${label}. ${contents}`)}">
      <div class="month-bars">${stripes}${bars}</div>
      <span class="month-label">${shortMonth.format(dayMs(`${item.key}-01`))}<span>${item.key.slice(0, 4)}</span></span></div>`;
  }).join("");
  const keys = mix.series.map((source) => `<li style="--color:${source.color}"><span>${source.name}</span><strong>${fmt(source.total)}</strong></li>`).join("");
  const table = `<div class="sr-only"><table><caption>Logged prompts by month</caption><thead><tr><th>Month</th>${mix.series.map((source) => `<th>${source.name}</th>`).join("")}</tr></thead><tbody>${mix.months.map((item, index) => `<tr><th scope="row">${monthName(item.key)}</th>${mix.series.map((source) => {
    const { count, coverage } = source.values[index];
    return `<td>${coverage === "missing" ? "No coverage" : `${fmt(count)}${coverage === "partial" ? " (partial coverage)" : ""}`}</td>`;
  }).join("")}</tr>`).join("")}</tbody></table></div>`;
  return `<figure class="monthly"><div class="month-columns" style="--months:${mix.months.length}" aria-hidden="true">${columns}</div>
    <figcaption><ul class="legend month-legend">${keys}</ul></figcaption>${table}</figure>`;
}
