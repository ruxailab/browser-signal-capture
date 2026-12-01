export const PORT = Number(process.env.PORT || 3000);
export const VIDEO_CODEC = (process.env.VIDEO_CODEC || "h264").toLowerCase();
export const VIEWPORT = {
  width: Number(process.env.VIEWPORT_WIDTH || 1280),
  height: Number(process.env.VIEWPORT_HEIGHT || 720),
};
export const MOUSE_LOG_PATH = process.env.MOUSE_LOG_PATH || "logs/mouse-events.ndjson";
export const MOUSE_LOG_MAX_BYTES = Number(
  process.env.MOUSE_LOG_MAX_BYTES || 20 * 1024 * 1024,
);
export const MAX_SESSIONS = Number(process.env.MAX_SESSIONS || 4);
export const INGEST_URL = (process.env.INGEST_URL || "").trim();

const VALID_CODECS = new Set(["h264", "vp8", "av1"]);

if (!VALID_CODECS.has(VIDEO_CODEC)) {
  throw new Error(`VIDEO_CODEC inválido: ${VIDEO_CODEC}. Use h264, vp8 ou av1.`);
}
