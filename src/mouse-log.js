import fs from "node:fs";
import path from "node:path";
import { MOUSE_LOG_PATH, MOUSE_LOG_MAX_BYTES } from "./config.js";

const MOVE_KINDS = new Set(["move", "mousemove"]);

/**
 * Per-session NDJSON logger with a soft size cap.
 * When over the cap, move/mousemove events are dropped; clicks and form
 * signals still append.
 *
 * @param {object} [options]
 * @param {string} [options.filePath]
 * @param {number} [options.maxBytes]
 * @returns {{
 *   log: (event: object) => void,
 *   getNdjson: () => string,
 *   getByteSize: () => number,
 *   getEventCount: () => number,
 *   close: () => void
 * }}
 */
export function createMouseLogger(options = {}) {
  const filePath = path.resolve(options.filePath || MOUSE_LOG_PATH);
  const maxBytes = Number.isFinite(options.maxBytes)
    ? options.maxBytes
    : MOUSE_LOG_MAX_BYTES;

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const stream = fs.createWriteStream(filePath, { flags: "a" });
  stream.on("error", (err) => {
    console.error("[mouse-log] write error", err);
  });

  const lines = [];
  let byteSize = 0;
  let eventCount = 0;
  let closed = false;
  let capped = false;

  return {
    log(event) {
      if (closed) return;
      const kind = String(event?.action || event?.kind || "");
      if (capped && MOVE_KINDS.has(kind)) return;

      const record = { ts: Date.now(), ...event };
      const line = `${JSON.stringify(record)}\n`;
      const nextSize = byteSize + Buffer.byteLength(line, "utf8");
      if (nextSize > maxBytes && MOVE_KINDS.has(kind)) {
        capped = true;
        return;
      }
      if (nextSize > maxBytes && event?.source !== "meta") {
        capped = true;
      }

      lines.push(line);
      byteSize = nextSize;
      if (event?.source !== "meta") eventCount += 1;
      stream.write(line);
    },
    getNdjson() {
      return lines.join("");
    },
    getByteSize() {
      return byteSize;
    },
    getEventCount() {
      return eventCount;
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        stream.end();
      } catch {}
    },
  };
}
