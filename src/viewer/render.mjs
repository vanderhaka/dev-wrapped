import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { SOURCES } from "../publication.mjs";
import { clock, esc, fmt, fullDate, heatmap, monthColumns, monthName, pct, range, shareBar, short, stats } from "./charts.mjs";
import { derive } from "./derive.mjs";

const OVERVIEW_COLOR = "#f5b95d";
const LOGOS = { github: "github-icon", claudeCode: "claude-code", codex: "codex-dark", antigravity: "antigravity" };
const TOOL_CARDS = {
  claudeCode: { id: "claude-code", stats: [["Subagents launched", "subagents"], ["File edit calls", "fileEdits"]] },
  codex: { id: "codex", stats: [["Shell calls", "shellCommands"], ["File edit calls", "fileEdits"]] },
  antigravity: { id: "antigravity", stats: [["Artifacts updated", "artifacts"], ["Tool calls", "toolCalls"]] },
};

const asset = (name) => readFile(new URL(name, import.meta.url));
const toData = (type, data) => `data:${type};base64,${Buffer.from(data).toString("base64")}`;

async function assets() {
  const [css, script, bricolage, geist, bricolageLicense, geistLicense, ...icons] = await Promise.all([
    asset("deck.css"), asset("story.js"), asset("assets/bricolage-800.ttf"), asset("assets/geist-mono-500.ttf"),
    asset("assets/bricolage-OFL.txt"), asset("assets/geist-OFL.txt"),
    ...Object.values(LOGOS).map((name) => asset(`assets/${name}.svg`)),
  ]);
  return {
    css: `@font-face{font-family:Bricolage;src:url(${toData("font/ttf", bricolage)}) format('truetype');font-weight:800;font-display:swap}
@font-face{font-family:Geist Mono;src:url(${toData("font/ttf", geist)}) format('truetype');font-weight:500;font-display:swap}\n${css}`,
    script: script.toString(),
    licenses: `${bricolageLicense}\n${geistLicense}`,
    logos: Object.fromEntries(Object.keys(LOGOS).map((key, n) => {
      const svg = key === "github" ? icons[n].toString().replaceAll("#161614", "#f6f3eb") : icons[n];
      return [key, toData("image/svg+xml", svg)];
    })),
  };
}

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

