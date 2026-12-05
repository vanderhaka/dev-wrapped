import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../bin/dev-wrapped.mjs", import.meta.url));

async function sandbox(t) {
  const cwd = await mkdtemp(join(tmpdir(), "dev-wrapped-cli-test-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const env = { HOME: cwd, USERPROFILE: cwd, PATH: join(cwd, "no-tools"), TZ: "UTC", SystemRoot: process.env.SystemRoot ?? "" };
  return { cwd, call: (...args) => spawnSync(process.execPath, [bin, ...args], { cwd, env, encoding: "utf8", windowsHide: true }) };
}

test("builds an offline single-file fixture and identifies synthetic data", async (t) => {
  const { cwd, call } = await sandbox(t);
  const output = join(cwd, "nested", "my recap.html");
  const run = call("--fixture", "--tz", "Europe/Berlin", "--out", output);
  assert.equal(run.status, 0);
  assert.equal(run.stderr, "");
  assert.equal(run.stdout, "Dev Wrapped viewer written.\n");
  if (process.platform !== "win32") assert.equal((await stat(output)).mode & 0o777, 0o600);
  const html = await readFile(output, "utf8");
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /data:image\/svg\+xml;base64,/);
  assert.match(html, /data:font\/ttf;base64,/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /Sample report/);
  assert.doesNotMatch(html, /<(?:link|script)\b[^>]*(?:href|src)=|<(?:img)\b[^>]*src="(?:https?:|\/)/i);
  const json = call("--fixture", "--tz", "Europe/Berlin", "--json");
  assert.equal(json.status, 0);
  assert.equal(json.stderr, "");
  const report = JSON.parse(json.stdout);
  assert.equal(report.source, "fixture");
  assert.equal(report.window.timeZone, "Europe/Berlin");
  assert.equal(report.sources.claudeCode.partial, true);
  assert.equal(Object.values(report.sources).filter(({ status }) => status === "available").length, 4);
  assert.deepEqual(JSON.parse(/<script type="application\/json" id="report-data">(.*?)<\/script>/s.exec(html)[1]), report);
});

test("skips missing local tools and GitHub auth without failing the CLI", async (t) => {
  const { call } = await sandbox(t);
  const run = call("--json");
  assert.equal(run.status, 0);
  assert.equal(run.stderr, "");
  assert.deepEqual(Object.values(JSON.parse(run.stdout).sources).map(({ status }) => status), Array(4).fill("missing"));
  const disabled = call("--no-github", "--json");
  assert.equal(disabled.status, 0);
  assert.equal(JSON.parse(disabled.stdout).sources.github.status, "disabled");
});

test("redacts live local data and keeps CLI failure messages free of input values", async (t) => {
  const { cwd, call } = await sandbox(t);
  const repo = "synthetic-private-repo-marker";
  const credential = ["secret", "local-credential-marker"].join("-");
  const prompt = "chat-body-that-must-never-appear";
  const source = join(cwd, ".claude", "projects", repo, "transcript.jsonl");
  const timestamp = new Date().toISOString();
  await mkdir(dirname(source), { recursive: true });
  await writeFile(source, [
    { timestamp, type: "user", uuid: "one", cwd, message: { content: `${prompt} ${credential} ${repo}`, source } },
    { timestamp, type: "assistant", message: { id: "two", model: credential, usage: { output_tokens: 42, cache_read_input_tokens: 806914 }, content: [{ type: "tool_use", name: repo, input: { source, credential } }] } },
    null,
  ].map((row) => row === null ? `{"type":"user", broken ${credential}` : JSON.stringify(row)).join("\n"));
  const live = call("--no-github", "--json");
  assert.equal(live.status, 0);
  assert.equal(live.stderr, "");
  const { claudeCode } = JSON.parse(live.stdout).sources;
  assert.equal(claudeCode.status, "available");
  assert.equal(claudeCode.partial, true);
  assert.equal(claudeCode.prompts, 1);
  assert.equal(claudeCode.outputTokens, 42);
  const result = call("--no-github");
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  const html = await readFile(join(cwd, "dev-wrapped.html"), "utf8");
  const blocked = join(cwd, `${repo}.blocked`);
  await writeFile(blocked, "synthetic blocker");
  const badPath = call("--fixture", "--out", join(blocked, credential));
  const badArg = call("--fixture", prompt);
  const badZone = call("--fixture", "--tz", repo);
  for (const [error, status] of [[badPath, 1], [badArg, 2], [badZone, 2]]) {
    assert.equal(error.status, status);
    assert.equal(error.stdout, "");
    assert(error.stderr.length > 0);
  }
  for (const privateValue of [cwd, repo, credential, prompt, source]) {
    for (const publicValue of [live.stdout, html, result.stdout, badPath.stderr, badArg.stderr, badZone.stderr]) {
      assert(!publicValue.includes(privateValue));
    }
  }
});
