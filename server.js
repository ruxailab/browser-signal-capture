import express from "express";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { PORT, VIDEO_CODEC, VIEWPORT, MAX_SESSIONS, INGEST_URL } from "./src/config.js";
import { safeSend, isAllowedUrl } from "./src/utils.js";
import { startWebrtcSession } from "./src/webrtc-session.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    mode: "webrtc",
    codec: VIDEO_CODEC,
    viewport: VIEWPORT,
    activeSessions: activeSessions.size,
    maxSessions: MAX_SESSIONS,
    ingestConfigured: Boolean(INGEST_URL),
  });
});
app.get("/config", (_req, res) => {
  res.json({ mode: "webrtc", codec: VIDEO_CODEC, viewport: VIEWPORT });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });
const activeSessions = new Set();

wss.on("connection", async (ws, req) => {
  if (activeSessions.size >= MAX_SESSIONS) {
    safeSend(ws, {
      type: "error",
      message: `Limite de sessões atingido (${MAX_SESSIONS}). Tente novamente em breve.`,
    });
    ws.close();
    return;
  }

  const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const targetUrl = reqUrl.searchParams.get("url") || "https://example.com";
  const token = reqUrl.searchParams.get("token") || "";
  const captureSessionId = reqUrl.searchParams.get("captureSessionId") || "";
  const studyId = reqUrl.searchParams.get("studyId") || "";
  const taskIndexRaw = reqUrl.searchParams.get("taskIndex");
  const taskIndex =
    taskIndexRaw != null && taskIndexRaw !== "" && Number.isInteger(Number(taskIndexRaw))
      ? Number(taskIndexRaw)
      : null;

  if (!isAllowedUrl(targetUrl)) {
    safeSend(ws, { type: "error", message: "URL inválida. Use http(s)://" });
    ws.close();
    return;
  }

  activeSessions.add(ws);
  const release = () => {
    activeSessions.delete(ws);
  };
  ws.on("close", release);
  ws.on("error", release);

  try {
    await startWebrtcSession(ws, targetUrl, {
      token,
      captureSessionId,
      studyId,
      taskIndex,
      ingestUrl: INGEST_URL,
    });
  } catch (err) {
    console.error("session error", err);
    safeSend(ws, { type: "error", message: String(err?.message || err) });
    try { ws.close(); } catch {}
  }
});

server.listen(PORT, () => {
  console.log(
    `OpenBrowser PoC rodando em http://localhost:${PORT} (mode=webrtc, codec=${VIDEO_CODEC}, maxSessions=${MAX_SESSIONS})`,
  );
});
