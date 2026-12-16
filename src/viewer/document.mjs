import { SOURCES } from "../publication.mjs";
import { clock, esc, fmt, fullDate, heatmap, monthColumns, monthName, pct, range, shareBar, short, stats } from "./charts.mjs";
import { skyline } from "./skyline.mjs";
import { derive } from "./derive.mjs";

const OVERVIEW_COLOR = "#236044";
const TOOL_CARDS = {
  claudeCode: { id: "claude-code", stats: [["Subagents launched", "subagents"], ["File edit calls", "fileEdits"]] },
  codex: { id: "codex", stats: [["Shell calls", "shellCommands"], ["File edit calls", "fileEdits"]] },
  antigravity: { id: "antigravity", stats: [["Artifacts updated", "artifacts"], ["Tool calls", "toolCalls"]] },
};

const title = (copy) => `<h2 class="card-title">${copy}</h2>`;
const hero = (number, copy) => `<h2 class="card-title hero"><span>${esc(number)}</span>${copy}</h2>`;
const kicker = (copy) => `<p class="eyebrow">${copy}</p>`;
const sub = (copy) => `<p class="lede">${copy}</p>`;
const note = (copy) => `<p class="note">${copy}</p>`;

function card(id, label, tone, copy, detail = "", options = {}) {
  return { id, label, tone, copy, detail, ...options };
}

function coverageText(source) {
  if (!source.partial) return "";
  return source.coverage ? `Partial logs · ${range(source.coverage)}` : "Partial logs · No dated coverage in this window";
}

