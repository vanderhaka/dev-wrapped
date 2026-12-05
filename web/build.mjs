import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { calendarFor } from "../src/calendar.mjs";
import { fixture } from "../src/fixture.mjs";
import { publish } from "../src/publication.mjs";
import { loadViewerAssets } from "../src/viewer/render.mjs";
import { renderDesignPreview } from "./design-preview/render.mjs";

const web = new URL("./", import.meta.url);
const dist = new URL("../dist/", web);
const sha256 = (text) => createHash("sha256").update(text).digest("base64");

async function main() {
  const calendar = calendarFor("UTC");
  const window = calendar.window();
  const report = publish("fixture", window, fixture(window, calendar));
  const [html, css, assets] = await Promise.all([
    readFile(new URL("index.html", web), "utf8"),
    readFile(new URL("app.css", web), "utf8"),
    loadViewerAssets(),
  ]);
  const viewerHash = sha256(assets.script);
  const bundle = await build({
    stdin: {
      contents: 'import { start } from "./app.mjs";\nstart(' + [report, assets, viewerHash].map((value) => JSON.stringify(value)).join(", ") + ");",
      resolveDir: fileURLToPath(web),
    },
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    minifyWhitespace: true,
    logLevel: "silent",
  });
  const script = bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  const policy = [
    "default-src 'none'",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "img-src data:",
    "font-src data:",
    "style-src 'unsafe-inline'",
    "frame-src about:",
    "script-src 'sha256-" + sha256(script) + "' 'sha256-" + viewerHash + "'",
  ].join("; ");
  const output = html
    .replace("<!-- DEV_WRAPPED_STYLE -->", () => '<meta http-equiv="Content-Security-Policy" content="' + policy + '">\n<style>' + css + "</style>")
    .replace("<!-- DEV_WRAPPED_SCRIPT -->", () => "<script>" + script + "</script>");
  const designPreview = await renderDesignPreview(report, assets);
  await mkdir(dist, { recursive: true });
  await Promise.all([
    writeFile(new URL("index.html", dist), output),
    writeFile(new URL("design-preview.html", dist), designPreview),
  ]);
  console.log("Dev Wrapped web app and design previews written.");
}

main().catch(() => {
  console.error("Could not build the Dev Wrapped web preview.");
  process.exitCode = 1;
});
