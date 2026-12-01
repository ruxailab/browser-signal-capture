import { isAllowedUrl } from "./utils.js";

/**
 * Coalesces mousemove so Playwright never queues up stale positions.
 * Clicks/wheel/keyboard still run immediately (flushing any pending move first).
 */
export function createInputHandler(page, mouseLogger = null) {
  let pendingMove = null;
  let moveFlushScheduled = false;
  let moveInFlight = false;

  const flushMove = async () => {
    moveFlushScheduled = false;
    if (!pendingMove || moveInFlight) return;
    const { x, y } = pendingMove;
    pendingMove = null;
    moveInFlight = true;
    try {
      await page.mouse.move(x, y);
    } catch (err) {
      console.error("[input] mouse.move error", err);
    } finally {
      moveInFlight = false;
      if (pendingMove && !moveFlushScheduled) {
        moveFlushScheduled = true;
        setImmediate(() => {
          flushMove().catch(() => {});
        });
      }
    }
  };

  const scheduleMove = (x, y) => {
    pendingMove = { x, y };
    if (!moveFlushScheduled && !moveInFlight) {
      moveFlushScheduled = true;
      setImmediate(() => {
        flushMove().catch(() => {});
      });
    }
  };

  const flushPendingMove = async () => {
    if (!pendingMove) return;
    const { x, y } = pendingMove;
    pendingMove = null;
    moveFlushScheduled = false;
    try {
      await page.mouse.move(x, y);
    } catch (err) {
      console.error("[input] mouse.move error", err);
    }
  };

  return async function handleInputMessage(ws, msg) {
    if (msg.type === "input") {
      const { device, action } = msg;
      if (device === "mouse") {
        const x = Number(msg.x);
        const y = Number(msg.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        if (action === "move" || action === "down" || action === "up" || action === "wheel") {
          mouseLogger?.log({
            source: "input",
            device: "mouse",
            action,
            x,
            y,
            ...(msg.button ? { button: msg.button } : {}),
            ...(action === "wheel"
              ? { deltaX: Number(msg.deltaX || 0), deltaY: Number(msg.deltaY || 0) }
              : {}),
          });
        }
        if (action === "move") {
          scheduleMove(x, y);
          return;
        }
        await flushPendingMove();
        if (action === "down") {
          await page.mouse.move(x, y);
          await page.mouse.down({ button: msg.button || "left" });
        }
        if (action === "up") {
          await page.mouse.move(x, y);
          await page.mouse.up({ button: msg.button || "left" });
        }
        if (action === "wheel") {
          await page.mouse.wheel(Number(msg.deltaX || 0), Number(msg.deltaY || 0));
        }
      }
      if (device === "keyboard") {
        if (action === "down" && typeof msg.key === "string") {
          await page.keyboard.down(msg.key);
        }
        if (action === "up" && typeof msg.key === "string") {
          await page.keyboard.up(msg.key);
        }
      }
      if (device === "text" && typeof msg.text === "string" && msg.text) {
        await page.keyboard.insertText(msg.text);
      }
    }

    if (msg.type === "navigate" && typeof msg.url === "string" && isAllowedUrl(msg.url)) {
      await page.goto(msg.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    }
  };
}
