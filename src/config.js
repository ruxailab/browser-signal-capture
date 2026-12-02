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

/** Fixed UDP range for WebRTC ICE (must match GCP firewall rules). */
export const ICE_PORT_RANGE = (() => {
  const min = Number(process.env.ICE_PORT_MIN || 50000);
  const max = Number(process.env.ICE_PORT_MAX || 50100);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 1 || max < min) {
    throw new Error(`Invalid ICE_PORT_MIN/ICE_PORT_MAX: ${min}-${max}`);
  }
  return /** @type {[number, number]} */ ([min, max]);
})();

/** Optional public IP advertised as extra host candidate (GCP static IP). */
export const ICE_ADDITIONAL_HOST_ADDRESSES = (process.env.ICE_ADDITIONAL_HOST_ADDRESSES || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const VALID_CODECS = new Set(["h264", "vp8", "av1"]);

if (!VALID_CODECS.has(VIDEO_CODEC)) {
  throw new Error(`VIDEO_CODEC inválido: ${VIDEO_CODEC}. Use h264, vp8 ou av1.`);
}
