import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";

/**
 * Creates a PipeWire virtual sink that does NOT play on host speakers.
 * Chrome plays into `sinkName`; ffmpeg captures from `sourceName`.
 */
export async function createVirtualAudio() {
  const id = randomBytes(4).toString("hex");
  const sinkName = `ob-${id}-sink`;
  const sourceName = `ob-${id}-source`;

  const proc = spawn(
    "pw-loopback",
    [
      "-n",
      `ob-${id}`,
      "--capture-props",
      `media.class=Audio/Sink node.name=${sinkName}`,
      "--playback-props",
      `media.class=Audio/Source node.name=${sourceName} node.passive=true`,
    ],
    { stdio: "ignore" },
  );

  await new Promise((resolve, reject) => {
    const t = setTimeout(resolve, 400);
    proc.once("error", (err) => {
      clearTimeout(t);
      reject(err);
    });
    proc.once("exit", (code) => {
      clearTimeout(t);
      reject(new Error(`pw-loopback exited with code ${code}`));
    });
  });

  return {
    sinkName,
    sourceName,
    proc,
    async destroy() {
      try {
        proc.kill("SIGTERM");
      } catch {}
    },
  };
}
