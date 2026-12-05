import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { calendarFor } from "../src/calendar.mjs";
import { collect } from "../src/collectors/github.mjs";

const FAKE_GH = String.raw`#!/usr/bin/env node
const assert = require("node:assert/strict");
const args = process.argv.slice(2);
assert.equal(args[0], "api");
assert.equal(args[1], "graphql");
assert.equal(args[args.indexOf("--hostname") + 1], "github.com");
assert.equal(process.env.GH_PROMPT_DISABLED, "1");
assert.equal(process.env.GH_DEBUG, "");
const argsValue = (prefix) => args.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
const query = argsValue("query=");
assert.doesNotMatch(query, /nameWithOwner|\blogin\b|\bmessage\b/);
const mode = process.env.WRAPPED_TEST_GH;
const repo = (id, language, nameWithOwner) => ({
  repository: {
    id,
    nameWithOwner,
    languages: { totalSize: 10, edges: [{ size: 10, node: { name: language } }] },
  },
});
if (mode === "unauthenticated") {
  console.error("fixture-only account token at a sensitive filesystem location");
  process.exit(4);
}
if (mode === "expired-auth") {
  console.error("gh: Bad credentials (HTTP 401)\nfixture-only account token at a sensitive filesystem location");
  process.exit(1);
}
if (mode === "network-error") {
  console.error("gh: Service Unavailable (HTTP 503)\nfixture-only private endpoint");
  process.exit(1);
}
if (query.includes("contributionsCollection")) {
  const start = Date.parse(argsValue("from="));
  const end = Date.parse(argsValue("to="));
  assert.ok(end - start < 365 * 86_400_000);
  const days = [];
  for (let time = start; time <= end; time += 86_400_000) {
    days.push({ date: new Date(time).toISOString().slice(0, 10), contributionCount: 1 });
  }
  days.push({ date: new Date(start - 86_400_000).toISOString().slice(0, 10), contributionCount: 999 });
  const c = {
    totalCommitContributions: mode === "activity" ? 5 : 0,
    totalPullRequestContributions: 1,
    totalPullRequestReviewContributions: 2,
    totalIssueContributions: 3,
    totalRepositoryContributions: 4,
    restrictedContributionsCount: 0,
    contributionCalendar: { weeks: [{ contributionDays: days }] },
    commitContributionsByRepository: mode === "activity" ? [
      repo("R_stub_A", "TypeScript", "synthetic-viewer/confidential-fixture-repo"),
      repo("R_stub_B", "unknown-fixture-language", "synthetic-viewer/duplicate-fixture-fork"),
      repo("R_stub_C", "Rust", "synthetic-viewer/unavailable-fixture-repo"),
    ] : [],
  };
  console.log(JSON.stringify({ data: { viewer: { id: "U_stub_A", login: "synthetic-viewer", contributionsCollection: c } } }));
} else {
  assert.match(query, /defaultBranchRef/);
  assert.match(query, /history\(first: 100, after: \$cursor, since: \$from, until: \$to, author: \{id: \$author\}\)/);
  assert.equal(argsValue("author="), "U_stub_A");
  assert.equal(argsValue("from="), "2024-03-09T04:59:59.000Z");
  assert.equal(argsValue("to="), "2024-03-12T04:00:00.000Z");
  const repo = argsValue("repo=");
  const cursor = argsValue("cursor=");
  const mailbox = (name) => name + String.fromCharCode(64) + "example.invalid";
  const actor = (name, email = mailbox("fixture")) => ({ name, email });
  const credited = [actor("Local contributor"), actor("Claude"), actor("Codex"), actor("Claude")];
  const commit = (letter, authoredDate, nodes, hasNextPage = false) => ({
    oid: letter.repeat(40), authoredDate,
    authors: { nodes, pageInfo: { hasNextPage } },
  });
  const first = commit("a", "2024-03-10T04:59:59Z", credited);
  if (repo === "R_stub_C") {
    console.error("HTTP 403 details include unavailable-fixture-repo and a private error marker");
    process.exit(1);
  }
  const respond = (nodes, endCursor = null) => {
    const history = { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } };
    console.log(JSON.stringify({ data: { node: { defaultBranchRef: { target: { history } } } } }));
  };
  if (repo === "R_stub_B") {
    respond([first, commit("e", "2024-03-11T03:30:00Z", [actor("Claude")])]);
  } else {
    assert.equal(repo, "R_stub_A");
    if (cursor === undefined) {
      respond([first, commit("c", "2024-03-12T04:00:00Z", credited)], "cursor +1");
    } else {
      assert.equal(cursor, "cursor +1");
      respond([
        commit("b", "2024-03-10T05:00:00Z", [actor("Local contributor"), actor("Claude Person")]),
        commit("d", "2024-03-09T04:59:59Z", credited),
        commit("f", "2024-03-10T21:00:00Z", [actor("Primary contributor")], true),
      ]);
    }
  }
}
`;

