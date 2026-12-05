import { hash } from "node:crypto";
import { join } from "node:path";
import { addDays, coverageFor, createActivity, observedRange, timestamp } from "../calendar.mjs";
import { jsonLines, mapPool, readDir } from "../io.mjs";
import { counts, increment, isCount, longerSession, longestSession, shares } from "../metrics.mjs";

const ROLLOUT = /^rollout-.+\.jsonl(?:\.zst)?$/;
const CALL_TYPES = new Set(["function_call", "custom_tool_call", "local_shell_call"]);
const SHELL = new Set(["exec_command", "shell_command", "shell", "local_shell", "container.exec"]);
const BUILT_INS = new Map([["apply_patch", "File edits"], ["view_image", "View images"], ["web_search", "Web search"], ["spawn_agent", "Subagents"], ["wait_agent", "Subagents"], ["update_plan", "Plan updates"]]);
const NOT_TYPED = /^<(?:heartbeat|codex_delegation|realtime_delegation|send_user_message|subagent_notification|environment_context)(?:[\s>]|$)/i;
const AUTOMATION = new Set(["automation", "agent_created_thread", "subagent", "guardian_review", "realtime_voice", "voice_chat", "chatgpt_handoff"]);
const LINE_TYPES = ["session_meta", "event_msg", "turn_context", ...CALL_TYPES].map((type) => Buffer.from(`"${type}"`));

export const CODEX_MODELS = ["GPT-5", "GPT-5 Codex", "GPT-6", "GPT-6 Codex", "GPT-4", "OpenAI o-series", "Other models"];
export const CODEX_TOOLS = ["Shell commands", "MCP tools", ...new Set(BUILT_INS.values()), "Other tools"];

function modelName(value) {
  if (typeof value !== "string") return "Other models";
  const match = /^gpt-([456])(?:[.][0-9]+)?(?:-[a-z0-9-]+)?$/i.exec(value);
  if (match) {
    const family = `GPT-${match[1]}${match[1] !== "4" && /(?:^|-)codex(?:-|$)/i.test(value) ? " Codex" : ""}`;
    return family;
  }
  if (/^o[134](?:-[a-z0-9-]+)?$/.test(value)) return "OpenAI o-series";
  return "Other models";
}

function toolName(name, namespace, type) {
  if (type === "local_shell_call" || SHELL.has(name)) return "Shell commands";
  if (typeof namespace === "string" && namespace.startsWith("mcp__")) return "MCP tools";
  return BUILT_INS.get(name) ?? "Other tools";
}

function execTool(item) {
  switch (item.type) {
    case "CommandExecution": return "Shell commands";
    case "FileChange": return "File edits";
    case "McpToolCall":
    case "DynamicToolCall": return "MCP tools";
    case "WebSearch": return "Web search";
    case "ImageView":
    case "ViewImage": return "View images";
    default: return "Other tools";
  }
}

async function walk(dir, found) {
  let entries;
  try {
    entries = await readDir(dir);
  } catch {
    found.partial = true;
    return;
  }
  for (const entry of entries) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) await walk(file, found);
    if (entry.isFile() && ROLLOUT.test(entry.name)) found.files.push(file);
  }
}

function prompt(content, at, turn, id, legacy, attachments) {
  const text = typeof content === "string" ? content.trim() : Array.isArray(content)
    ? content.map((part) => typeof part?.text === "string" ? part.text : "").join("\n").trim() : "";
  if (NOT_TYPED.test(text) || (!text && !attachments && !content?.some?.((part) => /image|file/i.test(part?.type)))) return null;
  // The digest only matches duplicate log records in memory.
  return { kind: "prompt", at, turn, id, digest: hash("sha256", text), legacy };
}

function readEvent(record, at, turn) {
  const payload = record.payload;
  if (!payload || typeof payload !== "object") return null;
  const eventTurn = payload.turn_id ?? turn;
  if (record.type === "turn_context" && payload.model) return { kind: "model", at, turn: eventTurn, name: modelName(payload.model) };
  if (record.type === "response_item" && CALL_TYPES.has(payload.type)) {
    if (payload.type === "custom_tool_call" && payload.name === "exec") return null;
    return { kind: "call", at, turn, id: payload.call_id ?? payload.id, name: toolName(payload.name, payload.namespace, payload.type) };
  }
  if (record.type !== "event_msg") return null;
  switch (payload.type) {
    case "task_started":
    case "turn_started": return { kind: "start", at, turn: payload.turn_id };
    case "task_complete":
    case "turn_completed": return { kind: "end", at, turn: eventTurn };
    case "user_message": return prompt(payload.message, at, eventTurn, payload.id, true, payload.images?.length || payload.local_images?.length);
    case "item_completed": {
      const item = payload.item;
      if (item?.type === "UserMessage") return prompt(item.content, at, eventTurn, item.id, false);
      if (typeof item?.id === "string" && item.id.startsWith("exec-")) {
        return { kind: "call", at, turn: eventTurn, id: item.id, name: execTool(item) };
      }
      return null;
    }
    case "token_count": {
      const total = payload.info?.total_token_usage;
      const step = payload.info?.last_token_usage?.output_tokens;
      if (!isCount(total?.output_tokens)) return null;
      return { kind: "usage", at, turn, output: total.output_tokens, step: isCount(step) ? step : null, context: total.total_tokens };
    }
    default: return null;
  }
}

