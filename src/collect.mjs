import { collect as github } from "./collectors/github.mjs";
import { collect as claudeCode } from "./collectors/claude-code.mjs";
import { collect as codex } from "./collectors/codex.mjs";
import { collect as antigravity } from "./collectors/antigravity.mjs";

const collectors = { github, claudeCode, codex, antigravity };

export async function collect(context, { noGithub } = {}) {
  const items = await Promise.all(Object.entries(collectors).map(async ([key, run]) => {
    if (key === "github" && noGithub) return [key, { status: "disabled" }];
    try {
      return [key, await run(context)];
    } catch {
      // Filesystem, provider and parser errors can contain private source data.
      return [key, { status: "unavailable" }];
    }
  }));
  return Object.fromEntries(items);
}
