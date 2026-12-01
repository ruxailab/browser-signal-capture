import assert from "node:assert/strict";
import test from "node:test";
import { postBrowserSignals } from "../src/ingest.js";

test("postBrowserSignals sends NDJSON with bearer token", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ status: "completed" }),
    };
  };

  try {
    const result = await postBrowserSignals({
      ingestUrl: "https://example.test/ingest",
      token: "a".repeat(64),
      captureSessionId: "sess",
      studyId: "study",
      ndjson: '{"ts":1,"action":"click"}\n',
      retries: 1,
    });
    assert.equal(result.ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.method, "POST");
    assert.equal(
      calls[0].options.headers.Authorization,
      `Bearer ${"a".repeat(64)}`,
    );
    assert.equal(calls[0].options.headers["Content-Type"], "application/x-ndjson");
    assert.equal(calls[0].options.headers["X-Study-Id"], "study");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("postBrowserSignals reports failed outcome as JSON", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ status: "failed" }),
    };
  };

  try {
    const result = await postBrowserSignals({
      ingestUrl: "https://example.test/ingest",
      token: "b".repeat(64),
      outcome: "failed",
      eventCount: 2,
      reason: "uploadError",
      retries: 1,
    });
    assert.equal(result.ok, true);
    assert.equal(calls[0].options.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(calls[0].options.body), {
      outcome: "failed",
      eventCount: 2,
      reason: "uploadError",
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
