import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { calendarFor } from "../src/calendar.mjs";
import { fixture } from "../src/fixture.mjs";
import { publish } from "../src/publication.mjs";
import { loadViewerAssets } from "../src/viewer/render.mjs";
import { renderDesignPreview } from "../web/design-preview/render.mjs";
import { readReport } from "../web/report.mjs";

const window = { from: "2025-03-01", to: "2026-02-28", timeZone: "UTC" };

test("web import projects the report through the CLI privacy boundary", () => {
  const ignored = ["private-prompt-canary", "private-repository-canary", "/logs/path-canary", "credential-canary"];
  const sources = {
    github: { status: "available", contributions: 3, daily: { "2025-04-08": 3 }, repo: ignored[1] },
    claudeCode: {
      status: "available", prompts: 25, outputTokens: 300, prompt: ignored[0], file: ignored[2],
      models: [{ name: ignored[3], share: 1 }],
    },
  };
  const result = readReport(JSON.stringify({ schemaVersion: 1, window, sources }));
  assert.deepEqual(result.window, window);
  assert.equal(result.sources.github.contributions, 3);
  assert.equal(result.sources.claudeCode.prompts, 25);
  assert.equal(result.sources.claudeCode.outputTokens, 300);
  for (const value of ignored) assert(!JSON.stringify(result).includes(value));
});

test("web import rejects malformed files, future schema versions and oversized calendar ranges", () => {
  for (const contents of [
    "private-prompt-canary",
    JSON.stringify({ schemaVersion: 2, window, sources: {} }),
    JSON.stringify({ schemaVersion: 1, window: { ...window, from: "2022-03-01" }, sources: {} }),
    JSON.stringify({ schemaVersion: 1, window: { ...window, timeZone: "private-timezone-canary" }, sources: {} }),
    JSON.stringify({ schemaVersion: 1, window: { ...window, from: "2026-03-01" }, sources: {} }),
  ]) {
    assert.throws(() => readReport(contents), /^Error: Invalid Dev Wrapped report\.$/);
  }
});

test("design previews share one offline demo deck and reject local reports", async () => {
  const report = publish("fixture", window, fixture(window, calendarFor("UTC")));
  const assets = await loadViewerAssets();
  const html = await renderDesignPreview(report, assets);
  assert.deepEqual([...html.matchAll(/data-design-option="([^"]+)"/g)].map((match) => match[1]),
    ["headline", "scorecard", "calendar", "ledger", "sources"]);
  assert.equal([...html.matchAll(/<section class="card /g)].length, 11);
  const data = html.match(/<script type="application\/json" id="report-data">([^<]+)<\/script>/)[1];
  assert.deepEqual(JSON.parse(data), report);
  const script = html.match(/<script>([\s\S]+?)<\/script>/)[1];
  const hash = createHash("sha256").update(script).digest("base64");
  assert(html.includes(`script-src 'sha256-${hash}'; connect-src 'none'`));
  await assert.rejects(renderDesignPreview({ ...report, source: "local" }, assets), /require sample data/);
});
