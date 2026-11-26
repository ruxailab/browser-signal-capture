import express from "express";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { PORT, VIDEO_CODEC, VIEWPORT } from "./src/config.js";
import { safeSend, isAllowedUrl } from "./src/utils.js";
import { startWebrtcSession } from "./src/webrtc-session.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (_req, res) => {
  res.json({ ok: true, mode: "webrtc", codec: VIDEO_CODEC, viewport: VIEWPORT });
});
app.get("/config", (_req, res) => {
  res.json({ mode: "webrtc", codec: VIDEO_CODEC, viewport: VIEWPORT });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

wss.on("connection", async (ws, req) => {
  const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const targetUrl = reqUrl.searchParams.get("url") || "https://example.com";

  if (!isAllowedUrl(targetUrl)) {
    safeSend(ws, { type: "error", message: "URL inválida. Use http(s)://" });
    ws.close();
    return;
  }

  try {
    await startWebrtcSession(ws, targetUrl);
  } catch (err) {
    console.error("session error", err);
    safeSend(ws, { type: "error", message: String(err?.message || err) });
    try { ws.close(); } catch {}
  }
});

server.listen(PORT, () => {
  console.log(`OpenBrowser PoC rodando em http://localhost:${PORT} (mode=webrtc, codec=${VIDEO_CODEC})`);
});