async function scan(file) {
  const events = [];
  let meta;
  let turn;
  let inlineHistory = false;
  let incomplete = false;
  let first = Infinity;
  let last = -Infinity;
  try {
    for await (const record of jsonLines(file, (line) => LINE_TYPES.some((type) => line.includes(type)))) {
      if (!record) {
        incomplete = true;
        continue;
      }
      const at = timestamp(record.timestamp);
      if (!Number.isFinite(at)) continue;
      if (record.type === "session_meta") {
        if (meta) {
          const inherited = record.payload?.id;
          if (typeof inherited === "string" && inherited !== meta.id) {
            inlineHistory = true;
            meta.fork ??= inherited;
          }
          continue;
        }
        const payload = record.payload;
        if (typeof payload?.id !== "string") continue;
        meta = {
          id: payload.id,
          fork: payload.forked_from_id,
          referenced: Boolean(payload.history_base),
          parent: payload.parent_thread_id ?? payload.source?.subagent?.thread_spawn?.parent_thread_id,
          interactive: (payload.source === "cli" || payload.source === "vscode") && !AUTOMATION.has(payload.thread_source) && !["Claude Code", "botex"].includes(payload.originator),
        };
        first = timestamp(payload.timestamp);
        if (!Number.isFinite(first)) first = at;
      } else if (meta) {
        const event = readEvent(record, at, turn);
        if (!event) continue;
        if (event.kind === "start") turn = event.turn;
        if (event.kind === "end") turn = undefined;
        events.push(event);
        last = Math.max(last, at);
      }
    }
  } catch {
    incomplete = true;
  }
  return meta ? { ...meta, events, first, last, inlineHistory, incomplete } : null;
}

function fingerprint(event) {
  return JSON.stringify([event.kind, event.turn, event.id, event.digest, event.name, event.output, event.step, event.context]);
}

function localHistory(rollout, all) {
  if (!rollout.fork || (rollout.referenced && !rollout.inlineHistory)) return { events: rollout.events, baseline: null };
  const ancestor = all.get(rollout.fork);
  if (!ancestor) return { events: [], baseline: null, ambiguous: true };

  const turns = new Set();
  const replay = new Set();
  const visited = new Set([rollout.id]);
  let parent = ancestor;
  while (parent && !visited.has(parent.id)) {
    visited.add(parent.id);
    for (const event of parent.events) {
      if (event.turn) turns.add(event.turn);
      replay.add(fingerprint(event));
    }
    parent = all.get(parent.fork);
  }

  let baseline = null;
  let split = 0;
  while (split < rollout.events.length) {
    const event = rollout.events[split];
    const inherited = (event.turn && turns.has(event.turn)) || replay.has(fingerprint(event));
    if (!inherited) break;
    if (event.kind === "usage") baseline = event.output;
    split++;
  }
  return { events: rollout.events.slice(split), baseline };
}

function distinctPrompts(events) {
  const modern = new Map();
  const legacy = [];
  for (const event of events) {
    if (event.kind !== "prompt") continue;
    if (event.legacy) legacy.push(event);
    else {
      const key = event.id == null ? `at:${event.at}:${event.digest}` : JSON.stringify([event.turn, event.id]);
      if (!modern.has(key)) modern.set(key, event);
    }
  }
  const byDigest = new Map();
  for (const event of modern.values()) {
    if (!byDigest.has(event.digest)) byDigest.set(event.digest, []);
    byDigest.get(event.digest).push(event);
  }
  const matched = new Set();
  return [...modern.values(), ...legacy.filter((event) => {
    const mirror = byDigest.get(event.digest)?.find((candidate) => !matched.has(candidate)
      && (!candidate.turn || !event.turn || candidate.turn === event.turn) && Math.abs(candidate.at - event.at) <= 2_000);
    if (mirror) matched.add(mirror);
    return !mirror;
  })];
}

