import fs from "node:fs";
import path from "node:path";
import {
  VIDEO_CODEC,
  VIEWPORT,
  INGEST_URL,
  MOUSE_LOG_PATH,
  ICE_PORT_RANGE,
  ICE_ADDITIONAL_HOST_ADDRESSES,
} from "./config.js";
import { safeSend } from "./utils.js";
import { getDisplay } from "./display.js";
import { createVirtualAudio } from "./audio.js";
import { createBrowserSession, attachPageInstrumentation } from "./browser.js";
import { createInputHandler } from "./input.js";
import { spawnFfmpeg, requestKeyframe } from "./ffmpeg.js";
import { createMouseLogger } from "./mouse-log.js";
import { postBrowserSignals } from "./ingest.js";

function detectNegotiatedVideo(sdp) {
  const match = /a=rtpmap:(\d+)\s+(H264|VP8|VP9|AV1)\//i.exec(sdp || "");
  if (!match) return { codec: VIDEO_CODEC, payloadType: 96 };
  const name = match[2].toUpperCase();
  let codec = VIDEO_CODEC;
  if (name === "H264") codec = "h264";
  else if (name === "VP8") codec = "vp8";
  else if (name === "AV1") codec = "av1";
  return { codec, payloadType: Number(match[1]) || 96 };
}

function detectNegotiatedAudio(sdp) {
  const match = /a=rtpmap:(\d+)\s+opus\//i.exec(sdp || "");
  return { payloadType: match ? Number(match[1]) || 111 : 111 };
}

function buildVideoCodecs(werift) {
  const { useH264, useVP8, useAV1X } = werift;
  // Prefer configured codec; keep a VP8 fallback for browsers that reject H264/AV1.
  const preferred = {
    h264: () => useH264({ payloadType: 96 }),
    vp8: () => useVP8({ payloadType: 96 }),
    av1: () => useAV1X({ payloadType: 96 }),
  };
  const primary = (preferred[VIDEO_CODEC] || preferred.h264)();
  const fallbacks = [];
  if (VIDEO_CODEC !== "vp8") fallbacks.push(useVP8({ payloadType: 97 }));
  if (VIDEO_CODEC !== "h264") fallbacks.push(useH264({ payloadType: 98 }));
  return [primary, ...fallbacks];
}

/**
 * @param {import('ws').WebSocket} ws
 * @param {string} targetUrl
 * @param {object} [sessionOptions]
 * @param {string} [sessionOptions.token]
 * @param {string} [sessionOptions.captureSessionId]
 * @param {string} [sessionOptions.studyId]
 * @param {number|null} [sessionOptions.taskIndex]
 * @param {string} [sessionOptions.ingestUrl]
 */
