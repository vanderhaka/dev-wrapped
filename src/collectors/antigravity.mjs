import { execFile } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { coverageFor, createActivity, inWindow } from "../calendar.mjs";
import { mapPool, readDir } from "../io.mjs";
import { counts, increment, isCount, longerSession, shares } from "../metrics.mjs";

const run = promisify(execFile);
const IDE_ROOTS = ["antigravity", "antigravity-ide"];
const CLI_ROOT = "antigravity-cli";
const PROMPT = 14;
const SESSION_GAP = 30 * 60 * 1000;
const ARTIFACT_TYPES = new Set([
  "ARTIFACT_TYPE_IMPLEMENTATION_PLAN", "ARTIFACT_TYPE_TASK", "ARTIFACT_TYPE_WALKTHROUGH",
]);

const CONVERSATION_SQL = `
  SELECT 'm', hex(data) FROM trajectory_metadata_blob;
  SELECT 's', step_type, hex(metadata) FROM steps;
  SELECT 'ready';
  SELECT 'g', hex(data) FROM gen_metadata;
`;

const TOOL_NAMES = new Map([
  ["run_command", "Shell command"], ["command_status", "Shell command"],
  ["send_command_input", "Shell command"], ["terminal", "Shell command"],
  ["view_file", "File read"], ["view_file_outline", "File read"], ["view_code_item", "File read"],
  ["list_dir", "File search"], ["find_by_name", "File search"], ["grep_search", "File search"],
  ["write_to_file", "File edit"], ["replace_file_content", "File edit"],
  ["multi_replace_file_content", "File edit"], ["apply_patch", "File edit"],
  ["search_web", "Web search"], ["read_url_content", "Web search"],
  ["browser_subagent", "Browser action"], ["open_browser_url", "Browser action"],
  ["task_boundary", "Plan"], ["spawn_agent", "Subagent"],
]);
export const ANTIGRAVITY_TOOLS = Object.freeze([
  ...new Set(TOOL_NAMES.values()), "MCP tool", "Other tools",
]);
export const ANTIGRAVITY_MODELS = Object.freeze([
  "Gemini", "Gemini Flash", "Gemini Pro", "Gemini Ultra",
  "Claude Opus", "Claude Sonnet", "Claude Haiku", "GPT", "Other models",
]);

function toolLabel(name) {
  if (name.startsWith("mcp_")) return "MCP tool";
  return TOOL_NAMES.get(name) ?? "Other tools";
}

function modelLabel(name) {
  if (/^gemini\b/i.test(name)) {
    if (/\bflash\b/i.test(name)) return "Gemini Flash";
    if (/\bpro\b/i.test(name)) return "Gemini Pro";
    if (/\bultra\b/i.test(name)) return "Gemini Ultra";
    return "Gemini";
  }
  if (/^claude\b.*\bopus\b/i.test(name)) return "Claude Opus";
  if (/^claude\b.*\bsonnet\b/i.test(name)) return "Claude Sonnet";
  if (/^claude\b.*\bhaiku\b/i.test(name)) return "Claude Haiku";
  if (/^gpt\b/i.test(name)) return "GPT";
  return "Other models";
}

