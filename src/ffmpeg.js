import { spawn } from "node:child_process";
import { VIEWPORT } from "./config.js";

export function codecArgs(codec) {
  const gop = String(Number(process.env.VIDEO_GOP || 15));
  const bitrate = process.env.VIDEO_BITRATE || "3M";
  const maxrate = process.env.VIDEO_MAXRATE || bitrate;
  const bufsize = process.env.VIDEO_BUFSIZE || "1M";
  const crf = process.env.VIDEO_CRF;

  if (codec === "h264") {
    const preset = process.env.VIDEO_PRESET || "ultrafast";
    const tune = process.env.VIDEO_TUNE || "zerolatency";
    const profile = process.env.VIDEO_PROFILE || "baseline";
    const args = [
      "-c:v", "libx264",
      "-preset", preset,
      "-tune", tune,
      "-profile:v", profile,
      "-g", gop,
      "-keyint_min", gop,
      "-sc_threshold", "0",
      "-bf", "0",
      "-pix_fmt", "yuv420p",
      "-b:v", bitrate,
      "-maxrate", maxrate,
      "-bufsize", bufsize,
      // Stable GOP + faster recovery after loss (short IDR + intra-refresh).
      "-x264-params", `scenecut=0:keyint=${gop}:min-keyint=${gop}:intra-refresh=1:sliced-threads=1`,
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
      "-error-resilient", "1",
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

export function spawnFfmpeg({
  codec,
  display,
  rtpPort,
  payloadType,
  audioSource = null,
  audioRtpPort = null,
  audioPayloadType = 111,
}) {
  const fps = String(Number(process.env.STREAM_FPS || 30));
  const audioBitrate = process.env.AUDIO_BITRATE || "96k";
  const withAudio = Boolean(audioSource && audioRtpPort);

  const ffmpegArgs = [
    "-loglevel", "error",
    // Low-latency capture: skip demux buffering and shrink probe time.
    "-fflags", "nobuffer",
    "-flags", "low_delay",
    "-probesize", "32",
    "-analyzeduration", "0",
    "-f", "x11grab",
    "-draw_mouse", "0",
    "-video_size", `${VIEWPORT.width}x${VIEWPORT.height}`,
    "-framerate", fps,
    "-i", `${display}+0,0`,
  ];

  if (withAudio) {
    ffmpegArgs.push(
      "-f", "pulse",
      "-fragment_size", "512",
      "-i", audioSource,
    );
  }

  // Video output
  ffmpegArgs.push(
    "-map", "0:v",
    "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2",
    ...codecArgs(codec),
    "-payload_type", String(payloadType),
    "-flush_packets", "1",
    "-f", "rtp",
    `rtp://127.0.0.1:${rtpPort}?pkt_size=1200`,
  );

  if (withAudio) {
    ffmpegArgs.push(
      "-map", "1:a",
      "-c:a", "libopus",
      "-application", "lowdelay",
      "-frame_duration", "20",
      "-b:a", audioBitrate,
      "-ar", "48000",
      "-ac", "2",
      "-payload_type", String(audioPayloadType),
      "-flush_packets", "1",
      "-f", "rtp",
      `rtp://127.0.0.1:${audioRtpPort}?pkt_size=1200`,
    );
  }

  console.log("[ffmpeg] spawning", ffmpegArgs.join(" "));
  return spawn("ffmpeg", ffmpegArgs, {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, DISPLAY: display },
  });
}

/**
 * ffmpeg CLI has no portable mid-stream IDR signal — SIGUSR1 terminates the process.
 * Recovery relies on short GOP + intra-refresh already configured above.
 * Returns true when the encoder process is still alive (request acknowledged as logged).
 */
export function requestKeyframe(ffmpeg) {
  if (!ffmpeg || ffmpeg.killed || ffmpeg.exitCode != null) return false;
  return true;
}
