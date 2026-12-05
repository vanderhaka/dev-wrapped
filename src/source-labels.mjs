export const CLAUDE_BUILT_INS = new Set(["Bash", "Read", "Edit", "Write", "MultiEdit", "NotebookEdit", "Glob", "Grep", "WebFetch", "WebSearch", "Agent", "Skill", "TodoWrite", "AskUserQuestion", "TaskCreate", "TaskUpdate"]);

export const CLAUDE_MODELS = ["Claude Opus", "Claude Sonnet", "Claude Haiku", "Claude Fable", "Other models"];
export const CLAUDE_TOOLS = [...CLAUDE_BUILT_INS, "MCP tools", "Other tools"];

export const CODEX_BUILT_INS = new Map([["apply_patch", "File edits"], ["view_image", "View images"], ["web_search", "Web search"], ["spawn_agent", "Subagents"], ["wait_agent", "Subagents"], ["update_plan", "Plan updates"]]);

export const CODEX_MODELS = ["GPT-5", "GPT-5 Codex", "GPT-6", "GPT-6 Codex", "GPT-4", "OpenAI o-series", "Other models"];
export const CODEX_TOOLS = ["Shell commands", "MCP tools", ...new Set(CODEX_BUILT_INS.values()), "Other tools"];

export const ANTIGRAVITY_TOOL_NAMES = new Map([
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
  ...new Set(ANTIGRAVITY_TOOL_NAMES.values()), "MCP tool", "Other tools",
]);
export const ANTIGRAVITY_MODELS = Object.freeze([
  "Gemini", "Gemini Flash", "Gemini Pro", "Gemini Ultra",
  "Claude Opus", "Claude Sonnet", "Claude Haiku", "GPT", "Other models",
]);

export const AI_ALIASES = [
  ["Claude Code", /^(?:claude(?: code)?(?: (?:opus|sonnet|haiku)(?: [\d.]+)?)?|claude\[bot\])$/i, /^(?:noreply|claude(?:-code)?)@anthropic\.com$|^(?:\d+\+)?claude\[bot\]@users\.noreply\.github\.com$/i],
  ["Codex", /^(?:openai )?codex(?:\[bot\])?$/i, /^(?:codex|noreply)@openai\.com$|^(?:\d+\+)?codex\[bot\]@users\.noreply\.github\.com$/i],
  ["Cursor", /^cursor(?: agent|agent|\[bot\])?$/i, /^cursoragent@cursor\.com$|^(?:\d+\+)?cursor\[bot\]@users\.noreply\.github\.com$/i],
  ["Copilot", /^(?:github )?copilot(?:-swe-agent)?(?:\[bot\])?$/i, /^(?:\d+\+)?copilot(?:-swe-agent)?(?:\[bot\])?@users\.noreply\.github\.com$/i],
  ["Gemini", /^(?:google )?gemini(?: cli| code assist|-code-assist)?(?:\[bot\])?$/i, /^(?:\d+\+)?gemini-code-assist\[bot\]@users\.noreply\.github\.com$/i],
  ["Antigravity", /^(?:google )?antigravity(?:\[bot\])?$/i, /^antigravity@google\.com$/i],
];

export const GITHUB_CO_AUTHORS = Object.freeze(AI_ALIASES.map(([name]) => name));
export const GITHUB_LANGUAGES = Object.freeze([
  "Assembly", "Astro", "C", "C#", "C++", "Clojure", "CSS", "Dart", "Dockerfile",
  "Elixir", "Emacs Lisp", "Erlang", "Fortran", "GDScript", "Go", "Haskell", "HCL",
  "HTML", "Java", "JavaScript", "Julia", "Jupyter Notebook", "Kotlin", "Lua",
  "Makefile", "Markdown", "Nix", "Objective-C", "Objective-C++", "OCaml", "Perl",
  "PHP", "PLpgSQL", "PowerShell", "Python", "QML", "R", "Racket", "Ruby", "Rust",
  "Scala", "Shell", "Solidity", "SQL", "Svelte", "Swift", "Tcl", "TeX", "TypeScript",
  "Visual Basic .NET", "Vue", "Zig", "Other languages",
]);