// This reads protobuf wire types used by the metadata columns. Length-delimited
// values remain byte slices until an allowlisted field needs to be interpreted.
function fields(buffer) {
  const result = [];
  let offset = 0;
  function varint() {
    let value = 0;
    for (let shift = 0; shift < 70; shift += 7) {
      const byte = buffer[offset++];
      if (byte === undefined) return NaN;
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    return NaN;
  }
  while (offset < buffer.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (!Number.isSafeInteger(field) || field < 1) break;
    if (wire === 0) {
      result.push([field, varint()]);
    } else if (wire === 1 || wire === 5) {
      offset += wire === 1 ? 8 : 4;
    } else if (wire === 2) {
      const length = varint();
      if (!Number.isSafeInteger(length) || length > buffer.length - offset) break;
      result.push([field, buffer.subarray(offset, offset + length)]);
      offset += length;
    } else {
      break;
    }
  }
  return result;
}

function get(buffer, ...path) {
  let value = buffer;
  for (const field of path) {
    if (!Buffer.isBuffer(value)) return undefined;
    value = fields(value).find(([number]) => number === field)?.[1];
  }
  return value;
}

const uint = (value) => isCount(value) ? value : null;
const asString = (value) => Buffer.isBuffer(value) && value.length > 0 ? value.toString("utf8") : null;

function stepTime(metadata) {
  const timestamp = get(metadata, 1);
  const seconds = uint(get(timestamp, 1));
  const nanos = uint(get(timestamp, 2)) ?? 0;
  if (seconds === null || nanos >= 1e9) return null;
  const ms = seconds * 1000 + Math.floor(nanos / 1e6);
  return Number.isFinite(new Date(ms).valueOf()) ? ms : null;
}

async function fileStat(file) {
  try {
    return await stat(file, { bigint: true });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function unchanged(before, after) {
  return before && after && before.ino === after.ino && before.size === after.size && before.mtimeNs === after.mtimeNs;
}

async function sqliteQuery(file, sql, env) {
  try {
    const { stdout } = await run("sqlite3", [
      "-batch", "-bail", "-noheader", "-init", devNull, "-readonly", file,
      `PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; ${sql}`,
    ], { env, windowsHide: true, timeout: 30_000, maxBuffer: 64 * 1024 * 1024 });
    return { stdout, partial: false };
  } catch (error) {
    return { stdout: error.stdout ?? "", partial: true };
  }
}

// A live WAL needs a consistent database-plus-WAL snapshot. SQLite can then
// recreate its shared-memory file in a private temporary directory.
async function readDatabase(file, sql, env) {
  const walFile = `${file}-wal`;
  const [base, wal] = await Promise.all([fileStat(file), fileStat(walFile)]);
  if (!base) return { stdout: "", partial: true };
  if (!(wal?.size > 0n)) {
    const result = await sqliteQuery(`${pathToFileURL(file).href}?immutable=1`, sql, env);
    const [baseAfter, walAfter] = await Promise.all([fileStat(file), fileStat(walFile)]);
    if (!unchanged(base, baseAfter) || walAfter?.size > 0n) return { stdout: "", partial: true };
    return result;
  }

  const dir = await mkdtemp(join(tmpdir(), "dev-wrapped-sqlite-"));
  try {
    const copy = join(dir, "snapshot.db");
    await Promise.all([copyFile(file, copy), copyFile(walFile, `${copy}-wal`)]);
    const [baseAfter, walAfter] = await Promise.all([fileStat(file), fileStat(walFile)]);
    if (!unchanged(base, baseAfter) || !unchanged(wal, walAfter)) return { stdout: "", partial: true };
    return await sqliteQuery(copy, sql, env);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function conversationFrom({ stdout, partial }) {
  const steps = [];
  const generations = new Map();
  const responseTimes = new Map();
  let ready = false;
  let subagent = false;
  for (const line of stdout.split(/\r?\n/)) {
    const [kind, first, second] = line.split("|");
    if (kind === "ready") {
      ready = true;
    } else if (kind === "m") {
      subagent ||= fields(Buffer.from(first ?? "", "hex")).some(([field]) => field === 4);
    } else if (kind === "s") {
      const metadata = Buffer.from(second ?? "", "hex");
      const time = stepTime(metadata);
      if (time === null) {
        partial = true;
        continue;
      }
      const tool = asString(get(metadata, 4, 2));
      const response = asString(get(metadata, 9, 7));
      steps.push({ time, prompt: Number(first) === PROMPT, tool: tool === null ? null : toolLabel(tool) });
      if (response) responseTimes.set(response, Math.min(time, responseTimes.get(response) ?? time));
    } else if (kind === "g") {
      const generation = Buffer.from(first ?? "", "hex");
      if (get(generation, 5) !== undefined || get(generation, 1, 17, 3) !== undefined) continue;
      const response = asString(get(generation, 1, 4, 7));
      const output = uint(get(generation, 1, 4, 3));
      const model = asString(get(generation, 1, 21));
      if (output === null && model === null) continue;
      if (!response || !responseTimes.has(response)) {
        partial = true;
        continue;
      }
      const prior = generations.get(response);
      generations.set(response, {
        time: responseTimes.get(response),
        output: output ?? prior?.output ?? null,
        model: model === null ? prior?.model ?? null : modelLabel(model),
      });
    }
  }
  if (!ready) return null;
  return { steps: steps.sort((a, b) => a.time - b.time), generations, subagent, partial };
}

async function cliSessions(root, env) {
  const logs = join(root, "log");
  const interactive = new Set();
  const headless = new Set();
  let partial = false;
  for (const entry of await readDir(logs)) {
    if (!entry.isFile()) continue;
    try {
      const log = await readFile(join(logs, entry.name), "utf8");
      const target = log.includes("Print mode: starting") ? headless : interactive;
      for (const match of log.matchAll(/Forwarding user message to conversation ([a-f0-9-]{36})/gi)) {
        target.add(match[1].toLowerCase());
      }
    } catch {
      partial = true;
    }
  }

  const included = new Set(interactive);
  const summary = join(root, "conversation_summaries.db");
  if (interactive.size && await fileStat(summary)) {
    const result = await readDatabase(
      summary, "SELECT conversation_id, parent_conversation_id FROM conversation_summaries WHERE parent_conversation_id != '';", env,
    );
    partial ||= result.partial;
    const children = new Map();
    for (const line of result.stdout.split(/\r?\n/)) {
      const [child, parent] = line.toLowerCase().split("|");
      if (!child || !parent) continue;
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(child);
    }
    for (const id of included) {
      for (const child of children.get(id) ?? []) included.add(child);
    }
  }
  return { interactive, included, headless, partial };
}

async function discover(gemini, env) {
  const groups = new Map();
  let files = 0;
  let partial = false;
  for (const root of [...IDE_ROOTS, CLI_ROOT]) {
    const dir = join(gemini, root, "conversations");
    let entries;
    try {
      entries = (await readDir(dir)).filter((entry) => entry.isFile() && entry.name.endsWith(".db"));
    } catch {
      partial = true;
      continue;
    }
    files += entries.length;
    let cli = null;
    if (root === CLI_ROOT && entries.length > 0) {
      try {
        cli = await cliSessions(join(gemini, root), env);
        partial ||= cli.partial;
      } catch {
        partial = true;
        continue;
      }
    }
    for (const entry of entries) {
      const id = basename(entry.name, ".db").toLowerCase();
      if (cli && !cli.included.has(id)) {
        partial ||= !cli.headless.has(id);
        continue;
      }
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push({ file: join(dir, entry.name), child: cli && !cli.interactive.has(id) });
    }
  }
  return { groups, files, partial };
}

async function readConversation(copies, env) {
  const candidates = [];
  let partial = false;
  for (const copy of copies) {
    try {
      const [base, wal] = await Promise.all([fileStat(copy.file), fileStat(`${copy.file}-wal`)]);
      if (!base) {
        partial = true;
        continue;
      }
      const modified = wal && wal.mtimeNs > base.mtimeNs ? wal.mtimeNs : base.mtimeNs;
      candidates.push({ ...copy, modified });
    } catch {
      partial = true;
    }
  }
  candidates.sort((a, b) => a.modified > b.modified ? -1 : a.modified < b.modified ? 1 : 0);
  for (const { file, child } of candidates) {
    try {
      const result = conversationFrom(await readDatabase(file, CONVERSATION_SQL, env));
      if (result) return { ...result, subagent: result.subagent || Boolean(child), partial: result.partial || partial };
    } catch {
      // A second copy can still be usable if the active file changed during read.
    }
    partial = true;
  }
  return null;
}

function longestStretch(steps) {
  let best = null;
  let start = null;
  let previous = null;
  let prompts = 0;
  function close() {
    if (start === null || prompts === 0) return;
    const minutes = Math.round((previous - start) / 60_000);
    best = longerSession(best, { minutes, prompts });
  }
  for (const step of steps) {
    if (previous !== null && step.time - previous > SESSION_GAP) {
      close();
      start = null;
      prompts = 0;
    }
    start ??= step.time;
    previous = step.time;
    if (step.prompt) prompts++;
  }
  close();
  return best;
}

async function countArtifacts(gemini, window, calendar, topLevel) {
  const latest = new Map();
  let partial = false;
  for (const root of [...IDE_ROOTS, "antigravity-backup", CLI_ROOT]) {
    const brain = join(gemini, root, "brain");
    try {
      for (const entry of await readDir(brain)) {
        if (!entry.isDirectory() || (root === CLI_ROOT && !topLevel.has(entry.name.toLowerCase()))) continue;
        const dir = join(brain, entry.name);
        try {
          for (const file of await readDir(dir)) {
            if (!file.isFile() || !file.name.endsWith(".metadata.json")) continue;
            try {
              const metadata = JSON.parse(await readFile(join(dir, file.name), "utf8"));
              const day = calendar.day(metadata.updatedAt);
              if (!ARTIFACT_TYPES.has(metadata.artifactType) || !day) continue;
              const key = `${entry.name}/${file.name}`;
              if (day > (latest.get(key) ?? "")) latest.set(key, day);
            } catch {
              partial = true;
            }
          }
        } catch {
          partial = true;
        }
      }
    } catch {
      partial = true;
    }
  }
  return { artifacts: [...latest.values()].filter((day) => inWindow(window, day)).length, partial };
}

export async function collect({ window, calendar, home, env }) {
  const gemini = join(home, ".gemini");
  const discovery = await discover(gemini, env);
  if (!discovery.files && !discovery.partial) return { status: "missing" };
  if (!discovery.groups.size) return { status: discovery.partial ? "unavailable" : "missing" };
  try {
    await run("sqlite3", ["-version"], { env, windowsHide: true, timeout: 5_000, maxBuffer: 8192 });
  } catch (error) {
    return { status: error.code === "ENOENT" ? "missing" : "unavailable" };
  }

  const activity = createActivity(window, calendar);
  const results = await mapPool([...discovery.groups], 4, async ([id, copies]) => ({
    id,
    conversation: await readConversation(copies, env),
  }));
  const available = results.filter(({ conversation }) => conversation !== null);
  if (!available.length) return { status: "unavailable" };

  const models = new Map();
  const tools = new Map();
  const topLevel = new Set();
  let partial = discovery.partial || available.length !== results.length;
  let from = null;
  let to = null;
  let sessions = 0;
  let prompts = 0;
  let toolCalls = 0;
  let outputTokens = null;
  let longestSession = null;
  for (const { id, conversation } of available) {
    const { steps, generations, subagent } = conversation;
    partial ||= conversation.partial;
    const inside = [];
    for (const step of steps) {
      const day = calendar.day(step.time);
      if (!day) continue;
      if (from === null || day < from) from = day;
      if (to === null || day > to) to = day;
      if (!inWindow(window, day)) continue;
      inside.push(step);
      if (step.tool) {
        toolCalls++;
        increment(tools, step.tool);
      }
      if (step.prompt && !subagent) {
        prompts++;
        activity.add(step.time);
      }
    }
    for (const gen of generations.values()) {
      if (!inWindow(window, calendar.day(gen.time))) continue;
      if (gen.output !== null) outputTokens = (outputTokens ?? 0) + gen.output;
      if (gen.model) increment(models, gen.model);
    }
    if (subagent) continue;
    topLevel.add(id);
    if (inside.length) sessions++;
    longestSession = longerSession(longestSession, longestStretch(inside));
  }
  const artifactResult = await countArtifacts(gemini, window, calendar, topLevel);
  return {
    status: "available",
    ...coverageFor(window, { from, to }, partial || artifactResult.partial),
    ...activity.data(),
    sessions, prompts, toolCalls, outputTokens, longestSession,
    artifacts: artifactResult.artifacts,
    models: shares(models, 8),
    tools: counts(tools, 8),
  };
}
