import { addDays, coverageFor, createActivity } from "./calendar.mjs";
import { sum } from "./metrics.mjs";

export function fixture(window, calendar) {
  let seed = 407;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const days = [];
  for (let day = window.from; day <= window.to; day = addDays(day, 1)) days.push(day);

  const starts = [...days, addDays(window.to, 1)].map((day) => calendar.start(day));

  function sample(from, scale, shift) {
    const activity = createActivity(window, calendar);
    for (const [index, day] of days.entries()) {
      if (day < from || random() < 0.18 + (index % 7 > 4 ? 0.3 : 0)) continue;
      const count = 1 + Math.round(random() ** 1.8 * scale * (0.7 + 0.3 * Math.sin(index / 29)));
      const at = (hour) => Math.min(starts[index] + hour * 3_600_000, starts[index + 1] - 1);
      activity.add(at((index * 7 + shift) % 24), Math.ceil(count * 0.68));
      activity.add(at((index * 11 + shift) % 24), Math.floor(count * 0.32));
    }
    return activity.data();
  }

  function ai(from, scale, shift, details) {
    const activity = sample(from, scale, shift);
    const prompts = sum(Object.values(activity.daily));
    return {
      status: "available", ...coverageFor(window, { from, to: window.to }), ...activity,
      sessions: Math.round(prompts / 7), prompts, toolCalls: prompts * 8, outputTokens: prompts * 4100,
      longestSession: { minutes: 136, prompts: 24 }, ...details,
    };
  }

  const otherContributions = sample(window.from, 25, 11).daily;
  const commits = sample(window.from, 38, 11);
  const daysWithCommits = Object.entries(commits.daily);
  const claudeCredit = daysWithCommits.map(([, count]) => Math.floor(count * 0.26));
  const codexCredit = daysWithCommits.map(([, count]) => Math.floor(count * 0.19));
  const credit = (name, counts) => ({
    name, commits: sum(counts), daily: Object.fromEntries(daysWithCommits.map(([day], index) => [day, counts[index]])),
  });
  const aiCommits = [credit("Claude Code", claudeCredit), credit("Codex", codexCredit)];
  const overlap = sum(daysWithCommits.map(([, count]) => Math.floor(count * 0.08)));
  const daily = Object.fromEntries(days.map((day) => [day, (commits.daily[day] ?? 0) + (otherContributions[day] ?? 0)]));
  const scannedCommits = sum(commits.hours);

  return {
    github: {
      status: "available", ...coverageFor(window, window),
      daily, hours: commits.hours, weekdays: commits.weekdays,
      contributions: sum(Object.values(daily)), commits: scannedCommits,
      pullRequests: 148, reviews: 92, issues: 36, newRepos: 7, repos: 26,
      scannedCommits, uncreditedCommits: scannedCommits - sum(aiCommits.map((tool) => tool.commits)) + overlap,
      creditsPartial: false, aiCommits,
      languages: [{ name: "TypeScript", share: 0.56 }, { name: "Python", share: 0.18 }, { name: "Rust", share: 0.11 }, { name: "CSS", share: 0.09 }, { name: "Other languages", share: 0.06 }],
    },
    claudeCode: ai(days[84], 40, 16, {
      fileEdits: 482, subagents: 91, mcpCalls: 308,
      models: [{ name: "Claude Sonnet", share: 0.62 }, { name: "Claude Opus", share: 0.3 }, { name: "Claude Haiku", share: 0.08 }],
      tools: [{ name: "Read", count: 960 }, { name: "Bash", count: 630 }, { name: "Edit", count: 482 }],
    }),
    codex: ai(window.from, 47, 9, {
      fileEdits: 823, shellCommands: 1937,
      models: [{ name: "GPT-5 Codex", share: 0.71 }, { name: "GPT-5", share: 0.22 }, { name: "Other models", share: 0.07 }],
      tools: [{ name: "Shell commands", count: 1937 }, { name: "File edits", count: 823 }, { name: "MCP tools", count: 526 }],
    }),
    antigravity: ai(window.from, 20, 19, {
      artifacts: 65, models: [{ name: "Gemini Pro", share: 0.74 }, { name: "Gemini Flash", share: 0.26 }], tools: [],
    }),
  };
}
