#!/usr/bin/env node

import { randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import * as zlib from "node:zlib";

const help = `Usage: dev-wrapped [--fixture] [--tz <IANA zone>] [--no-github] [--out <file> | --json]

  --fixture    Use synthetic data without reading local logs or contacting GitHub.
  --tz <zone>  Use an IANA time zone, such as Europe/Berlin. Defaults to the local zone.
  --no-github  Skip GitHub so collection works without network access.
  --out <file> Write the static viewer. Defaults to dev-wrapped.html.
  --json       Print the same aggregate data as JSON.
  -h, --help   Show this help.
`;

function optionsFrom(args) {
  const flags = { "--fixture": "fixture", "--no-github": "noGithub", "--json": "json", "--help": "help", "-h": "help" };
  const values = { "--out": "out", "--tz": "tz" };
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (Object.hasOwn(flags, arg)) options[flags[arg]] = true;
    else if (Object.hasOwn(values, arg) && args[index + 1] && !args[index + 1].startsWith("-")) options[values[arg]] = args[++index];
    else return null;
  }
  return options.json && options.out ? null : options;
}

function fail(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exitCode = code;
}

async function writeViewer(path, html) {
  const destination = resolve(path);
  const parent = dirname(destination);
  await mkdir(parent, { recursive: true });
  const temporary = join(parent, `.dev-wrapped-${randomUUID()}.tmp`);
  const file = await open(temporary, "wx", 0o600);
  try {
    try {
      await file.writeFile(html);
    } finally {
      await file.close();
    }
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function main() {
  const options = optionsFrom(process.argv.slice(2));
  if (!options) return fail("Invalid arguments. Run dev-wrapped --help for usage.", 2);
  if (options.help) return process.stdout.write(help);
  if (typeof zlib.createZstdDecompress !== "function") return fail("Dev Wrapped requires a supported Node.js release, starting with Node.js 22.15.");

  const { calendarFor } = await import("../src/calendar.mjs");
  let calendar;
  try {
    calendar = calendarFor(options.tz);
  } catch {
    return fail("Invalid IANA time zone. Run dev-wrapped --help for usage.", 2);
  }
  const window = calendar.window();
  const { publish } = await import("../src/publication.mjs");
  const data = options.fixture
    ? (await import("../src/fixture.mjs")).fixture(window, calendar)
    : await (await import("../src/collect.mjs")).collect({ window, calendar, home: homedir(), env: process.env }, options);
  const report = publish(options.fixture ? "fixture" : "local", window, data);
  if (options.json) return process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);

  const html = await (await import("../src/viewer/render.mjs")).render(report);
  try {
    await writeViewer(options.out ?? "dev-wrapped.html", html);
  } catch {
    return fail("Could not write the Dev Wrapped viewer. Check the destination and its permissions.");
  }
  return process.stdout.write("Dev Wrapped viewer written.\n");
}

for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", () => { process.exitCode = 1; });
}

main().catch(() => fail("Dev Wrapped could not build the report."));
