import { calendarFor, inWindow, isDay } from "./calendar.mjs";
import { isCount } from "./metrics.mjs";
import { CLAUDE_MODELS, CLAUDE_TOOLS } from "./collectors/claude-code.mjs";
import { CODEX_MODELS, CODEX_TOOLS } from "./collectors/codex.mjs";
import { ANTIGRAVITY_MODELS, ANTIGRAVITY_TOOLS } from "./collectors/antigravity.mjs";
import { GITHUB_CO_AUTHORS, GITHUB_LANGUAGES } from "./collectors/github.mjs";

export const SOURCES = {
  github: { name: "GitHub", color: "#53d972" },
  claudeCode: { name: "Claude Code", color: "#ff956f" },
  codex: { name: "Codex", color: "#e5e8fb" },
  antigravity: { name: "Antigravity", color: "#79aaff" },
};

const GITHUB_COUNTS = ["contributions", "commits", "pullRequests", "reviews", "issues", "newRepos", "repos", "scannedCommits", "uncreditedCommits"];
const AI_COUNTS = ["sessions", "prompts", "toolCalls", "outputTokens"];
const AI_FIELDS = {
  claudeCode: { models: CLAUDE_MODELS, tools: CLAUDE_TOOLS, counts: ["fileEdits", "subagents", "mcpCalls"] },
  codex: { models: CODEX_MODELS, tools: CODEX_TOOLS, counts: ["fileEdits", "shellCommands"] },
  antigravity: { models: ANTIGRAVITY_MODELS, tools: ANTIGRAVITY_TOOLS, counts: ["artifacts"] },
};

const metric = (value) => isCount(value) ? value : null;
const namedMetrics = (row, keys) => Object.fromEntries(keys.map((key) => [key, metric(row[key])]));
const buckets = (row, length) => Array.from({ length }, (_, index) => metric(row?.[index]) ?? 0);
const list = (rows) => Array.isArray(rows) ? rows : [];
const share = (value) => Number.isFinite(value) && value > 0 && value <= 1;

function daily(row, window) {
  return Object.fromEntries(Object.entries(row ?? {})
    .filter(([day, value]) => isDay(day) && inWindow(window, day) && isCount(value) && value > 0)
    .sort(([a], [b]) => a.localeCompare(b)));
}

function shares(rows, labels) {
  return list(rows).filter((row) => labels.includes(row?.name) && share(row.share)).map(({ name, share }) => ({ name, share }));
}

function projectSource(key, row, window) {
  if (row?.status !== "available") {
    const status = ["missing", "disabled", "unavailable"].includes(row?.status) ? row.status : "unavailable";
    return { status };
  }
  const from = row.coverage?.from;
  const to = row.coverage?.to;
  const coverage = isDay(from) && isDay(to) && inWindow(window, from) && inWindow(window, to) && from <= to ? { from, to } : null;
  const common = {
    status: "available",
    coverage,
    partial: row.partial !== false || !coverage || from > window.from || to < window.to,
    daily: daily(row.daily, window),
    hours: buckets(row.hours, 24),
    weekdays: buckets(row.weekdays, 7),
  };
  if (key === "github") {
    return {
      ...common,
      ...namedMetrics(row, GITHUB_COUNTS),
      creditsPartial: row.creditsPartial !== false,
      aiCommits: list(row.aiCommits).filter((credit) => GITHUB_CO_AUTHORS.includes(credit?.name) && isCount(credit.commits))
        .map((credit) => ({ name: credit.name, commits: credit.commits, daily: daily(credit.daily, window) })),
      languages: shares(row.languages, GITHUB_LANGUAGES),
    };
  }
  const fields = AI_FIELDS[key];
  return {
    ...common,
    ...namedMetrics(row, [...AI_COUNTS, ...fields.counts]),
    longestSession: isCount(row.longestSession?.minutes) && isCount(row.longestSession?.prompts)
      ? { minutes: row.longestSession.minutes, prompts: row.longestSession.prompts } : null,
    models: shares(row.models, fields.models),
    tools: list(row.tools).filter((tool) => fields.tools.includes(tool?.name) && isCount(tool.count))
      .map(({ name, count }) => ({ name, count })),
  };
}

// The only serialization boundary. Keys, labels, dates and numeric metrics are constructed here.
export function publish(source, { from, to, timeZone }, data) {
  if (!isDay(from) || !isDay(to) || from > to) throw new Error("Invalid report dates.");
  const window = { from, to, timeZone: calendarFor(timeZone).timeZone };
  return {
    schemaVersion: 1,
    source: source === "fixture" ? "fixture" : "local",
    window,
    sources: Object.fromEntries(Object.keys(SOURCES).map((key) => [key, projectSource(key, data[key], window)])),
  };
}
