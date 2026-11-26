import fs from "node:fs";
import { VIDEO_CODEC, VIEWPORT } from "./config.js";
import { safeSend } from "./utils.js";
import { getDisplay } from "./display.js";
import { createBrowserSession, attachPageInstrumentation } from "./browser.js";
import { handleInputMessage } from "./input.js";
import { spawnFfmpeg } from "./ffmpeg.js";

function detectNegotiatedCodec(sdp) {
  const match = /a=rtpmap:(\d+)\s+(H264|VP8|VP9|AV1)\//i.exec(sdp || "");
  if (!match) return VIDEO_CODEC;
  const name = match[2].toUpperCase();
  if (name === "H264") return "h264";
  if (name === "VP8") return "vp8";
  if (name === "AV1") return "av1";
  return VIDEO_CODEC;
}

export async function startWebrtcSession(ws, targetUrl) {
  let RTCPeerConnection, RTCSessionDescription, MediaStreamTrack, RtpPacket;
  try {
    const werift = await import("werift");
    RTCPeerConnection = werift.RTCPeerConnection;
    RTCSessionDescription = werift.RTCSessionDescription;
    MediaStreamTrack = werift.MediaStreamTrack;
    RtpPacket = werift.RtpPacket;
  } catch {
    safeSend(ws, { type: "error", message: "Modo WebRTC requer o pacote 'werift'. Instale com: npm install werift" });
    ws.close();
    return;
  }

  const state = {
    closed: false,
    context: null,
    page: null,
    userDataDir: null,
    ffmpeg: null,
    pc: null,
    udp: null,
    xvfb: null,
  };
  const cleanup = async () => {
    if (state.closed) return;
    state.closed = true;
    try { clearInterval(state.statsInterval); } catch {}
    try { state.udp?.close(); } catch {}
    try { state.pc?.close(); } catch {}
    try { state.ffmpeg?.kill("SIGKILL"); } catch {}
    try { await state.context?.close(); } catch {}
    try { state.xvfb?.kill("SIGKILL"); } catch {}
    if (state.userDataDir) {
      try { fs.rmSync(state.userDataDir, { recursive: true, force: true }); } catch {}
    }
  };
  ws.on("close", () => { cleanup().catch(console.error); });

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

  const { context, page, userDataDir } = await createBrowserSession(
    displayInfo.display,
    targetUrl,
  );
  state.context = context;
  state.page = page;
  state.userDataDir = userDataDir;
  await attachPageInstrumentation(ws, context, page, state);

  const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
  state.pc = pc;
  const track = new MediaStreamTrack({ kind: "video" });
  pc.addTransceiver(track, { direction: "sendonly" });

  pc.connectionStateChange.subscribe((s) => {
    console.log("[webrtc] connectionState", s);
    if (!state.closed) safeSend(ws, { type: "status", message: `WebRTC: ${s}` });
  });
  pc.iceConnectionStateChange.subscribe((s) => console.log("[webrtc] iceConnectionState", s));
  pc.onIceCandidate.subscribe((candidate) => {
    if (candidate) safeSend(ws, { type: "webrtc-candidate", candidate: candidate.toJSON() });
  });

  let mediaStarted = false;
  const startMediaPipeline = async (negotiatedCodec) => {
    if (mediaStarted || state.closed) return;
    mediaStarted = true;
    const codec = negotiatedCodec || VIDEO_CODEC;
    console.log("[webrtc] starting media pipeline with codec", codec);

    const rtpPort = 5004 + Math.floor(Math.random() * 1000);
    const payloadType = 96;

    const ffmpeg = spawnFfmpeg({ codec, display: displayInfo.display, rtpPort, payloadType });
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

    const dgram = await import("node:dgram");
    const udp = dgram.createSocket("udp4");
    state.udp = udp;
    udp.on("message", (buf) => {
      if (state.closed) return;
      try { track.writeRtp(RtpPacket.deSerialize(buf)); } catch {}
    });
    await new Promise((resolve, reject) => {
      udp.once("error", reject);
      udp.bind(rtpPort, "127.0.0.1", () => { udp.off("error", reject); resolve(); });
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
        const negotiated = detectNegotiatedCodec(pc.localDescription?.sdp || "");
        await startMediaPipeline(negotiated).catch((e) => console.error("[webrtc] pipeline error", e));
      } else if (msg.type === "webrtc-candidate" && msg.candidate) {
        try { await pc.addIceCandidate(msg.candidate); } catch {}
      } else {
        await handleInputMessage(ws, page, msg);
      }
    } catch (err) {
      console.error('[webrtc] message error', err);
    }
  });

  safeSend(ws, { type: "status", message: `Navegando para ${targetUrl}...` });
  // Garante a URL alvo na janela --app (sem abas/omnibox).
  await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  safeSend(ws, { type: "meta", viewport: VIEWPORT, url: page.url() });
  safeSend(ws, { type: "status", message: `Sessão pronta (WebRTC, ${VIDEO_CODEC}). Aguardando negociação...` });
  safeSend(ws, { type: "webrtc-ready", codec: VIDEO_CODEC });
}