async function fakeGitHub(t, mode) {
  const directory = await mkdtemp(join(tmpdir(), "dev-wrapped-gh-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bin = join(directory, "bin");
  await mkdir(bin);
  if (mode) await writeFile(join(bin, "gh"), FAKE_GH, { mode: 0o700 });
  return { PATH: mode ? [bin, dirname(process.execPath)].join(delimiter) : bin, WRAPPED_TEST_GH: mode };
}

test("GitHub scans each commit once, with separate calendar days and local author hours", { skip: process.platform === "win32" }, async (t) => {
  const env = await fakeGitHub(t, "activity");
  const calendar = calendarFor("America/New_York");
  const result = await collect({ env, calendar, window: { from: "2024-03-09", to: "2024-03-11" } });
  assert.equal(result.status, "available");
  assert.equal(result.contributions, 3);
  assert.equal(result.commits, 5);
  assert.equal(result.scannedCommits, 3);
  assert.equal(result.uncreditedCommits, 2);
  assert.equal(result.creditsPartial, true);
  assert.equal(result.partial, false);
  assert.deepEqual(result.aiCommits, [
    { name: "Claude Code", commits: 1, daily: { "2024-03-09": 1 } },
    { name: "Codex", commits: 1, daily: { "2024-03-09": 1 } },
  ]);
  assert.equal(result.hours[0], 1);
  assert.equal(result.hours[23], 2);
  assert.equal(result.weekdays[5], 1);
  assert.equal(result.weekdays[6], 2);
  const published = JSON.stringify(result);
  for (const marker of [
    "fixture-only", "fixture-repo", "fixture-fork", "synthetic-viewer", "unknown-fixture-language",
    "example.invalid", "Local contributor", "private error marker", "a".repeat(40), "R_stub_", "U_stub_", "cursor",
  ]) assert.ok(!published.includes(marker));
  assert.deepEqual(result.languages, [{ name: "TypeScript", share: 2 / 3 }, { name: "Other languages", share: 1 / 3 }]);
});

test("GitHub uses disjoint calendar requests across an inclusive leap-year window", { skip: process.platform === "win32" }, async (t) => {
  const env = await fakeGitHub(t, "leap");
  const calendar = calendarFor("UTC");
  const window = { from: "2024-01-01", to: "2024-12-31" };
  const result = await collect({ env, calendar, window });
  assert.equal(result.status, "available");
  assert.equal(result.partial, false);
  assert.deepEqual(result.coverage, window);
  assert.equal(Object.keys(result.daily).length, 366);
  assert.equal(result.contributions, 366);
  assert.equal(result.pullRequests, 2);
  assert.equal(result.daily["2024-12-31"], 1);
});

test("GitHub skips absent or expired authentication and separates transient failures", { skip: process.platform === "win32" }, async (t) => {
  const calendar = calendarFor("UTC");
  const window = { from: "2024-01-01", to: "2024-01-02" };
  assert.deepEqual(await collect({ window, calendar, env: await fakeGitHub(t) }), { status: "missing" });
  assert.deepEqual(await collect({ window, calendar, env: await fakeGitHub(t, "unauthenticated") }), { status: "missing" });
  assert.deepEqual(await collect({ window, calendar, env: await fakeGitHub(t, "expired-auth") }), { status: "missing" });
  assert.deepEqual(await collect({ window, calendar, env: await fakeGitHub(t, "network-error") }), { status: "unavailable" });
});