function ownUsage(history, rollout, start, inside) {
  const hasUnknownPrefix = rollout.referenced || rollout.first < start;
  let previous = history.baseline;
  let fromReplay = previous !== null;
  let output = null;
  let incomplete = false;
  for (const event of history.events) {
    if (event.kind !== "usage") continue;
    let amount;
    if (previous === null) {
      amount = hasUnknownPrefix ? event.step : event.output;
    } else if (fromReplay && event.output !== previous && event.step === event.output) {
      amount = event.step;
    } else if (event.output >= previous) {
      amount = event.output - previous;
    } else {
      // A fork can start a fresh counter after replaying the parent's snapshots.
      amount = fromReplay ? event.step ?? event.output : event.step === event.output ? event.step : null;
    }
    previous = event.output;
    fromReplay = false;
    if (!inside(event)) continue;
    if (amount === null) incomplete = true;
    else output = (output ?? 0) + amount;
  }
  return { output, incomplete };
}

export async function collect({ window, calendar, home, env }) {
  const root = env.CODEX_HOME || join(home, ".codex");
  const found = { files: [], partial: false };
  await walk(join(root, "sessions"), found);
  await walk(join(root, "archived_sessions"), found);
  if (!found.files.length) return { status: found.partial ? "unavailable" : "missing" };
  const scanned = await mapPool(found.files, 4, scan);
  const all = new Map();
  for (const rollout of scanned) {
    if (!rollout) continue;
    const current = all.get(rollout.id);
    if (!current || rollout.last > current.last || (rollout.last === current.last && rollout.events.length > current.events.length)) all.set(rollout.id, rollout);
  }

  const histories = new Map([...all].map(([id, rollout]) => [id, localHistory(rollout, all)]));
  const interactive = new Map();
  for (const [id, rollout] of all) {
    if (!rollout.interactive || rollout.parent) continue;
    const prompts = distinctPrompts(histories.get(id).events);
    if (prompts.length) interactive.set(id, prompts);
  }
  function linkedToInteractive(rollout) {
    const seen = new Set([rollout.id]);
    let parent = rollout.parent;
    while (parent && !seen.has(parent)) {
      if (interactive.has(parent)) return true;
      seen.add(parent);
      parent = all.get(parent)?.parent;
    }
    return false;
  }

  const activity = createActivity(window, calendar);
  const start = calendar.start(window.from);
  const end = calendar.start(addDays(window.to, 1));
  const inRange = ({ at }) => at >= start && at < end;
  const calls = new Map();
  const models = new Map();
  const modelTurns = new Set();
  let incomplete = found.partial || scanned.some((result) => !result);
  let first = Infinity;
  let last = -Infinity;
  let outputTokens = null;
  let sessions = 0;
  let prompts = 0;
  let longest = null;
  for (const [id, rollout] of all) {
    const history = histories.get(id);
    const ownPrompts = interactive.get(id);
    incomplete ||= Boolean(history.ambiguous || rollout.incomplete);
    if (!ownPrompts && !linkedToInteractive(rollout)) continue;
    const inside = history.events.filter(inRange);
    first = Math.min(first, rollout.first);
    for (const event of history.events) last = Math.max(last, event.at);
    if (!inside.length) continue;

    if (ownPrompts) {
      const at = ownPrompts.filter(inRange).map((event) => event.at);
      sessions++;
      prompts += at.length;
      for (const stamp of at) activity.add(stamp);
      longest = longerSession(longest, longestSession(inside.map((event) => event.at), at));
    }
    const usage = ownUsage(history, rollout, start, inRange);
    if (usage.output !== null) outputTokens = (outputTokens ?? 0) + usage.output;
    incomplete ||= usage.incomplete;
    for (const [index, event] of inside.entries()) {
      if (event.kind === "call") calls.set(event.id == null ? `${id}:${index}` : JSON.stringify([id, event.turn, event.id]), event.name);
      if (event.kind === "model") {
        const key = JSON.stringify([id, event.turn ?? index]);
        if (modelTurns.has(key)) continue;
        modelTurns.add(key);
        increment(models, event.name);
      }
    }
  }
  if (!Number.isFinite(last)) return { status: "unavailable" };

  const tools = new Map();
  for (const name of calls.values()) increment(tools, name);
  return {
    status: "available",
    ...coverageFor(window, observedRange(calendar, first, last), incomplete),
    ...activity.data(),
    sessions,
    prompts,
    outputTokens,
    toolCalls: calls.size,
    fileEdits: tools.get("File edits") ?? 0,
    shellCommands: tools.get("Shell commands") ?? 0,
    longestSession: longest,
    models: shares(models),
    tools: counts(tools),
  };
}
