import { renderDocument } from "../src/viewer/document.mjs";
import { MAX_REPORT_BYTES, readReport } from "./report.mjs";

export function start(fixture, assets, checksum) {
  const launcher = document.getElementById("launcher");
  const chooseFile = document.getElementById("report-file");
  const demo = document.getElementById("demo");
  const viewer = document.getElementById("report-viewer");
  const message = document.getElementById("report-message");
  const back = document.getElementById("report-back");
  let request = 0;

  function show(report) {
    viewer.srcdoc = renderDocument(report, assets, checksum);
    message.textContent = "";
    launcher.hidden = true;
    viewer.hidden = false;
    back.hidden = false;
    back.focus();
  }

  demo.addEventListener("click", () => {
    request++;
    show(fixture);
  });

  chooseFile.addEventListener("change", async () => {
    const file = chooseFile.files[0];
    chooseFile.value = "";
    if (!file) return;
    const current = ++request;
    message.textContent = "";
    try {
      if (file.size > MAX_REPORT_BYTES) throw new Error("Report exceeds the size limit.");
      const report = readReport(await file.text());
      if (current === request) show(report);
    } catch {
      if (current === request) message.textContent = "Choose a Dev Wrapped JSON report smaller than 2 MB.";
    }
  });

  back.addEventListener("click", () => {
    request++;
    viewer.hidden = true;
    back.hidden = true;
    launcher.hidden = false;
    viewer.removeAttribute("srcdoc");
    demo.focus();
  });
}
