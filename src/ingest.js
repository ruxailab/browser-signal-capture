const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * POST NDJSON (or a failed outcome) to the RUXAILAB ingest function.
 *
 * @param {object} params
 * @param {string} params.ingestUrl
 * @param {string} params.token
 * @param {string} [params.captureSessionId]
 * @param {string} [params.studyId]
 * @param {string|null} [params.ndjson]
 * @param {'completed'|'failed'} [params.outcome='completed']
 * @param {number|null} [params.eventCount]
 * @param {string|null} [params.reason]
 * @param {number} [params.retries=3]
 * @returns {Promise<{ ok: boolean, status?: number, body?: any, error?: string }>}
 */
export async function postBrowserSignals({
  ingestUrl,
  token,
  captureSessionId = "",
  studyId = "",
  ndjson = null,
  outcome = "completed",
  eventCount = null,
  reason = null,
  retries = 3,
}) {
  if (!ingestUrl || !token) {
    return { ok: false, error: "missing ingestUrl or token" };
  }

  const headers = {
    Authorization: `Bearer ${token}`,
  };
  if (captureSessionId) headers["X-Capture-Session-Id"] = captureSessionId;
  if (studyId) headers["X-Study-Id"] = studyId;

  let body;
  if (outcome === "failed") {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({
      outcome: "failed",
      ...(Number.isFinite(eventCount) ? { eventCount } : {}),
      ...(reason ? { reason } : {}),
    });
  } else {
    headers["Content-Type"] = "application/x-ndjson";
    body = String(ndjson || "");
  }

  let lastError = null;
  for (let attempt = 0; attempt < retries; attempt += 1) {
    try {
      const response = await fetch(ingestUrl, {
        method: "POST",
        headers,
        body,
      });
      const text = await response.text();
      let parsed = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = text;
      }
      if (response.ok) {
        return { ok: true, status: response.status, body: parsed };
      }
      lastError = `HTTP ${response.status}: ${text?.slice?.(0, 200) || text}`;
    } catch (err) {
      lastError = String(err?.message || err);
    }
    if (attempt < retries - 1) {
      await sleep(500 * 2 ** attempt);
    }
  }
  return { ok: false, error: lastError || "ingest failed" };
}
