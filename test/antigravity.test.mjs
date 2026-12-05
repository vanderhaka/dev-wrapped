import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { calendarFor } from "../src/calendar.mjs";
import { collect } from "../src/collectors/antigravity.mjs";

const FAKE_SQLITE = String.raw`#!/usr/bin/env node
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const args = process.argv.slice(2);
if (args[0] === "-version") process.exit(0);
assert.ok(args.includes("-readonly"));
assert.ok(args.includes("-init"));
assert.match(args.at(-1), /PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;/);
const file = args.at(-2).startsWith("file:") ? fileURLToPath(args.at(-2)) : args.at(-2);
const name = path.basename(file);
const root = name === "conversation_summaries.db" ? path.basename(path.dirname(file)) : path.basename(path.dirname(path.dirname(file)));
const rows = JSON.parse(fs.readFileSync(process.env.WRAPPED_TEST_SQLITE, "utf8"))[root + "/" + name];
if (rows === undefined) {
  console.error("private synthetic engine error", file);
  process.exit(1);
}
process.stdout.write(rows);
`;

function varint(value) {
  const bytes = [];
  while (value > 127) {
    bytes.push((value % 128) + 128);
    value = Math.floor(value / 128);
  }
  return Buffer.from([...bytes, value]);
}

function number(field, value) {
  return Buffer.concat([varint(field * 8), varint(value)]);
}

function blob(field, ...payload) {
  const bytes = Buffer.concat(payload.map((part) => Buffer.from(part)));
  return Buffer.concat([varint(field * 8 + 2), varint(bytes.length), bytes]);
}

function step(type, stamp, { tool, response } = {}) {
  const metadata = [blob(1, number(1, Date.parse(stamp) / 1000)), blob(30, "private synthetic prompt")];
  if (tool) metadata.push(blob(4, blob(2, tool)));
  if (response) metadata.push(blob(9, blob(7, response)));
  return `s|${type}|${Buffer.concat(metadata).toString("hex")}`;
}

function generation(response, output, model, failed = false) {
  const usage = blob(4, number(2, 420_000), number(3, output), number(5, 410_000), blob(7, response));
  const fields = [blob(1, usage, blob(21, model))];
  if (failed) fields.push(number(5, 1));
  return `g|${Buffer.concat(fields).toString("hex")}`;
}

const conversation = (steps, generations = []) => ["m|", ...steps, "ready", ...generations, ""].join("\n");
const calendar = calendarFor("UTC");
const window = { from: "2025-01-01", to: "2025-12-31" };

