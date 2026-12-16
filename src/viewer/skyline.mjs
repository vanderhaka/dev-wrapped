import { SOURCES } from "../publication.mjs";
import { fmt, fullDate } from "./charts.mjs";
import { peak, weekGrid } from "./derive.mjs";

// Paint back to front. Each row runs down the right slope of the grid.
export function skyline({ github, ai, window }) {
  const [key, source] = github && Object.keys(github.daily).length
    ? ["github", github]
    : ai.find(([, item]) => Object.keys(item.daily).length) ?? [];
  if (!source) return "";
  const unit = key === "github" ? "contributions" : source.prompts === null ? "sessions" : "prompts";
  const days = weekGrid(source.daily, window).flat().filter(Boolean);
  const best = peak(days.map(({ count }) => count));
  if (best < 0) return "";
  const columns = Math.ceil(Math.sqrt(days.length * 1.45));
  const rows = Math.ceil(days.length / columns);
  const describe = ({ day, count }) => {
    const missing = !count && source.partial && (!source.coverage || day < source.coverage.from || day > source.coverage.to);
    const detail = missing ? "No coverage" : `${fmt(count)} ${count === 1 ? unit.slice(0, -1) : unit}`;
    return `${fullDate(day)} · ${detail}`;
  };
  const blocks = days.map(({ count }, i) => {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const x = 16 * (col - row + rows);
    const y = 174 + 8 * (col + row);
    const h = Math.round(158 * count / days[best].count) + 3;
    const level = Math.ceil(4 * count / days[best].count);
    return `<g transform="translate(${x} ${y})" data-top="${x} ${y - h}" data-day="${i}" data-level="${level}"${i === best ? ' class="selected"' : ""}>
      <title>${describe(days[i])}</title>
      <g class="tower" style="--delay:${(row + col) * 12}ms">
        <path d="M-15 ${-h}l15 7.5v${h}l-15-7.5Z"/>
        <path d="M15 ${-h}l-15 7.5v${h}l15-7.5Z"/>
        <path d="M-15 ${-h}l15-7.5 15 7.5-15 7.5Z"/>
      </g></g>`;
  });
  const size = rows + columns;
  return `<figure class="skyline">
    <svg viewBox="0 0 ${16 * size} ${174 + size * 8}" role="img" aria-label="Daily ${unit}. Taller columns mean more activity.">
      ${blocks.join("")}
      <circle class="locator" r="7" fill="#ff602e" stroke="white" stroke-width="3" pointer-events="none" visibility="hidden"/>
    </svg>
    <figcaption><label><b>${SOURCES[key].name}${source.partial ? " · Partial" : ""}</b><span class="sky-readout">${describe(days[best])}</span>
      <input type="range" min="0" max="${days.length - 1}" value="${best}" aria-label="Explore daily ${unit}" hidden></label></figcaption>
  </figure>`;
}
