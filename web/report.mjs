import { DAY_MS, dayMs, isDay } from "../src/calendar.mjs";
import { publish } from "../src/publication.mjs";

export const MAX_REPORT_BYTES = 2_000_000;

export function readReport(contents) {
  try {
    const parsed = JSON.parse(contents);
    const { window, sources, schemaVersion } = parsed ?? {};
    if (schemaVersion !== 1 || typeof window?.timeZone !== "string" ||
        !isDay(window.from) || !isDay(window.to) || dayMs(window.to) - dayMs(window.from) >= 366 * DAY_MS ||
        !sources || typeof sources !== "object" || Array.isArray(sources)) {
      throw new Error("Invalid report structure.");
    }
    return publish(parsed.source, window, sources);
  } catch {
    throw new Error("Invalid Dev Wrapped report.");
  }
}
