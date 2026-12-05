import { join } from "node:path";
import { coverageFor, createActivity, inWindow, observedRange, timestamp } from "../calendar.mjs";
import { jsonLines, mapPool, readDir } from "../io.mjs";
import { counts, increment, isCount, longerSession, longestSession, shares, sum } from "../metrics.mjs";

const MESSAGE_TYPES = [Buffer.from('"user"'), Buffer.from('"assistant"')];
const BUILT_INS = new Set(["Bash", "Read", "Edit", "Write", "MultiEdit", "NotebookEdit", "Glob", "Grep", "WebFetch", "WebSearch", "Agent", "Skill", "TodoWrite", "AskUserQuestion", "TaskCreate", "TaskUpdate"]);
const SKIP_ENTRYPOINTS = new Set(["sdk", "sdk-ts", "sdk-py", "claude-code-action", "github-action", "automation"]);
const INJECTED = /^(?:\[Request interrupted|<(?:local-command-(?:stdout|stderr|caveat)|task-notification|system-reminder|user-prompt-submit-hook|hook-feedback|scheduled-task|teammate-message|command-args|command-output)[>\s])/i;

export const CLAUDE_MODELS = ["Claude Opus", "Claude Sonnet", "Claude Haiku", "Claude Fable", "Other models"];
export const CLAUDE_TOOLS = [...BUILT_INS, "MCP tools", "Other tools"];

function prompt(record) {
  if (record.isSidechain || record.isCompactSummary || record.isMeta || record.textNotTyped) return false;
  if (record.origin && record.origin.kind !== "human") return false;
  if (SKIP_ENTRYPOINTS.has(record.entrypoint)) return false;
  const content = record.message?.content;
  if (Array.isArray(content) && content.some((block) => block?.type === "tool_result")) return false;
  const raw = typeof content === "string" ? content : Array.isArray(content)
    ? content.filter((block) => block?.type === "text" && typeof block.text === "string").map((block) => block.text).join("\n")
    : "";
  const text = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  return text ? !INJECTED.test(text) : Array.isArray(content) && content.some((block) => block?.type === "image" || block?.type === "document");
}

function modelName(model) {
  const match = typeof model === "string" && /^(?:claude-(opus|sonnet|haiku|fable)-\d+(?:-\d+){0,2}|claude-\d+(?:-\d+)?-(opus|sonnet|haiku)(?:-\d{8})?)$/.exec(model);
  const family = match && (match[1] ?? match[2]);
  return CLAUDE_MODELS.find((label) => label.toLowerCase() === `claude ${family}`) ?? "Other models";
}

function toolName(name) {
  if (name === "Task") return "Agent";
  if (BUILT_INS.has(name)) return name;
  if (typeof name === "string" && name.startsWith("mcp__")) return "MCP tools";
  return "Other tools";
}

async function discover(root) {
  const files = [];
  let incomplete = false;
  for (const project of await readDir(root)) {
    if (!project.isDirectory()) continue;
    const folder = join(root, project.name);
    try {
      for (const entry of await readDir(folder)) {
        if (entry.isFile() && entry.name.endsWith(".jsonl")) {
          files.push({ file: join(folder, entry.name), sid: entry.name, children: join(folder, entry.name.slice(0, -6), "subagents") });
        }
      }
    } catch {
      incomplete = true;
    }
  }
  return { files, incomplete };
}

async function scan(unit, calendar, window) {
  const prompts = new Map();
  const usage = new Map();
  const calls = new Map();
  const events = [];
  let first = Infinity;
  let last = -Infinity;
  let interactive = false;
  let incomplete = false;

  async function read(file, subagent) {
    let index = 0;
    try {
      for await (const record of jsonLines(file, (line) => MESSAGE_TYPES.some((type) => line.includes(type)))) {
        if (!record) {
          incomplete = true;
          continue;
        }
        if (record.type !== "user" && record.type !== "assistant") continue;
        const at = timestamp(record.timestamp);
        if (!Number.isFinite(at)) continue;
        const message = record.message;
        if (!message || message.model === "<synthetic>") continue;
        first = Math.min(first, at);
        last = Math.max(last, at);
        const human = !subagent && record.type === "user" && prompt(record);
        interactive ||= human;
        if (!inWindow(window, calendar.day(at))) continue;
        index++;
        events.push(at);
        if (human) prompts.set(record.uuid ?? `${file}:${index}`, at);
        if (record.type !== "assistant") continue;

        const output = message.usage?.output_tokens;
        if (isCount(output)) {
          const key = message.id ?? record.uuid ?? `${file}:${index}`;
          // Streaming transcripts can contain several snapshots of one response.
          if (!usage.has(key) || usage.get(key).output < output) usage.set(key, { output, name: modelName(message.model) });
        }
        if (!Array.isArray(message.content)) continue;
        for (const [blockIndex, block] of message.content.entries()) {
          if (block?.type === "tool_use") calls.set(block.id ?? `${file}:${index}:${blockIndex}`, toolName(block.name));
        }
      }
    } catch {
      incomplete = true;
    }
  }

  await read(unit.file, false);
  if (interactive) {
    try {
      const children = await readDir(unit.children);
      for (const child of children) {
        if (child.isFile() && child.name.endsWith(".jsonl")) await read(join(unit.children, child.name), true);
      }
    } catch {
      incomplete = true;
    }
  }
  return { first, last, interactive, incomplete, events, prompts, usage, calls };
}

export async function collect({ window, calendar, home, env }) {
  const root = join(env.CLAUDE_CONFIG_DIR || join(home, ".claude"), "projects");
  const found = await discover(root);
  if (!found.files.length) return { status: found.incomplete ? "unavailable" : "missing" };
  const sessions = await mapPool(found.files, 4, (unit) => scan(unit, calendar, window));
  const promptOwners = new Map();
  const allUsage = new Map();
  const allCalls = new Map();
  const activeSessions = new Set();
  const activity = createActivity(window, calendar);
  let longest = null;
  let first = Infinity;
  let last = -Infinity;
  for (const [index, session] of sessions.entries()) {
    if (!session.interactive) continue;
    first = Math.min(first, session.first);
    last = Math.max(last, session.last);
    if (!session.events.length) continue;
    activeSessions.add(found.files[index].sid);
    const distinct = [];
    for (const [key, at] of session.prompts) {
      if (promptOwners.has(key)) continue;
      promptOwners.set(key, at);
      distinct.push(at);
      activity.add(at);
    }
    for (const [id, usage] of session.usage) {
      if (!allUsage.has(id) || allUsage.get(id).output < usage.output) allUsage.set(id, usage);
    }
    for (const [id, tool] of session.calls) allCalls.set(id, tool);
    longest = longerSession(longest, longestSession(session.events, distinct));
  }
  if (!Number.isFinite(first)) return { status: "unavailable" };

  const models = new Map();
  const tools = new Map();
  for (const { output, name } of allUsage.values()) increment(models, name, output);
  for (const name of allCalls.values()) increment(tools, name);
  return {
    status: "available",
    ...coverageFor(window, observedRange(calendar, first, last), found.incomplete || sessions.some((session) => session.incomplete)),
    ...activity.data(),
    sessions: activeSessions.size,
    prompts: promptOwners.size,
    toolCalls: allCalls.size,
    outputTokens: allUsage.size ? sum([...models.values()]) : null,
    fileEdits: sum(["Edit", "Write", "MultiEdit", "NotebookEdit"].map((name) => tools.get(name) ?? 0)),
    subagents: tools.get("Agent") ?? 0,
    mcpCalls: tools.get("MCP tools") ?? 0,
    models: shares(models),
    tools: counts(tools),
    longestSession: longest,
  };
}
