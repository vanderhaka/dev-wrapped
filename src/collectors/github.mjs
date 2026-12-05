import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { addDays, coverageFor, createActivity, inWindow, isDay } from "../calendar.mjs";
import { mapPool } from "../io.mjs";
import { increment, isCount, shares } from "../metrics.mjs";

const run = promisify(execFile);
const MAX_REPOS = 100;
const PROFILE_QUERY = `
query($from: DateTime!, $to: DateTime!, $max: Int!) {
  viewer {
    id
    contributionsCollection(from: $from, to: $to) {
      totalCommitContributions
      totalPullRequestContributions
      totalPullRequestReviewContributions
      totalIssueContributions
      totalRepositoryContributions
      restrictedContributionsCount
      contributionCalendar { weeks { contributionDays { date contributionCount } } }
      commitContributionsByRepository(maxRepositories: $max) {
        repository {
          id
          languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
            totalSize
            edges { size node { name } }
          }
        }
      }
    }
  }
}`;

const HISTORY_QUERY = `
query($repo: ID!, $author: ID!, $from: GitTimestamp!, $to: GitTimestamp!, $cursor: String) {
  node(id: $repo) {
    ... on Repository {
      defaultBranchRef {
        target {
          ... on Commit {
            history(first: 100, after: $cursor, since: $from, until: $to, author: {id: $author}) {
              pageInfo { hasNextPage endCursor }
              nodes {
                oid
                authoredDate
                authors(first: 20) {
                  pageInfo { hasNextPage }
                  nodes { name email }
                }
              }
            }
          }
        }
      }
    }
  }
}`;

