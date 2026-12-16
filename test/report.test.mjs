import assert from "node:assert/strict";
import test from "node:test";
import { calendarFor } from "../src/calendar.mjs";
import { publish } from "../src/publication.mjs";
import { HEAT_BINS, derive, heatLevel, weekGrid } from "../src/viewer/derive.mjs";
import { render } from "../src/viewer/render.mjs";

const window = { from: "2025-01-16", to: "2025-04-05", timeZone: "UTC" };
const ai = (daily, extra = {}) => ({
  status: "available", coverage: window, partial: false, daily,
  prompts: Object.values(daily).reduce((a, b) => a + b, 0), ...extra,
});

test("uses the local IANA zone by default and applies overrides to dates, hours and DST", () => {
  assert.equal(calendarFor().timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  const eastern = calendarFor("America/New_York");
  assert.equal(eastern.day("2025-01-06T03:00:00Z"), "2025-01-05");
  assert.deepEqual(eastern.clock("2025-01-06T03:00:00Z"), { hour: 22, weekday: 6 });
  assert.equal(eastern.start("2025-03-10") - eastern.start("2025-03-09"), 23 * 3_600_000);
  const kathmandu = calendarFor("Asia/Kathmandu");
  assert.equal(kathmandu.day("2025-01-05T18:15:00Z"), "2025-01-06");
  assert.equal(kathmandu.clock("2025-01-05T18:15:00Z").weekday, 0);
  assert.deepEqual(calendarFor("UTC").window(new Date("2024-02-29T12:00:00Z")), {
    from: "2023-03-01", to: "2024-02-29", timeZone: "UTC",
  });
});

test("uses Monday-start weeks and the same absolute heat bins across the report", () => {
  const weeks = weekGrid({ "2025-01-02": 5, "2025-01-06": 5 }, { from: "2025-01-02", to: "2025-01-06" });
  assert(weeks[0].slice(0, 3).every((cell) => cell === null));
  assert.equal(weeks[0][3].day, "2025-01-02");
  assert.equal(weeks[1][0].day, "2025-01-06");
  assert.equal(heatLevel(weeks[0][3].count), heatLevel(weeks[1][0].count));
  assert.deepEqual([0, 1, 4, 5, 14, 15, 39, 40].map(heatLevel), [0, 1, 1, 2, 2, 3, 3, 4]);
  assert.equal(HEAT_BINS.length, 5);
});

test("keeps commits separate and suppresses the multi-tool peak on partial logs", async () => {
  const input = {
    github: { status: "available", partial: false, coverage: window, daily: { "2025-02-04": 20 }, contributions: 20, commits: 985 },
    claudeCode: ai({ "2025-01-21": 20, "2025-02-04": 6, "2025-03-04": 10 }),
    codex: ai({ "2025-03-04": 7 }, { partial: true, coverage: { from: "2025-02-24", to: window.to } }),
    antigravity: { status: "missing" },
  };
  const partial = publish("local", window, input);
  const metrics = derive(partial);
  assert.equal(metrics.prompts, 43);
  assert.equal(metrics.github.commits, 985);
  assert.equal(metrics.activeDays, 3);
  assert.equal(metrics.mix.comparablePeak, -1);
  assert.deepEqual(metrics.mix.series[1].values.map((entry) => entry.coverage), ["missing", "partial", "covered", "covered"]);
  const html = await render(partial);
  assert.match(html, /Partial coverage makes a year-wide ranking unreliable/);
  assert.doesNotMatch(html, /led the full months/);
  assert.match(html, /4 Feb 2025/);

  input.codex.coverage = window;
  input.codex.partial = false;
  const complete = publish("local", window, input);
  const fullMix = derive(complete).mix;
  assert.equal(fullMix.months[fullMix.comparablePeak].key, "2025-03");
  assert.match(await render(complete), /March 2025<\/strong> led the full months with 17 prompts/);
});

test("publishes only known numeric metrics, calendar dates and fixed labels in JSON and HTML", async () => {
  const privateValues = {
    prompt: "synthetic-prompt-marker </script><img src=x>",
    workingDirectory: "/private/worktrees/scratch-marker",
    repository: "hidden-org/private-project-marker",
    credential: ["ghp", "SyntheticCredential".repeat(2)].join("_"),
    email: ["external-person-marker", "example.invalid"].join("@"),
  };
  const raw = {
    github: {
      status: "available", coverage: window, partial: false,
      commits: privateValues.credential, pullRequests: 3,
      repositories: [privateValues.repository],
      languages: [{ name: privateValues.repository, share: 0.25 }, { name: "TypeScript", share: 0.75 }],
      aiCommits: [{ name: privateValues.email, commits: 1 }, { name: "Codex", commits: 2, daily: { [privateValues.prompt]: 4 } }],
    },
    claudeCode: ai({ "2025-02-20": 2, [privateValues.repository]: 4, "2025-02-36": 5, "2024-12-01": 9 }, {
      prompts: 2, outputTokens: 67, prompt: privateValues.prompt, cwd: privateValues.workingDirectory,
      models: [{ name: privateValues.credential, share: 1 }],
      tools: [{ name: privateValues.workingDirectory, count: 2 }, { name: "Bash", count: 3, input: privateValues.credential }],
      weekdays: [privateValues.email, 1], longestSession: { minutes: 2, prompts: 2, extra: privateValues.prompt },
    }),
    codex: { status: privateValues.credential },
    antigravity: { status: "missing", raw: privateValues },
  };
  const report = publish(privateValues.repository, window, raw);
  const html = await render(report);
  const json = JSON.stringify(report);
  for (const privateValue of Object.values(privateValues)) {
    assert(!html.includes(privateValue));
    assert(!json.includes(privateValue));
  }
  assert.equal(report.sources.github.commits, null);
  assert.equal(report.sources.claudeCode.outputTokens, 67);
  assert.deepEqual(report.sources.claudeCode.daily, { "2025-02-20": 2 });
  assert.deepEqual(report.sources.claudeCode.tools, [{ name: "Bash", count: 3 }]);
  assert.deepEqual(report.sources.codex, { status: "unavailable" });
  assert.deepEqual(JSON.parse(/<script type="application\/json" id="report-data">(.*?)<\/script>/s.exec(html)[1]), report);
  assert.throws(() => publish("local", { ...window, timeZone: privateValues.workingDirectory }, raw), { message: "Invalid IANA time zone." });
  assert.throws(() => publish("local", { ...window, timeZone: privateValues.repository }, raw), { message: "Invalid IANA time zone." });
});

test("skyline shows one column per day and keeps missing coverage distinct from zero", async () => {
  const dates = { from: "2025-02-01", to: "2025-02-04", timeZone: "UTC" };
  const report = publish("local", dates, {
    github: { status: "disabled" },
    codex: ai({ "2025-02-02": 1, "2025-02-04": 6 }, {
      coverage: { from: "2025-02-02", to: dates.to }, partial: true,
    }),
  });
  const html = await render(report);
  assert.equal(html.match(/data-day="/g).length, 4);
  assert.match(html, /1 Feb 2025 · No coverage/);
  assert.match(html, /2 Feb 2025 · 1 prompt</);
  assert.match(html, /3 Feb 2025 · 0 prompts/);
  assert.match(html, /data-day="3" data-level="4" class="selected"/);
  assert.match(html, /Codex · Partial/);
  const empty = await render(publish("local", dates, {}));
  assert.doesNotMatch(empty, /<figure class="skyline"/);
  assert.match(empty, /No activity sources could be read/);
});

test("an empty GitHub calendar preserves AI units in the skyline and slider", async () => {
  for (const [prompts, unit] of [[6, "prompts"], [null, "sessions"]]) {
    const html = await render(publish("local", window, {
      github: { status: "available", coverage: window, daily: {}, contributions: 0 },
      codex: ai({ "2025-02-04": 6 }, { prompts }),
    }));
    assert(html.includes(`4 Feb 2025 · 6 ${unit}`));
    assert(html.includes(`aria-label="Explore daily ${unit}"`));
  }
});
