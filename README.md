# Dev Wrapped

Turn your last 12 months of coding and AI activity into a local browser deck. Flip through cards in Story mode or read the whole report in Scroll mode.

Each tower on the opening screen represents one day. Hover, tap or use the slider to explore the counts. The skyline starts on the busiest day and uses GitHub contributions when available. Without GitHub activity it uses the first AI source with daily records. The label below the skyline names the source.

## Quickstart

Use Node.js 22.15+ or 24+. The CLI has zero npm runtime dependencies. GitHub and Antigravity have optional tool requirements below.

From this checkout, generate a demo and open `dev-wrapped.html` in your browser.

```sh
node bin/dev-wrapped.mjs --fixture
```

Collect your own activity with one of these commands.

```sh
node bin/dev-wrapped.mjs
node bin/dev-wrapped.mjs --no-github --out my-recap.html
node bin/dev-wrapped.mjs --tz Europe/Berlin --json > wrapped.json
```

The npm package exposes the same command. Run it from the local checkout with `npx --offline --package . -- dev-wrapped --fixture`.

The window ends on today’s date, includes it, and starts the day after last year’s anniversary. The CLI detects the system’s IANA time zone. `--tz` overrides it for local records. The output is one HTML file with embedded styles, scripts, fonts and icons. Open it directly from disk. Use the arrow keys, touch swipes or the bottom controls in Story mode.

## Privacy

Dev Wrapped reads existing logs and sends no prompts, source code, tool arguments or repository names to any service. The optional GitHub adapter queries GitHub.com through your existing `gh` authentication for data already held there. `--no-github` skips that adapter, and `--fixture` uses only synthetic data.

Both HTML and `--json` pass through the same allowlist. They contain numeric counts, dates, a time zone, coverage flags and fixed labels. They exclude prompt text, code, personal emails, local filesystem paths, repository names, account identifiers, commit hashes, credentials and raw token values. “Output tokens written” is a numeric model-usage count. CLI messages use fixed text and discard provider and filesystem diagnostics. The viewer works offline and makes no network requests.

## Data sources

| Collector | What it reads and counts |
| --- | --- |
| GitHub | Uses an authenticated `gh` CLI on GitHub.com. Reads the profile contribution calendar and counts, then scans accessible default-branch history for authored commits and GitHub-parsed co-authors using repository IDs. The heatmap uses GitHub’s contribution dates, while commit hours and weekdays use your chosen time zone. Language shares estimate the mix from current repository language bytes weighted by scanned commits. |
| Claude Code | Reads retained project and subagent transcripts from `~/.claude/projects` or `$CLAUDE_CONFIG_DIR/projects`. Counts human prompts and logged tool calls, and takes one output-token total per assistant response. It counts linked subagent work without treating their messages as typed prompts. |
| Codex | Reads session and archive rollouts under `~/.codex` or `$CODEX_HOME`, including Zstandard-compressed archives. Counts interactive CLI and editor prompts and associated tool calls. Usage comes from date-bounded output-token deltas. It collapses duplicate archives and copied fork history, and flags inline forks whose ancestry cannot be resolved. |
| Antigravity | Uses `sqlite3` to read conversation metadata under `~/.gemini` and inspects artifact update metadata. It counts recorded prompts and tool calls and associates output-token records with dated response steps. For an active SQLite WAL, it reads a temporary local snapshot and removes it afterwards. |

The recap shows skipped sources and partial coverage. Missing months may reflect installation dates, retention, unreadable logs or changes in a tool’s log format. Local coverage describes retained records. Missing records within that range can go undetected. The deck suppresses a cross-tool busiest month whenever a participating prompt source has partial coverage. GitHub commits and AI prompts always stay in separate counters. Heatmap columns start on Monday and share one fixed contributions-per-day scale.

The co-author card measures recognised `Co-authored-by` trailers among successfully scanned commits. One commit can credit several tools. A missing recognised trailer leaves AI use unknown. Restricted contributions and inaccessible or truncated history can limit the scan.

## Web interface

```sh
npm ci --ignore-scripts
npm run build:web
```

Open `dist/index.html` in a browser or serve it from a static host. It opens on a sample report with synthetic activity. Choose **Open report** to view a JSON export made with `node bin/dev-wrapped.mjs --json > wrapped.json`. The page rechecks the export and builds the report in your browser. File contents stay on your device. Use the CLI to collect your local activity.

Open `dist/design-preview.html` to try five layouts for the same 11-card sample report. The picker keeps your current chapter as you switch designs in Story or Scroll.

## Development

```sh
npm test
```

The CLI collects locally in `src/collectors/`, builds the export through `src/publication.mjs`, and renders the static viewer in `src/viewer/`. The test suite uses synthetic inputs and runs offline.

Code is released under the [MIT license](LICENSE). [Geist Mono](src/viewer/assets/geist-OFL.txt) uses the SIL Open Font License. Product logos come from the [Logos collection](https://github.com/gilbarbara/logos/tree/d6960edc1b7309d392c76e40d3a320df7f9ff85c) and identify their respective products.
