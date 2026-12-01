import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { VIEWPORT } from "./config.js";
import { safeSend } from "./utils.js";

export async function createBrowserSession(display, startUrl = "about:blank", options = {}) {
  const executablePath = process.env.CHROME_PATH || undefined;
  const browserEnv = { ...process.env, DISPLAY: display };
  // Força X11 para capturar via Xvfb/x11grab; evita que o Chrome abra no Wayland do host.
  delete browserEnv.WAYLAND_DISPLAY;
  delete browserEnv.XDG_SESSION_TYPE;
  // Route Chrome audio to a virtual sink so it does not play on host speakers.
  if (options.pulseSink) {
    browserEnv.PULSE_SINK = options.pulseSink;
  }

  // Perfil temporário: launchPersistentContext abre UMA janela (modo --app),
  // sem abas/barra de endereço — evita "navegador dentro de navegador".
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ob-chrome-"));

  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    ...(executablePath ? { executablePath } : {}),
    ignoreDefaultArgs: ["--enable-automation"],
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
      "--window-position=0,0",
      // Modo app + kiosk: sem abas, sem omnibox, sem chrome do Chromium.
      `--app=${startUrl}`,
      "--kiosk",
      "--disable-infobars",
      "--no-first-run",
      "--no-default-browser-check",
      "--ozone-platform=x11",
      "--disable-background-networking",
      "--disable-sync",
      "--disable-features=Translate,TranslateUI,AutomationControlled",
      "--disable-extensions",
      "--metrics-recording-only",
      // If no virtual sink is available, keep host silent (no remote audio either).
      ...(options.pulseSink ? [] : ["--mute-audio"]),
    ],
    viewport: VIEWPORT,
    locale: "pt-BR",
    env: browserEnv,
  });

  // Usa a janela --app; fecha páginas extras que o Playwright possa abrir com UI.
  const pages = context.pages();
  const page = pages[0] || (await context.newPage());
  for (const extra of pages.slice(1)) {
    try {
      await extra.close();
    } catch {}
  }
  return { context, page, userDataDir };
}

export async function attachPageInstrumentation(ws, context, page, state) {
  await context.exposeFunction("__reportSignal", (signal) => {
    if (state.closed) return;
    if (
      signal?.kind === "mousemove" ||
      signal?.kind === "click" ||
      signal?.kind === "input" ||
      signal?.kind === "submit"
    ) {
      state.mouseLogger?.log({ source: "browser", ...signal });
      return;
    }
    console.log("[browser] page signal", signal);
  });

  await context.addInitScript(() => {
    const send = (payload) => {
      try {
        window.__reportSignal(payload);
      } catch {}
    };
    const summarize = (el) => {
      if (!el || !el.tagName) return null;
      return {
        tag: el.tagName.toLowerCase(),
        id: el.id || undefined,
        name: el.getAttribute?.("name") || undefined,
        type: el.getAttribute?.("type") || undefined,
        text:
          (el.innerText || el.value || "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 80) || undefined,
      };
    };
    let lastMove = 0;
    window.addEventListener(
      "mousemove",
      (e) => {
        const now = performance.now();
        if (now - lastMove < 100) return;
        lastMove = now;
        send({ kind: "mousemove", x: e.clientX, y: e.clientY });
      },
      { passive: true },
    );
    window.addEventListener(
      "click",
      (e) => {
        send({
          kind: "click",
          x: e.clientX,
          y: e.clientY,
          button: ["left", "middle", "right"][e.button] || "left",
          target: summarize(e.target),
        });
      },
      true,
    );
    window.addEventListener(
      "input",
      (e) => {
        const t = e.target;
        send({
          kind: "input",
          target: summarize(t),
          valueLength: typeof t?.value === "string" ? t.value.length : undefined,
        });
      },
      true,
    );
    document.addEventListener(
      "submit",
      (e) => {
        send({ kind: "submit", target: summarize(e.target) });
      },
      true,
    );
  });

  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) {
      safeSend(ws, { type: "meta", viewport: VIEWPORT, url: frame.url() });
    }
  });
}