function cardsFor(report, logos, preview) {
  const data = derive(report);
  const { window, github, mix } = data;
  const logo = (key) => `<img class="tool-logo" alt="" src="${logos[key]}">`;
  const source = (key) => preview ? kicker(`${logo(key)}${SOURCES[key].name}`) : "";
  const overview = stats([
    ["GitHub contributions", github?.contributions],
    ["AI prompts recorded", data.prompts],
    ["Days with activity", data.available.length ? data.activeDays : null],
  ]);
  const calendar = github ? `<div class="figure-heading"><h2>GitHub activity</h2><p>${fmt(Object.keys(github.daily).length)} active days</p></div>
    ${heatmap(github.daily, window)}` : "";
  const city = preview ? "" : skyline(data);
  const cover = preview ? "Activity report" : "Your year<br>in code<span>.</span>";
  const intro = card("start", "Activity report", "overview", `
    <div class="report-heading"><h1 class="cover-title">${cover}</h1><p class="report-period">${range(window)}</p></div>
    ${preview ? "" : '<button type="button" class="begin" hidden>Play story <span aria-hidden="true">↗</span></button>'}
    ${city}${overview || sub("No activity sources could be read.")}`,
    preview ? calendar : "", { className: "cover wide", seconds: 10 });
  const cards = [intro];

  if (github) {
    if (!preview) cards.push(card("calendar", "GitHub activity", "github", calendar, "", { className: "wide" }));
    cards.push(card("commits", "Commits and pull requests", "github", `
      ${source("github")}${github.commits === null ? title("Commits and pull requests") : hero(short(github.commits), "commit contributions")}`,
    stats([["Pull requests", github.pullRequests], ["Code reviews", github.reviews], ["Issues", github.issues], ["Repositories listed", github.repos], ["Repositories created", github.newRepos]])));
    if (github.scannedCommits > 0 && github.uncreditedCommits !== null) {
      const credited = Math.max(0, github.scannedCommits - github.uncreditedCommits);
      const creditStats = github.aiCommits.slice(0, 6).map((entry) => [entry.name, entry.commits]);
      creditStats.push(["No recognised AI co-author trailer", github.uncreditedCommits]);
      cards.push(card("co-authors", "AI co-author trailers", "github", `
        ${source("github")}${hero(pct(credited / github.scannedCommits), "with a recognised AI co-author trailer")}
        ${sub(`${fmt(credited)} of ${fmt(github.scannedCommits)} scanned default-branch commits.`)}
        ${note("A commit can credit multiple tools. Missing trailers leave AI use unknown.")}
        ${github.creditsPartial ? note("The commit scan covered only the accessible history.") : ""}`, stats(creditStats)));
    }
    if (github.languages.length) {
      const top = github.languages[0];
      cards.push(card("languages", "Languages", "github", `
        ${source("github")}${hero(pct(top.share), `estimated ${esc(top.name)} share`)}
        ${sub("Current repository language bytes, weighted by your commit contributions.")}`,
      shareBar(github.languages, "Weighted language share")));
    }
  }

  if (data.clocks.length) {
    const unitFor = (key, entry) => key === "github" ? "commits" : entry.prompts === null ? "sessions" : "prompts";
    const options = data.clocks.map(([key, entry]) => `<option value="${key}">${SOURCES[key].name} · ${unitFor(key, entry)}</option>`).join("");
    const clocks = data.clocks.map(([key, entry], i) => `<div data-clock="${key}"${i ? " hidden" : ""}>${clock(entry, unitFor(key, entry))}</div>`).join("");
    cards.push(card("when", "When you worked", "overview", `
      ${title("When you worked")}
      ${sub(`Your activity by hour and weekday in <strong>${esc(window.timeZone)}</strong>.`)}
      ${data.clocks.length > 1 ? `<label class="clock-select">Activity source<select>${options}</select></label>` : note(`${SOURCES[data.clocks[0][0]].name} · ${unitFor(...data.clocks[0])}`)}`, clocks));
  }

  for (const [key, entry] of data.ai) {
    const config = TOOL_CARDS[key];
    const headline = entry.prompts === null ? `${SOURCES[key].name} sessions` : `prompts in ${SOURCES[key].name}`;
    const modelUnits = { claudeCode: "output tokens", codex: "logged turns", antigravity: "matched generations" };
    const metrics = [
      ...(entry.prompts === null ? [] : [["Sessions", entry.sessions]]),
      ["Output tokens written", entry.outputTokens],
      ...config.stats.map(([label, field]) => [label, entry[field]]),
    ];
    const detail = `<div class="detail-stack">${stats(metrics)}${shareBar(entry.models.slice(0, 4), `Model families by ${modelUnits[key]}`)}</div>`;
    cards.push(card(config.id, SOURCES[key].name, key, `
      ${source(key)}${hero(short(entry.prompts ?? entry.sessions ?? 0), headline)}
      ${coverageText(entry) ? sub(coverageText(entry)) : ""}
      ${entry.longestSession?.minutes > 0 ? note(`Longest recorded stretch · ${fmt(entry.longestSession.minutes)} min`) : ""}`, detail));
  }

  if (mix.series.length > 1) {
    const strongest = mix.months[mix.comparablePeak];
    const notes = mix.promptsPartial ? "Striped columns include gaps in the local records. Partial coverage makes a year-wide ranking unreliable."
      : "Bars count recorded prompts. Only full calendar months qualify for the peak.";
    cards.push(card("mix", "Prompts by month", "overview", `
      ${title("Prompts by month")}
      ${strongest ? sub(`<strong>${monthName(strongest.key)}</strong> led the full months with ${fmt(mix.totals[mix.comparablePeak])} prompts.`) : ""}
      ${sub(notes)}`, monthColumns(mix), { className: "wide", seconds: 10 }));
  }

  if (data.biggestDay) {
    const parts = data.ai.filter(([, entry]) => entry.daily[data.biggestDay] > 0).map(([key, entry]) =>
      [`${SOURCES[key].name} ${entry.prompts === null ? "sessions" : "prompts"}`, entry.daily[data.biggestDay]]);
    cards.push(card("biggest-day", "Busiest GitHub day", "github", `
      ${source("github")}${hero(short(data.mostContributions), "contributions in one day")}
      ${sub(fullDate(data.biggestDay))}`, stats(parts)));
  }

  const summary = stats([
    ["Days with activity", data.activeDays], ["Longest streak (days)", data.longest || null],
    ["GitHub contributions", github?.contributions], ["Commit contributions", github?.commits],
    ["AI prompts recorded", data.prompts], ["Top language", github?.languages[0]?.name],
  ]);
  const status = Object.entries(report.sources).map(([key, entry]) => {
    const copy = entry.status === "available" ? (entry.partial ? "Partial coverage" : "Recorded")
      : entry.status === "disabled" ? "Disabled"
        : entry.status === "missing" ? (key === "github" ? "GitHub CLI or sign-in missing" : "Local logs unavailable")
          : "Could not read source";
    return `<li>${logo(key)}<span>${SOURCES[key].name}</span><small>${copy}</small></li>`;
  }).join("");
  cards.push(card("recap", "Totals and coverage", "overview", `
    ${title("Totals and coverage")}${summary}`, `<ul class="status" aria-label="Source coverage">${status}</ul>`, { className: "recap", seconds: 10 }));
  return cards;
}

