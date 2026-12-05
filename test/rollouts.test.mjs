import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { zstdCompressSync } from "node:zlib";
import { calendarFor } from "../src/calendar.mjs";
import { collect as collectClaude } from "../src/collectors/claude-code.mjs";
import { collect as collectCodex } from "../src/collectors/codex.mjs";

const window = { from: "2025-01-01", to: "2025-01-31", timeZone: "UTC" };
const when = (day, time = "12:00:00") => `${day}T${time}Z`;

async function context(t) {
  const home = await mkdtemp(join(tmpdir(), "dev-wrapped-tests-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  return { home, env: {}, window, calendar: calendarFor(window.timeZone) };
}

async function save(home, name, rows) {
  const file = join(home, ...name.split("/"));
  await mkdir(dirname(file), { recursive: true });
  const log = rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
  await writeFile(file, file.endsWith(".zst") ? zstdCompressSync(log) : log);
}

const CACHED_INPUT = 193_000;

function claudeRow(day, type, uuid, message, metadata = {}) {
  return { timestamp: when(day), type, uuid, message, ...metadata };
}

function claudeAssistant(day, id, output, tool = null) {
  return claudeRow(day, "assistant", `snapshot-${id}-${output}`, {
    id, model: "claude-3-7-sonnet-20250219",
    usage: { output_tokens: output, input_tokens: 500, cache_read_input_tokens: CACHED_INPUT, cache_creation_input_tokens: 80_000 },
    content: tool ? [{ type: "tool_use", ...tool }] : [],
  });
}

test("Claude counts unique output snapshots and subagent work only within the window", async (t) => {
  const opts = await context(t);
  const human = claudeRow("2025-01-01", "user", "human", { content: "synthetic prompt" }, { cwd: opts.home });
  const edit = { id: "tool-one", name: "Edit", input: { file_path: opts.home } };
  await save(opts.home, ".claude/projects/synthetic/session-one.jsonl", [
    claudeAssistant("2024-12-31", "before", 1000), human, human,
    claudeRow("2025-01-01", "user", "injected", { content: "task text" }, { isMeta: true }),
    claudeRow("2025-01-01", "user", "result", { content: [{ type: "tool_result", content: "synthetic result" }] }),
    claudeAssistant("2025-01-01", "response", 2, edit),
    claudeAssistant("2025-01-01", "response", 12, edit),
    claudeAssistant("2025-02-01", "after", 9999),
  ]);
  await save(opts.home, ".claude/projects/synthetic/session-one/subagents/agent-one.jsonl", [
    claudeRow("2025-01-01", "user", "child-prompt", { content: "synthetic subagent task" }),
    claudeAssistant("2025-01-01", "child-response", 6, { id: "child-tool", name: "Read" }),
  ]);
  const row = await collectClaude(opts);
  assert.equal(row.status, "available");
  assert.equal(row.partial, false);
  assert.equal(row.prompts, 1);
  assert.equal(row.sessions, 1);
  assert.equal(row.fileEdits, 1);
  assert.equal(row.toolCalls, 2);
  assert.equal(row.outputTokens, 18);
  assert.deepEqual(row.models, [{ name: "Claude Sonnet", share: 1 }]);
  assert.deepEqual(row.daily, { "2025-01-01": 1 });
  assert(!JSON.stringify(row).includes(opts.home));
});

const envelope = (day, type, payload, time) => ({ timestamp: when(day, time), type, payload });
const meta = (day, id, extra = {}) => envelope(day, "session_meta", { id, source: "cli", ...extra });
const event = (day, type, data = {}, time) => envelope(day, "event_msg", { type, ...data }, time);
const usage = (day, output, step = output, context = 950_000) => event(day, "token_count", {
  info: {
    total_token_usage: { output_tokens: output, total_tokens: context, input_tokens: context, cached_input_tokens: CACHED_INPUT, reasoning_output_tokens: output },
    last_token_usage: { output_tokens: step },
  },
});
const call = (day, id) => envelope(day, "response_item", { type: "function_call", name: "exec_command", call_id: id, arguments: "private source text" });
function turn(day, turnId, text, output, step, tool = false) {
  return [
    event(day, "task_started", { turn_id: turnId }),
    event(day, "user_message", { message: text }),
    event(day, "item_completed", { item: { type: "UserMessage", id: "item-0", content: [{ type: "input_text", text }] } }),
    envelope(day, "turn_context", { model: "gpt-5.1-codex", turn_id: turnId }),
    ...(tool ? [call(day, "call-one")] : []),
    usage(day, output, step),
    event(day, "task_complete"),
  ];
}

test("Codex filters output deltas by local date and deduplicates fork replay and archived copies", async (t) => {
  const opts = await context(t);
  const before = "2024-12-31";
  const today = "2025-01-03";
  const later = "2025-01-31";
  const root = [meta(before, "parent"), ...turn(before, "pre", "starting", 100, 100)];
  const inRange = turn(today, "main", "parent prompt", 140, 40, true);
  const parent = [...root, ...inRange, ...turn("2025-02-01", "post", "later prompt", 900, 760, true)];
  const replay = [...root, ...inRange].map((row) => ({ ...row, timestamp: when(later) }));
  const fork = [meta(later, "fork", { forked_from_id: "parent" }), ...replay, ...turn(later, "child", "branch prompt", 169, 29, true), usage(later, 169, 29)];
  const reset = [meta(later, "reset"), ...replay, ...turn(later, "new-counter", "new branch prompt", 151, 151)];
  await Promise.all([
    save(opts.home, ".codex/sessions/2025/rollout-parent.jsonl", parent),
    save(opts.home, ".codex/archived_sessions/rollout-parent.jsonl.zst", parent),
    save(opts.home, ".codex/sessions/2025/rollout-fork.jsonl", fork),
    save(opts.home, ".codex/sessions/2025/rollout-reset.jsonl", reset),
  ]);
  const row = await collectCodex(opts);
  assert.equal(row.status, "available");
  assert.equal(row.partial, false);
  assert.equal(row.prompts, 3);
  assert.equal(row.sessions, 3);
  assert.equal(row.shellCommands, 2);
  assert.equal(row.outputTokens, 40 + 29 + 151);
  assert.deepEqual(row.daily, { [today]: 1, [later]: 2 });
  assert.deepEqual(row.models, [{ name: "GPT-5 Codex", share: 1 }]);
  assert(!JSON.stringify(row).includes("private source text"));
});

test("Codex counts work on referenced forks and marks ambiguous inline copies partial", async (t) => {
  const opts = await context(t);
  await Promise.all([
    save(opts.home, ".codex/sessions/rollout-ref.jsonl", [
      meta("2025-01-11", "ref", { forked_from_id: "older", history_base: { parent: "older" } }),
      ...turn("2025-01-11", "ref-own", "new work", 112, 12),
    ]),
    save(opts.home, ".codex/sessions/rollout-orphan.jsonl", [
      meta("2025-01-13", "orphan", { forked_from_id: "missing" }),
      ...turn("2025-01-13", "unknown", "unknown ancestry", 17, 17),
    ]),
  ]);
  const row = await collectCodex(opts);
  assert.equal(row.status, "available");
  assert.equal(row.partial, true);
  assert.equal(row.outputTokens, 12);
  assert.equal(row.prompts, 1);
  assert.deepEqual(row.daily, { "2025-01-11": 1 });
});
