import { spawn } from "node:child_process";
import { VIEWPORT } from "./config.js";

export function codecArgs(codec) {
  const gop = String(Number(process.env.VIDEO_GOP || 30));
  const bitrate = process.env.VIDEO_BITRATE || "2M";
  const maxrate = process.env.VIDEO_MAXRATE || bitrate;
  const bufsize = process.env.VIDEO_BUFSIZE || "4M";
  const crf = process.env.VIDEO_CRF;

  if (codec === "h264") {
    const preset = process.env.VIDEO_PRESET || "veryfast";
    const tune = process.env.VIDEO_TUNE || "zerolatency";
    const profile = process.env.VIDEO_PROFILE || "baseline";
    const args = [
      "-c:v", "libx264",
      "-preset", preset,
      "-tune", tune,
      "-profile:v", profile,
      "-g", gop,
      "-keyint_min", gop,
      "-bf", "0",
      "-pix_fmt", "yuv420p",
      "-b:v", bitrate,
      "-maxrate", maxrate,
      "-bufsize", bufsize,
    ];
    if (crf) args.push("-crf", String(crf));
    return args;
  }

  if (codec === "vp8") {
    const cpuUsed = process.env.VIDEO_CPU_USED || "8";
    const args = [
      "-c:v", "libvpx",
      "-deadline", "realtime",
      "-cpu-used", String(cpuUsed),
      "-g", gop,
      "-keyint_min", gop,
      "-bf", "0",
      "-pix_fmt", "yuv420p",
      "-b:v", bitrate,
      "-maxrate", maxrate,
      "-bufsize", bufsize,
    ];
    if (crf) args.push("-crf", String(crf));
    return args;
  }

  const preset = process.env.VIDEO_PRESET || "12";
  return [
    "-c:v", "libsvtav1",
    "-preset", String(preset),
    "-g", gop,
    "-keyint_min", gop,
    "-bf", "0",
    "-pix_fmt", "yuv420p",
    "-b:v", bitrate,
    "-maxrate", maxrate,
    "-bufsize", bufsize,
  ];
}

export function spawnFfmpeg({ codec, display, rtpPort, payloadType }) {
  const fps = String(Number(process.env.STREAM_FPS || 20));
  const ffmpegArgs = [
    "-loglevel", "error",
    "-f", "x11grab",
    "-draw_mouse", "0",
    "-video_size", `${VIEWPORT.width}x${VIEWPORT.height}`,
    "-framerate", fps,
    "-i", `${display}+0,0`,
    "-an",
    "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2",
    ...codecArgs(codec),
    "-payload_type", String(payloadType),
    "-f", "rtp",
    `rtp://127.0.0.1:${rtpPort}?pkt_size=1200`,
  ];

  console.log("[ffmpeg] spawning", ffmpegArgs.join(" "));
  return spawn("ffmpeg", ffmpegArgs, {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, DISPLAY: display },
  });
}
