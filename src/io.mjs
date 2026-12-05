import { createReadStream } from "node:fs";
import { readdir } from "node:fs/promises";
import { compose } from "node:stream";
import { createZstdDecompress } from "node:zlib";

const MAX_LINE_BYTES = 32 * 1024 * 1024;

export async function readDir(dir) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw error;
  }
}

export async function mapPool(items, limit, worker) {
  const result = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      result[index] = await worker(items[index]);
    }
  }));
  return result;
}

// Invalid or oversized records are reported as null. Blank lines are ignored.
export async function* jsonLines(file, accept = () => true) {
  const raw = createReadStream(file, { highWaterMark: 256 * 1024 });
  const input = file.endsWith(".zst") ? compose(raw, createZstdDecompress()) : raw;
  let parts = [];
  let size = 0;

  function readLine() {
    if (size > MAX_LINE_BYTES) return null;
    const buffer = parts.length === 1 ? parts[0] : Buffer.concat(parts, size);
    if (!accept(buffer)) return undefined;
    const line = buffer.toString("utf8").trim();
    if (!line) return undefined;
    try {
      const record = JSON.parse(line);
      return record && typeof record === "object" && !Array.isArray(record) ? record : null;
    } catch {
      return null;
    }
  }

  for await (const chunk of input) {
    for (let offset = 0; offset < chunk.length;) {
      const newline = chunk.indexOf(10, offset);
      const end = newline === -1 ? chunk.length : newline;
      size += end - offset;
      if (size <= MAX_LINE_BYTES) parts.push(chunk.subarray(offset, end));
      if (newline === -1) break;
      const value = readLine();
      if (value !== undefined) yield value;
      parts = [];
      size = 0;
      offset = end + 1;
    }
  }
  if (size) {
    const value = readLine();
    if (value !== undefined) yield value;
  }
}