export async function startWebrtcSession(ws, targetUrl, sessionOptions = {}) {
  let RTCPeerConnection, RTCSessionDescription, MediaStreamTrack, RtpPacket, werift;
  try {
    werift = await import("werift");
    RTCPeerConnection = werift.RTCPeerConnection;
    RTCSessionDescription = werift.RTCSessionDescription;
    MediaStreamTrack = werift.MediaStreamTrack;
    RtpPacket = werift.RtpPacket;
  } catch {
    safeSend(ws, { type: "error", message: "Modo WebRTC requer o pacote 'werift'. Instale com: npm install werift" });
    ws.close();
    return;
  }

  const captureSessionId = sessionOptions.captureSessionId || "";
  const token = sessionOptions.token || "";
  const studyId = sessionOptions.studyId || "";
  const taskIndex = Number.isInteger(sessionOptions.taskIndex)
    ? sessionOptions.taskIndex
    : null;
  const ingestUrl = sessionOptions.ingestUrl || INGEST_URL;
  const sessionStartedAt = Date.now();
  const logFilePath = captureSessionId
    ? path.join(
        path.dirname(MOUSE_LOG_PATH),
        `mouse-events-${captureSessionId}.ndjson`,
      )
    : MOUSE_LOG_PATH;

  const state = {
    closed: false,
    context: null,
    page: null,
    userDataDir: null,
    ffmpeg: null,
    pc: null,
    udp: null,
    udpAudio: null,
    xvfb: null,
    audio: null,
    statsInterval: null,
    lastPacketsLost: 0,
    lastKeyframeAt: 0,
    mouseLogger: createMouseLogger({ filePath: logFilePath }),
  };

  state.mouseLogger.log({
    source: "meta",
    captureSessionId: captureSessionId || undefined,
    sessionStartedAt,
    viewport: { w: VIEWPORT.width, h: VIEWPORT.height },
    studyId: studyId || undefined,
    taskIndex: taskIndex == null ? undefined : taskIndex,
  });

  const cleanup = async () => {
    if (state.closed) return;
    state.closed = true;
    try { clearInterval(state.statsInterval); } catch {}
    try { state.udp?.close(); } catch {}
    try { state.udpAudio?.close(); } catch {}
    try { state.pc?.close(); } catch {}
    try { state.ffmpeg?.kill("SIGKILL"); } catch {}
    try { await state.context?.close(); } catch {}
    try { await state.audio?.destroy(); } catch {}
    try { state.xvfb?.kill("SIGKILL"); } catch {}

    const ndjson = state.mouseLogger?.getNdjson?.() || "";
    const eventCount = state.mouseLogger?.getEventCount?.() || 0;
    try { state.mouseLogger?.close(); } catch {}

    if (token && ingestUrl) {
      const uploaded = await postBrowserSignals({
        ingestUrl,
        token,
        captureSessionId,
        studyId,
        ndjson,
        outcome: "completed",
        eventCount,
      });
      if (!uploaded.ok) {
        console.error("[ingest] upload failed", uploaded.error);
        const failed = await postBrowserSignals({
          ingestUrl,
          token,
          captureSessionId,
          studyId,
          outcome: "failed",
          eventCount,
          reason: "uploadError",
          retries: 2,
        });
        if (!failed.ok) {
          console.error("[ingest] failed outcome report also failed", failed.error);
        }
      } else {
        try {
          fs.unlinkSync(logFilePath);
        } catch {}
      }
    }

    if (state.userDataDir) {
      try { fs.rmSync(state.userDataDir, { recursive: true, force: true }); } catch {}
    }
  };
  ws.on("close", () => { cleanup().catch(console.error); });

  const maybeRequestKeyframe = (reason) => {
    const now = Date.now();
    // Debounce: at most one log/ack every 2s (short GOP handles actual recovery).
    if (now - state.lastKeyframeAt < 2000) return;
    if (!requestKeyframe(state.ffmpeg)) return;
    state.lastKeyframeAt = now;
    console.log("[webrtc] keyframe needed (relying on short GOP):", reason);
  };

  safeSend(ws, { type: "config", mode: "webrtc", codec: VIDEO_CODEC, viewport: VIEWPORT });
  safeSend(ws, { type: "status", message: `Iniciando sessão WebRTC (${VIDEO_CODEC})...` });

  let displayInfo;
  try {
    displayInfo = await getDisplay();
  } catch (err) {
    safeSend(ws, { type: "error", message: `Falha ao iniciar Xvfb/display: ${String(err?.message || err)}. Instale o pacote xvfb.` });
    await cleanup();
    ws.close();
    return;
  }
  state.xvfb = displayInfo.xvfb;

  // Virtual sink: Chrome audio stays off host speakers and is captured for the client.
  try {
    state.audio = await createVirtualAudio();
    console.log("[audio] virtual sink", state.audio.sinkName, "→", state.audio.sourceName);
  } catch (err) {
    console.warn("[audio] virtual sink unavailable; muting Chrome locally", err);
    state.audio = null;
  }

  const { context, page, userDataDir } = await createBrowserSession(
    displayInfo.display,
    targetUrl,
    { pulseSink: state.audio?.sinkName },
  );
  state.context = context;
  state.page = page;
  state.userDataDir = userDataDir;
  await attachPageInstrumentation(ws, context, page, state);
  const handleInputMessage = createInputHandler(page, state.mouseLogger);

  const hasAudio = Boolean(state.audio);
  const pc = new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    icePortRange: ICE_PORT_RANGE,
    ...(ICE_ADDITIONAL_HOST_ADDRESSES.length
      ? { iceAdditionalHostAddresses: ICE_ADDITIONAL_HOST_ADDRESSES }
      : {}),
    codecs: {
      video: buildVideoCodecs(werift),
      audio: hasAudio ? [werift.useOPUS({ payloadType: 111 })] : [],
    },
  });
  state.pc = pc;
  const videoTrack = new MediaStreamTrack({ kind: "video" });
  const videoTransceiver = pc.addTransceiver(videoTrack, { direction: "sendonly" });
  let audioTrack = null;
  if (hasAudio) {
    audioTrack = new MediaStreamTrack({ kind: "audio" });
    pc.addTransceiver(audioTrack, { direction: "sendonly" });
  }

  // Browser PLI → note need for IDR; do not signal ffmpeg (SIGUSR1 kills the process).
  try {
    videoTransceiver.sender?.onPictureLossIndication?.subscribe(() => {
      maybeRequestKeyframe("pli");
    });
  } catch (err) {
    console.warn("[webrtc] PLI subscribe failed", err);
  }

  pc.connectionStateChange.subscribe((s) => {
    console.log("[webrtc] connectionState", s);
    if (!state.closed) safeSend(ws, { type: "status", message: `WebRTC: ${s}` });
  });
  pc.iceConnectionStateChange.subscribe((s) => console.log("[webrtc] iceConnectionState", s));
  pc.onIceCandidate.subscribe((candidate) => {
    if (candidate) safeSend(ws, { type: "webrtc-candidate", candidate: candidate.toJSON() });
  });

  let mediaStarted = false;
  const startMediaPipeline = async ({ codec, payloadType, audioPayloadType }) => {
    if (mediaStarted || state.closed) return;
    mediaStarted = true;
    const useCodec = codec || VIDEO_CODEC;
    const pt = payloadType || 96;
    const apt = audioPayloadType || 111;
    console.log("[webrtc] starting media pipeline", { codec: useCodec, pt, audio: hasAudio, apt });

    const rtpPort = 5004 + Math.floor(Math.random() * 1000);
    const audioRtpPort = hasAudio ? rtpPort + 2 : null;

    const dgram = await import("node:dgram");
    const udp = dgram.createSocket("udp4");
    state.udp = udp;
    udp.on("message", (buf) => {
      if (state.closed) return;
      try { videoTrack.writeRtp(RtpPacket.deSerialize(buf)); } catch {}
    });
    await new Promise((resolve, reject) => {
      udp.once("error", reject);
      udp.bind(rtpPort, "127.0.0.1", () => { udp.off("error", reject); resolve(); });
    });

    if (hasAudio && audioTrack && audioRtpPort) {
      const udpAudio = dgram.createSocket("udp4");
      state.udpAudio = udpAudio;
      udpAudio.on("message", (buf) => {
        if (state.closed) return;
        try { audioTrack.writeRtp(RtpPacket.deSerialize(buf)); } catch {}
      });
      await new Promise((resolve, reject) => {
        udpAudio.once("error", reject);
        udpAudio.bind(audioRtpPort, "127.0.0.1", () => { udpAudio.off("error", reject); resolve(); });
      });
    }

    const ffmpeg = spawnFfmpeg({
      codec: useCodec,
      display: displayInfo.display,
      rtpPort,
      payloadType: pt,
      audioSource: hasAudio ? state.audio.sourceName : null,
      audioRtpPort,
      audioPayloadType: apt,
    });
    state.ffmpeg = ffmpeg;
    ffmpeg.on("error", (err) => {
      console.error("[ffmpeg] spawn error", err);
      if (!state.closed) safeSend(ws, { type: "error", message: `ffmpeg spawn error: ${String(err?.message || err)}` });
    });
    ffmpeg.stdout.on("data", () => {});
    ffmpeg.stderr.on("data", (d) => console.error("[ffmpeg]", d.toString().slice(0, 500)));
    ffmpeg.on("exit", (code, signal) => {
      console.error("[ffmpeg] exit", { code, signal, closed: state.closed });
      if (!state.closed) safeSend(ws, { type: "error", message: `ffmpeg encerrou com código ${code}` });
    });
  };

  ws.on("message", async (raw) => {
    if (state.closed) return;
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    try {
      if (msg.type === "webrtc-offer") {
        const desc = msg.sdp;
        await pc.setRemoteDescription(new RTCSessionDescription(desc.sdp || desc, desc.type || "offer"));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        safeSend(ws, { type: "webrtc-answer", sdp: pc.localDescription });
        const video = detectNegotiatedVideo(pc.localDescription?.sdp || "");
        const audio = detectNegotiatedAudio(pc.localDescription?.sdp || "");
        await startMediaPipeline({
          ...video,
          audioPayloadType: audio.payloadType,
        }).catch((e) => console.error("[webrtc] pipeline error", e));
      } else if (msg.type === "webrtc-candidate" && msg.candidate) {
        try { await pc.addIceCandidate(msg.candidate); } catch {}
      } else if (msg.type === "webrtc-stats") {
        const packetsLost = Number(msg.packetsLost) || 0;
        const rtt = msg.rtt != null ? Number(msg.rtt) : null;
        const framesDropped = msg.framesDropped != null ? Number(msg.framesDropped) : null;
        const deltaLost = packetsLost - state.lastPacketsLost;
        state.lastPacketsLost = packetsLost;
        console.log("[webrtc] client stats", { packetsLost, deltaLost, rtt, framesDropped });
        if (deltaLost >= 5) maybeRequestKeyframe(`packetsLost+${deltaLost}`);
        if (!state.closed && (rtt != null || framesDropped != null || packetsLost > 0)) {
          const parts = [];
          if (rtt != null && Number.isFinite(rtt)) parts.push(`rtt=${Math.round(rtt)}ms`);
          if (packetsLost > 0) parts.push(`lost=${packetsLost}`);
          if (framesDropped != null && framesDropped > 0) parts.push(`dropped=${framesDropped}`);
          if (parts.length) safeSend(ws, { type: "status", message: `Stats: ${parts.join(" · ")}` });
        }
      } else if (msg.type === "webrtc-request-keyframe") {
        maybeRequestKeyframe("client");
      } else {
        await handleInputMessage(ws, msg);
      }
    } catch (err) {
      console.error("[webrtc] message error", err);
    }
  });

  safeSend(ws, { type: "status", message: `Navegando para ${targetUrl}...` });
  // Garante a URL alvo na janela --app (sem abas/omnibox).
  await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  safeSend(ws, { type: "meta", viewport: VIEWPORT, url: page.url() });
  safeSend(ws, {
    type: "status",
    message: `Sessão pronta (WebRTC, ${VIDEO_CODEC}${hasAudio ? ", áudio→cliente" : ", sem áudio"}). Aguardando negociação...`,
  });
  safeSend(ws, { type: "webrtc-ready", codec: VIDEO_CODEC, audio: hasAudio });
}
