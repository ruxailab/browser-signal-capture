import { spawn } from "node:child_process";
import { VIEWPORT } from "./config.js";

export async function getDisplay() {
  // Por padrão usa Xvfb (display virtual em memória) para não abrir janela no desktop do host.
  // Defina USE_HOST_DISPLAY=1 para reutilizar o DISPLAY existente.
  if (process.env.USE_HOST_DISPLAY === "1" && process.env.DISPLAY) {
    return { display: process.env.DISPLAY, xvfb: null };
  }

  const displayNum = 90 + Math.floor(Math.random() * 100);
  const display = `:${displayNum}`;
  const xvfb = spawn("Xvfb", [display, "-screen", "0", `${VIEWPORT.width}x${VIEWPORT.height}x24`, "-ac", "-nolisten", "tcp"], {
    stdio: "ignore",
  });

  await new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve(), 500);
    xvfb.once("error", (err) => { clearTimeout(t); reject(err); });
    xvfb.once("exit", (code) => { clearTimeout(t); reject(new Error(`Xvfb saiu com código ${code}`)); });
  });

  return { display, xvfb };
}
