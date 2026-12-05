import { renderDocument } from "../src/viewer/document.mjs";
import { MAX_REPORT_BYTES, readReport } from "./report.mjs";

export function start(fixture, assets, checksum) {
  const chooseFile = document.getElementById("report-file");
  const demo = document.getElementById("demo");
  const guide = document.getElementById("report-guide");
  const guideSummary = guide.querySelector("summary");
  const viewer = document.getElementById("report-viewer");
  const message = document.getElementById("report-message");
  let request = 0;

  function show(report) {
    viewer.srcdoc = renderDocument(report, assets, checksum, { embedded: true });
    viewer.title = report.source === "fixture" ? "Dev Wrapped sample report" : "Dev Wrapped local report";
    message.textContent = "";
    demo.hidden = report === fixture;
  }

  demo.addEventListener("click", () => {
    request++;
    show(fixture);
    guide.open = false;
    guideSummary.focus();
  });

  chooseFile.addEventListener("change", async () => {
    const file = chooseFile.files[0];
    chooseFile.value = "";
    if (!file) return;
    const current = ++request;
    guide.open = false;
    message.textContent = "";
    try {
      if (file.size > MAX_REPORT_BYTES) throw new Error("Report exceeds the size limit.");
      const report = readReport(await file.text());
      if (current === request) show(report);
    } catch {
      if (current === request) message.textContent = "Choose a Dev Wrapped JSON report smaller than 2 MB.";
    }
  });

  guide.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !guide.open) return;
    guide.open = false;
    guideSummary.focus();
  });

  show(fixture);
}