async function fakeAntigravity(t) {
  const home = await mkdtemp(join(tmpdir(), "dev-wrapped-agy-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const bin = join(home, "bin");
  const input = join(home, "sqlite-fixture.json");
  await mkdir(bin);
  return {
    home,
    env: { PATH: bin },
    async install(rows) {
      await writeFile(join(bin, "sqlite3"), FAKE_SQLITE, { mode: 0o700 });
      await writeFile(input, JSON.stringify(rows));
      return { PATH: [bin, dirname(process.execPath)].join(delimiter), WRAPPED_TEST_SQLITE: input };
    },
    async file(path, content = "") {
      const file = join(home, ".gemini", path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content);
      return file;
    },
  };
}

test("Antigravity counts dated output only, keeps names private and excludes synthetic prompts", { skip: process.platform === "win32" }, async (t) => {
  const fixture = await fakeAntigravity(t);
  const main = "private-fixture-ide-id";
  const interactive = "00000000-0000-0000-0000-000000000001";
  const child = "00000000-0000-0000-0000-000000000002";
  const headless = "00000000-0000-0000-0000-000000000003";
  await fixture.file(`antigravity/conversations/${main}.db`);
  const duplicate = await fixture.file(`antigravity-ide/conversations/${main}.db`);
  await utimes(duplicate, 1, 1);
  for (const id of [interactive, child, headless]) await fixture.file(`antigravity-cli/conversations/${id}.db`);
  await fixture.file("antigravity-cli/conversation_summaries.db");
  await fixture.file("antigravity-cli/log/interactive", `Forwarding user message to conversation ${interactive}`);
  await fixture.file("antigravity-cli/log/headless", `Print mode: starting\nForwarding user message to conversation ${headless}`);
  for (const root of ["antigravity", "antigravity-backup"]) {
    await fixture.file(`${root}/brain/${main}/private-file.metadata.json`, JSON.stringify({
      artifactType: "ARTIFACT_TYPE_IMPLEMENTATION_PLAN", updatedAt: "2025-01-01T12:15:00Z",
      title: "private synthetic artifact title",
    }));
  }
  const env = await fixture.install({
    [`antigravity/${main}.db`]: conversation([
      step(2, "2024-12-31T23:59:00Z", { response: "response-before" }),
      step(14, "2025-01-01T12:00:00Z"),
      step(2, "2025-01-01T12:12:00Z", { tool: "private-fixture-tool", response: "response-good" }),
      step(2, "2025-01-01T12:20:00Z", { response: "response-failed" }),
      step(2, "2026-01-01T00:00:00Z", { response: "response-after" }),
    ], [
      generation("response-before", 600, "Gemini Flash"),
      generation("response-good", 20, "Gemini 3 Pro (High)"),
      generation("response-good", 20, "Gemini 3 Pro (High)"),
      generation("response-failed", 200, "Gemini Ultra", true),
      generation("response-after", 700, "Gemini Flash"),
      generation("response-missing", 900, "private-fixture-model"),
    ]),
    [`antigravity-ide/${main}.db`]: conversation([step(14, "2025-05-01T00:00:00Z")]),
    "antigravity-cli/conversation_summaries.db": `${child}|${interactive}\n`,
    [`antigravity-cli/${interactive}.db`]: conversation([
      step(14, "2025-01-02T10:00:00Z", { tool: "run_command" }),
    ]),
    [`antigravity-cli/${child}.db`]: conversation([
      step(14, "2025-01-02T10:12:00Z", { tool: "mcp_private-fixture", response: "response-child" }),
    ], [generation("response-child", 7, "private-fixture-model")]),
    [`antigravity-cli/${headless}.db`]: conversation([step(14, "2025-05-01T00:00:00Z")]),
  });

  const result = await collect({ home: fixture.home, env, window, calendar });
  assert.equal(result.status, "available");
  assert.deepEqual(result.coverage, window);
  assert.equal(result.partial, true);
  assert.equal(result.sessions, 2);
  assert.equal(result.prompts, 2);
  assert.equal(result.outputTokens, 27);
  assert.equal(result.toolCalls, 3);
  assert.equal(result.artifacts, 1);
  assert.deepEqual(result.daily, { "2025-01-01": 1, "2025-01-02": 1 });
  assert.deepEqual(result.longestSession, { minutes: 20, prompts: 1 });
  assert.deepEqual(result.models, [{ name: "Gemini Pro", share: 0.5 }, { name: "Other models", share: 0.5 }]);
  assert.deepEqual(result.tools.map(({ name }) => name), ["MCP tool", "Other tools", "Shell command"]);
  const published = JSON.stringify(result);
  for (const marker of ["private-fixture", "private synthetic", "response-good", interactive, fixture.home]) {
    assert.ok(!published.includes(marker));
  }
});

test("Antigravity skips absent logs and sqlite and reports unreadable databases safely", { skip: process.platform === "win32" }, async (t) => {
  const fixture = await fakeAntigravity(t);
  const context = { home: fixture.home, env: fixture.env, window, calendar };
  assert.deepEqual(await collect(context), { status: "missing" });
  await fixture.file("antigravity/conversations/private-synthetic-database.db");
  assert.deepEqual(await collect(context), { status: "missing" });
  const env = await fixture.install({});
  assert.deepEqual(await collect({ ...context, env }), { status: "unavailable" });
});

test("Antigravity leaves output unknown when no generation can be dated", { skip: process.platform === "win32" }, async (t) => {
  const fixture = await fakeAntigravity(t);
  await fixture.file("antigravity/conversations/private-synthetic-database.db");
  const env = await fixture.install({
    "antigravity/private-synthetic-database.db": conversation([
      step(14, "2025-08-11T11:00:00Z"),
    ], [generation("unknown-response", 40, "Gemini Flash")]),
  });
  const result = await collect({ home: fixture.home, env, window, calendar });
  assert.equal(result.status, "available");
  assert.equal(result.prompts, 1);
  assert.equal(result.outputTokens, null);
  assert.equal(result.partial, true);
  assert.deepEqual(result.coverage, { from: "2025-08-11", to: "2025-08-11" });
});