const AI_ALIASES = [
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

const PUBLIC_LANGUAGES = new Set(GITHUB_LANGUAGES);
const HASH = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i;
const NODE_ID = /^[a-z0-9_+/=-]{1,256}$/i;
const count = (value) => isCount(value) ? value : 0;

function creditedTools(authors) {
  // GitHub recognises the trailer syntax. The primary Git author is first.
  const coAuthors = authors.slice(1);
  return AI_ALIASES.filter(([, names, mailboxes]) =>
    coAuthors.some((actor) =>
      names.test(typeof actor?.name === "string" ? actor.name.trim() : "") ||
      mailboxes.test(typeof actor?.email === "string" ? actor.email.trim() : "")
    )
  ).map(([name]) => name);
}

async function request(query, variables, env) {
  const args = ["api", "graphql", "--hostname", "github.com", "-f", `query=${query}`];
  for (const [name, value] of Object.entries(variables)) {
    if (value !== undefined) args.push(typeof value === "number" ? "-F" : "-f", `${name}=${value}`);
  }
  try {
    const { stdout } = await run("gh", args, {
      env,
      windowsHide: true,
      timeout: 20_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    return { value: JSON.parse(stdout) };
  } catch (error) {
    const authMissing = error.code === 4 || /\bHTTP 401\b/.test(error.stderr ?? "");
    return { missing: error.code === "ENOENT" || authMissing };
  }
}

// Profile calendar buckets and author instants use different date rules.
function profileRanges({ from, to }) {
  const last = addDays(from, 364);
  return to <= last ? [{ from, to }] : [{ from, to: last }, { from: addDays(last, 1), to }];
}

async function profile(range, env) {
  const result = await request(PROFILE_QUERY, {
    max: MAX_REPOS, from: `${range.from}T00:00:00Z`, to: `${range.to}T23:59:59.999Z`,
  }, env);
  const viewer = result.value?.data?.viewer;
  const contributions = viewer?.contributionsCollection;
  if (typeof viewer?.id !== "string" || !NODE_ID.test(viewer.id) || !Array.isArray(contributions?.contributionCalendar?.weeks)) {
    return { missing: result.missing };
  }
  return { viewerId: viewer.id, contributions, partial: Boolean(result.value.errors?.length) };
}

async function scanRepo(repo, author, from, to, context) {
  const { window, calendar, env } = context;
  const commits = [];
  const cursors = new Set();
  let cursor;
  let partial = false;

  for (;;) {
    const { value } = await request(HISTORY_QUERY, { repo, author, from, to, cursor }, env);
    if (value?.errors?.length || !value?.data?.node) return { commits, partial: true };
    const history = value.data.node.defaultBranchRef?.target?.history;
    if (!Array.isArray(history?.nodes) || typeof history.pageInfo?.hasNextPage !== "boolean") {
      return { commits, partial: true };
    }

    for (const item of history.nodes) {
      const day = calendar.day(item?.authoredDate);
      if (day && !inWindow(window, day)) continue;
      const authors = item?.authors?.nodes;
      const completeAuthors = Array.isArray(authors) && authors.length > 0 &&
        item.authors.pageInfo?.hasNextPage === false &&
        authors.every((actor) => typeof actor?.name === "string" || typeof actor?.email === "string");
      if (!day || typeof item?.oid !== "string" || !HASH.test(item.oid) || !completeAuthors) {
        partial = true;
      } else {
        commits.push({
          sha: item.oid.toLowerCase(), when: item.authoredDate, day, tools: creditedTools(authors),
        });
      }
    }
    if (!history.pageInfo.hasNextPage) return { commits, partial };
    cursor = history.pageInfo.endCursor;
    if (typeof cursor !== "string" || !cursor || cursor.length > 1024 || cursors.has(cursor)) {
      return { commits, partial: true };
    }
    cursors.add(cursor);
  }
}

function languageShares(repos, scannedByRepo) {
  const weighted = new Map();
  for (const [id, languages] of repos) {
    const commits = scannedByRepo.get(id) ?? 0;
    const size = count(languages?.totalSize);
    if (!size || !commits || !Array.isArray(languages.edges)) continue;
    let remaining = size;
    for (const edge of languages.edges) {
      const bytes = Math.min(count(edge?.size), remaining);
      const raw = edge?.node?.name;
      const name = PUBLIC_LANGUAGES.has(raw) ? raw : "Other languages";
      increment(weighted, name, (bytes / size) * commits);
      remaining -= bytes;
    }
    if (remaining) increment(weighted, "Other languages", (remaining / size) * commits);
  }
  return shares(weighted);
}

export async function collect({ window, calendar, env }) {
  const ghEnv = {
    ...env,
    GH_PROMPT_DISABLED: "1",
    GH_NO_UPDATE_NOTIFIER: "1",
    GH_NO_EXTENSION_UPDATE_NOTIFIER: "1",
    GH_DEBUG: "",
    GH_PAGER: "cat",
  };
  const ranges = profileRanges(window);
  const first = await profile(ranges[0], ghEnv);
  if (first.missing) return { status: "missing" };
  const profiles = [first, ...(await Promise.all(ranges.slice(1).map((range) => profile(range, ghEnv))))];
  const viewer = profiles.find((result) => result.viewerId);
  if (!viewer) return { status: "unavailable" };

  const activity = createActivity(window, calendar);
  const days = new Map();
  const repos = new Map();
  const totals = { commits: 0, pullRequests: 0, reviews: 0, issues: 0, newRepos: 0 };
  const fields = {
    commits: "totalCommitContributions", pullRequests: "totalPullRequestContributions",
    reviews: "totalPullRequestReviewContributions", issues: "totalIssueContributions",
    newRepos: "totalRepositoryContributions",
  };
  let partial = false;
  let creditsPartial = false;
  for (const [index, result] of profiles.entries()) {
    if (result.viewerId !== viewer.viewerId) {
      partial = true;
      continue;
    }
    partial ||= result.partial;
    const { contributions } = result;
    const segment = ranges[index];
    for (const [name, field] of Object.entries(fields)) totals[name] += count(contributions[field]);
    for (const week of contributions.contributionCalendar.weeks) {
      if (!Array.isArray(week?.contributionDays)) continue;
      for (const row of week.contributionDays) {
        if (isDay(row?.date) && inWindow(segment, row.date)) {
          days.set(row.date, count(row.contributionCount));
        }
      }
    }
    const entries = contributions.commitContributionsByRepository;
    if (!Array.isArray(entries)) {
      creditsPartial = true;
      continue;
    }
    creditsPartial ||= entries.length >= MAX_REPOS || count(contributions.restrictedContributionsCount) > 0;
    for (const entry of entries) {
      const id = entry?.repository?.id;
      if (typeof id !== "string" || !NODE_ID.test(id)) {
        creditsPartial = true;
        continue;
      }
      repos.set(id, entry.repository.languages ?? repos.get(id));
    }
  }

  let contributions = 0;
  for (let day = window.from; day <= window.to; day = addDays(day, 1)) {
    if (days.has(day)) {
      const events = days.get(day);
      activity.addDay(day, events);
      contributions += events;
    } else {
      partial = true;
    }
  }

  const from = new Date(calendar.start(window.from) - 1000).toISOString();
  const to = new Date(calendar.start(addDays(window.to, 1))).toISOString();
  const scans = await mapPool([...repos.keys()], 4, async (repo) => ({
    repo, ...await scanRepo(repo, viewer.viewerId, from, to, { window, calendar, env: ghEnv }),
  }));
  const seen = new Set();
  const credited = new Map();
  const scannedByRepo = new Map();
  let uncreditedCommits = 0;
  for (const scan of scans) {
    creditsPartial ||= scan.partial;
    for (const { sha, when, day, tools } of scan.commits) {
      if (seen.has(sha)) continue;
      seen.add(sha);
      increment(scannedByRepo, scan.repo);
      activity.addClock(when);
      if (!tools.length) uncreditedCommits++;
      for (const name of tools) {
        if (!credited.has(name)) credited.set(name, { name, commits: 0, daily: {} });
        const row = credited.get(name);
        row.commits++;
        row.daily[day] = (row.daily[day] ?? 0) + 1;
      }
    }
  }

  const dates = [...days.keys()].sort();
  return {
    status: "available",
    ...coverageFor(window, { from: dates[0], to: dates.at(-1) }, partial),
    ...activity.data(),
    ...totals,
    contributions,
    repos: repos.size,
    scannedCommits: seen.size,
    uncreditedCommits,
    creditsPartial: creditsPartial || partial || seen.size < totals.commits,
    aiCommits: [...credited.values()].sort((a, b) => b.commits - a.commits || a.name.localeCompare(b.name)),
    languages: languageShares(repos, scannedByRepo),
  };
}
