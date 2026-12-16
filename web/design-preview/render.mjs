import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { SOURCES } from "../../src/publication.mjs";
import { esc, fmt, range } from "../../src/viewer/charts.mjs";
import { weekGrid } from "../../src/viewer/derive.mjs";
import { renderDocument } from "../../src/viewer/document.mjs";

const designs = [
  ["headline", "Headline first"],
  ["scorecard", "Scorecard"],
  ["calendar", "Calendar first"],
  ["ledger", "Annual ledger"],
  ["sources", "By source"],
];
const destinations = { github: "commits", claudeCode: "claude-code", codex: "codex", antigravity: "antigravity" };
const monthYear = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const read = (name) => readFile(new URL(name, import.meta.url), "utf8");

const picker = '<div class="comparison-bar"><div class="comparison-inner">' +
  '<span class="comparison-label">Design preview</span>' +
  '<div class="comparison-tabs" role="group" aria-label="Deck design">' +
  designs.map(([id, name], index) => `<button type="button" data-design-option="${id}" aria-pressed="${index === 0}">${name}</button>`).join("") +
  '</div><select class="comparison-select" aria-label="Deck design">' +
  designs.map(([id, name]) => `<option value="${id}">${name}</option>`).join("") +
  '</select></div></div>';

function sourceOverview(report, logos) {
  const links = Object.entries(destinations).map(([key, target]) => {
    const item = report.sources[key];
    const github = key === "github";
    const total = github ? item.contributions : item.prompts;
    return `<button type="button" class="source-summary" style="--source-ink:${SOURCES[key].color}" data-source-target="${target}">` +
      `<span class="source-name"><img class="tool-logo" alt="" src="${logos[key]}">${SOURCES[key].name}</span>` +
      `<strong>${fmt(total)}</strong><span class="source-unit">${github ? "Contributions" : "Prompts recorded"}</span>` +
      '<span class="source-link" aria-hidden="true">↗</span>' +
      (item.partial ? '<small>Partial logs</small>' : "") + '</button>';
  }).join("");
  return '<div class="source-overview" role="group" aria-label="Jump to source">' + links + '</div>';
}

function timeAxis(weeks, columns) {
  const labels = [];
  let last = -5;
  for (const [n, week] of weeks.entries()) {
    const tick = n === 0 ? week.find(Boolean) : week.find((cell) => cell?.day.endsWith("-01"));
    if (!tick || n > weeks.length - 3 || n - last < 3) continue;
    const label = monthYear.format(new Date(tick.day + "T00:00Z"));
    labels.push(`<span style="--week:${n + 1}">${esc(label)}</span>`);
    last = n;
  }
  return `<div class="calendar-months" aria-hidden="true" style="--weeks:${columns}">${labels.join("")}</div>`;
}

export async function renderDesignPreview(report, assets) {
  if (report.source !== "fixture") throw new Error("Design previews require sample data.");

  const [controls, ...styles] = await Promise.all([
    read("compare.js"), read("compare.css"), ...designs.map(([name]) => read(name + ".css")),
  ]);
  const script = assets.script + "\n" + controls;
  const css = assets.css + "\n" + styles.join("\n");
  const hash = createHash("sha256").update(script).digest("base64");
  const weeks = weekGrid(report.sources.github.daily, report.window);
  const half = Math.ceil(weeks.length / 2);
  const axes = [timeAxis(weeks.slice(0, half), half), timeAxis(weeks.slice(half), half)];

  let axesUsed = 0;
  const html = renderDocument(report, { ...assets, script, css }, hash, { preview: true })
    .replace('<html lang="en" data-mode="scroll">', '<html lang="en" data-mode="scroll" data-design="headline">')
    .replace("<title>Dev Wrapped</title>", "<title>Dev Wrapped · Deck design previews</title>")
    .replace('<header class="masthead">', '<header class="masthead">' + picker)
    .replace(`<p class="report-period">${range(report.window)}</p></div>`, (heading) =>
      heading + sourceOverview(report, assets.logos))
    .replaceAll('<img class="tool-logo" alt="" src="' + assets.logos.codex, '<img class="tool-logo codex-mark" alt="" src="' + assets.logos.codex)
    .replace(/<div class="heat-half">/g, (start) => start + axes[axesUsed++]);
  if (axesUsed !== axes.length || !html.includes('data-source-target="commits"') || !html.includes('data-design-option="headline"')) {
    throw new Error("The sample report layout changed.");
  }
  return html;
}
