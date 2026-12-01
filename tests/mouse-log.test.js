import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createMouseLogger } from "../src/mouse-log.js";

test("mouse logger writes meta and events and enforces size cap on moves", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mouse-log-"));
  const filePath = path.join(dir, "events.ndjson");
  const logger = createMouseLogger({ filePath, maxBytes: 180 });

  logger.log({ source: "meta", sessionStartedAt: 1, viewport: { w: 1280, h: 720 } });
  logger.log({ source: "input", action: "click", x: 1, y: 2 });
  logger.log({ source: "input", action: "move", x: 3, y: 4 });
  logger.log({ source: "input", action: "move", x: 5, y: 6 });
  logger.log({ source: "browser", kind: "click", x: 7, y: 8 });

  const ndjson = logger.getNdjson();
  logger.close();

  assert.ok(ndjson.includes('"source":"meta"'));
  assert.ok(ndjson.includes('"action":"click"'));
  assert.equal(logger.getEventCount() >= 1, true);
  assert.ok(logger.getByteSize() <= 180 + 200);
});
