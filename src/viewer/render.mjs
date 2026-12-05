import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { renderDocument } from "./document.mjs";

const LOGOS = { github: "github-icon", claudeCode: "claude-code", codex: "codex-dark", antigravity: "antigravity" };

const asset = (name) => readFile(new URL(name, import.meta.url));
const toData = (type, data) => `data:${type};base64,${Buffer.from(data).toString("base64")}`;

export async function loadViewerAssets() {
  const [css, script, bricolage, geist, bricolageLicense, geistLicense, ...icons] = await Promise.all([
    asset("deck.css"), asset("story.js"), asset("assets/bricolage-800.ttf"), asset("assets/geist-mono-500.ttf"),
    asset("assets/bricolage-OFL.txt"), asset("assets/geist-OFL.txt"),
    ...Object.values(LOGOS).map((name) => asset(`assets/${name}.svg`)),
  ]);
  return {
    css: `@font-face{font-family:Bricolage;src:url(${toData("font/ttf", bricolage)}) format('truetype');font-weight:800;font-display:swap}
@font-face{font-family:Geist Mono;src:url(${toData("font/ttf", geist)}) format('truetype');font-weight:500;font-display:swap}\n${css}`,
    script: script.toString(),
    licenses: `${bricolageLicense}\n${geistLicense}`,
    logos: Object.fromEntries(Object.keys(LOGOS).map((key, n) => {
      const svg = key === "github" ? icons[n].toString().replaceAll("#161614", "#f6f3eb") : icons[n];
      return [key, toData("image/svg+xml", svg)];
    })),
  };
}

export async function render(report) {
  const assets = await loadViewerAssets();
  const checksum = createHash("sha256").update(assets.script).digest("base64");
  return renderDocument(report, assets, checksum);
}