export function renderDocument(report, { css, script, licenses, logos }, checksum, { embedded = false, preview = false } = {}) {
  const cards = cardsFor(report, logos, preview);
  const chapter = (item, index) => {
    if (!index || preview) return "";
    const name = SOURCES[item.tone]?.name;
    const label = name ? `<img class="tool-logo" alt="" src="${logos[item.tone]}">${name}` : "Overview";
    return `<p class="chapter">${String(index).padStart(2, "0")} / ${label}</p>`;
  };
  const slides = cards.map((item, index) => `<section class="card ${item.className ?? ""}" data-tone="${item.tone}" id="${item.id}" data-label="${esc(item.label)}" data-seconds="${item.seconds ?? 8}" style="--accent:${SOURCES[item.tone]?.color ?? OVERVIEW_COLOR}">
  <div class="card-inner${item.detail ? " has-detail" : ""}"><div class="copy">${chapter(item, index)}${item.copy}</div>${item.detail ? `<div class="detail">${item.detail}</div>` : ""}</div>
</section>`).join("\n");
  return `<!doctype html>
<html lang="en" data-mode="scroll"${embedded ? " data-embedded" : ""}><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'sha256-${checksum}'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="theme-color" content="#f8f7f2">
<title>Dev Wrapped</title>
<style>${css}</style></head><body>
<header class="masthead"><div class="topbar"><div class="report-identity">${embedded ? "" : '<span class="brand">Dev Wrapped</span>'}<span class="edition">${report.source === "fixture" ? "Sample report" : "Local report"}</span></div>
  <div class="mode" role="group" aria-label="View mode" hidden><button type="button" data-mode-button="story" aria-pressed="false">Story</button><button type="button" data-mode-button="scroll" aria-pressed="true">Scroll</button></div></div>
  <nav class="progress" aria-label="Jump to card" hidden>${cards.map((item, n) => `<button type="button" data-jump="${n}" title="${esc(item.label)}" aria-label="${n + 1}. ${esc(item.label)}"><span></span></button>`).join("")}</nav></header>
<main class="deck" aria-label="Dev Wrapped report">${slides}</main>
<footer class="story-controls" hidden><button type="button" data-prev aria-label="Previous card">‹</button><button type="button" data-play>Play</button>
  <span class="counter" aria-hidden="true"></span><button type="button" data-next aria-label="Next card">›</button></footer>
<p class="sr-only" data-announcer aria-live="polite"></p>
<template id="asset-licenses"><pre>${esc(licenses)}</pre></template>
<script type="application/json" id="report-data">${JSON.stringify(report).replace(/</g, "\\u003c")}</script>
<script>${script}</script></body></html>\n`;
}
