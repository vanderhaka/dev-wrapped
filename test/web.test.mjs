import { test } from "node:test";
import assert from "node:assert/strict";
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
