import { chromium } from "playwright";
import { VIEWPORT } from "./config.js";
import { safeSend } from "./utils.js";

export async function createBrowserSession(display) {
  const executablePath = process.env.CHROME_PATH || undefined;
  const browserEnv = { ...process.env, DISPLAY: display };
  // Força X11 para capturar via Xvfb/x11grab; evita que o Chrome abra no Wayland do host.
  delete browserEnv.WAYLAND_DISPLAY;
  delete browserEnv.XDG_SESSION_TYPE;

  const browser = await chromium.launch({
    headless: false,
    ...(executablePath ? { executablePath } : {}),
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
      "--kiosk",
      "--disable-infobars",
      "--no-first-run",
      "--no-default-browser-check",
      "--ozone-platform=x11",
    ],
    env: browserEnv,
  });
  const context = await browser.newContext({
    viewport: VIEWPORT,
    locale: "pt-BR",
  });
  return { browser, context };
}

export async function attachPageInstrumentation(ws, context, page, state) {
  await context.exposeFunction("__reportSignal", (signal) => {
    if (!state.closed) console.log('[browser] page signal', signal);
  });

  await context.addInitScript(() => {
    const send = (payload) => { try { window.__reportSignal(payload); } catch {} };
    const summarize = (el) => {
      if (!el || !el.tagName) return null;
      return {
        tag: el.tagName.toLowerCase(),
        id: el.id || undefined,
        name: el.getAttribute?.("name") || undefined,
        type: el.getAttribute?.("type") || undefined,
        text: (el.innerText || el.value || "").replace(/\s+/g, " ").trim().slice(0, 80) || undefined,
      };
    };
    let lastMove = 0;
    window.addEventListener("mousemove", (e) => {
      const now = performance.now();
      if (now - lastMove < 100) return;
      lastMove = now;
      send({ kind: "mousemove", x: e.clientX, y: e.clientY });
    }, { passive: true });
    window.addEventListener("input", (e) => {
      const t = e.target;
      send({ kind: "input", target: summarize(t), valueLength: typeof t?.value === "string" ? t.value.length : undefined });
    }, true);
    document.addEventListener("submit", (e) => {
      send({ kind: "submit", target: summarize(e.target) });
    }, true);
  });

  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) {
      safeSend(ws, { type: "meta", viewport: VIEWPORT, url: frame.url() });
    }
  });
}