function cardsFor(report, logos) {
  const data = derive(report);
  const { window, github, mix } = data;
  const logo = (key) => `<img class="tool-logo" alt="" src="${logos[key]}">`;
  const source = (key, label = SOURCES[key].name) => kicker(`${logo(key)}${label}`);
  const sources = data.available.map(([key]) => `<li>${logo(key)}${SOURCES[key].name}</li>`).join("");
  const intro = card("start", "Your developer year", "overview", `
    ${kicker(report.source === "fixture" ? "Demo data" : "Your last 12 months")}
    <h1 class="cover-title">Your developer year, <em>wrapped.</em></h1>
    ${sub(range(window))}
    ${sources ? `<ul class="sources">${sources}</ul>` : sub("No sources could be read. The recap shows what was skipped.")}`,
  `<div class="cover-stat"><strong>${fmt(data.activeDays)}</strong><span>days with recorded activity</span><small>out of ${fmt(data.days)} days</small></div>`, { className: "cover", seconds: 8 });
  const cards = [intro];

  if (github) {
    const total = github.contributions ?? 0;
    cards.push(card("contributions", "GitHub contributions", "github", `
      ${source("github", "GitHub contributions")}${hero(short(total), "contributions on GitHub")}
      ${sub(`${fmt(Object.keys(github.daily).length)} active GitHub days. Every column starts on Monday.`)}`,
    heatmap(github.daily, window), { className: "wide" }));
    cards.push(card("commits", "Commits and pull requests", "github", `
      ${source("github", "Code shipped")}${github.commits === null ? title("GitHub activity") : hero(short(github.commits), "commit contributions")}
      ${sub("From your GitHub profile and accessible repositories.")}`,
    stats([["Pull requests", github.pullRequests], ["Code reviews", github.reviews], ["Issues", github.issues], ["Repositories listed", github.repos], ["Repositories created", github.newRepos]])));
    if (github.scannedCommits > 0 && github.uncreditedCommits !== null) {
      const credited = Math.max(0, github.scannedCommits - github.uncreditedCommits);
      const creditStats = github.aiCommits.slice(0, 6).map((entry) => [entry.name, entry.commits]);
      creditStats.push(["No recognised AI co-author trailer", github.uncreditedCommits]);
      cards.push(card("co-authors", "AI co-author trailers", "github", `
        ${source("github", "Commit attribution")}${hero(pct(credited / github.scannedCommits), "with a recognised AI co-author trailer")}
        ${sub(`${fmt(credited)} of ${fmt(github.scannedCommits)} scanned default-branch commits.`)}
        ${note("A commit can credit multiple tools. Missing trailers leave AI use unknown.")}
        ${github.creditsPartial ? note("The commit scan covered only the accessible history.") : ""}`, stats(creditStats)));
    }
    if (github.languages.length) {
      const top = github.languages[0];
      cards.push(card("languages", "Languages", "github", `
        ${source("github", "Languages")}${hero(pct(top.share), `estimated ${esc(top.name)} share`)}
        ${sub("Current repository language bytes, weighted by your commit contributions.")}`,
      shareBar(github.languages, "Weighted language share")));
    }
  }

  if (data.clocks.length) {
    const unitFor = (key, entry) => key === "github" ? "commits" : entry.prompts === null ? "sessions" : "prompts";
    const options = data.clocks.map(([key, entry]) => `<option value="${key}">${SOURCES[key].name} · ${unitFor(key, entry)}</option>`).join("");
    const clocks = data.clocks.map(([key, entry], i) => `<div data-clock="${key}"${i ? " hidden" : ""}>${clock(entry, unitFor(key, entry))}</div>`).join("");
    cards.push(card("when", "When you worked", "overview", `
      ${kicker("Working hours")}${title("When you worked")}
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
      ${kicker("AI activity")}${title("Prompts by month")}
      ${strongest ? sub(`<strong>${monthName(strongest.key)}</strong> led the full months with ${fmt(mix.totals[mix.comparablePeak])} prompts.`) : ""}
      ${sub(notes)}`, monthColumns(mix), { className: "wide", seconds: 10 }));
  }

  if (data.biggestDay) {
    const parts = data.ai.filter(([, entry]) => entry.daily[data.biggestDay] > 0).map(([key, entry]) =>
      [`${SOURCES[key].name} ${entry.prompts === null ? "sessions" : "prompts"}`, entry.daily[data.biggestDay]]);
    cards.push(card("biggest-day", "Busiest GitHub day", "github", `
      ${source("github", "Busiest GitHub day")}${hero(short(data.mostContributions), "GitHub contributions in one day")}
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
  cards.push(card("recap", "The recap", "overview", `
    ${kicker("The recap")}${title("A year in numbers")}${sub(range(window))}
    ${summary}`, `<ul class="status" aria-label="Source coverage">${status}</ul>`, { className: "recap", seconds: 10 }));
  return cards;
}

export async function render(report) {
  const { css, script, licenses, logos } = await assets();
  const checksum = createHash("sha256").update(script).digest("base64");
  const cards = cardsFor(report, logos);
  const slides = cards.map((item) => `<section class="card ${item.className ?? ""}" id="${item.id}" data-label="${esc(item.label)}" data-seconds="${item.seconds ?? 8}" style="--accent:${SOURCES[item.tone]?.color ?? OVERVIEW_COLOR}">
  <div class="card-inner${item.detail ? " has-detail" : ""}"><div class="copy">${item.copy}</div>${item.detail ? `<div class="detail">${item.detail}</div>` : ""}</div>
</section>`).join("\n");
  return `<!doctype html>
<html lang="en" data-mode="scroll"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'sha256-${checksum}'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="theme-color" content="#0d1014">
<title>Dev Wrapped</title>
<style>${css}</style></head><body>
<header class="masthead"><div class="topbar"><span class="brand"><i aria-hidden="true"></i>Dev Wrapped</span>
  <div class="mode" role="group" aria-label="View mode" hidden><button type="button" data-mode-button="story" aria-pressed="false">Story</button><button type="button" data-mode-button="scroll" aria-pressed="true">Scroll</button></div></div>
  <nav class="progress" aria-label="Jump to card" hidden>${cards.map((item, n) => `<button type="button" data-jump="${n}" aria-label="${n + 1}. ${esc(item.label)}"><span></span></button>`).join("")}</nav></header>
<main class="deck" aria-label="Dev Wrapped report">${slides}</main>
<footer class="story-controls" hidden><button type="button" data-prev aria-label="Previous card">‹</button><button type="button" data-play>Play</button>
  <span class="counter" aria-hidden="true"></span><button type="button" data-next aria-label="Next card">›</button></footer>
<p class="sr-only" data-announcer aria-live="polite"></p>
<template id="asset-licenses"><pre>${esc(licenses)}</pre></template>
<script type="application/json" id="report-data">${JSON.stringify(report).replace(/</g, "\\u003c")}</script>
<script>${script}</script></body></html>\n`;
}
