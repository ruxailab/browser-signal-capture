import { WebSocket } from "ws";

const ws = new WebSocket("ws://127.0.0.1:4040/ws?url=https%3A%2F%2Fwww.wikipedia.org%2F");

ws.on("open", () => {
  console.log("WS OPEN");
  ws.send(JSON.stringify({ type: "config", viewport: { width: 1280, height: 720 } }));
});

ws.on("message", (data) => {
  console.log("MSG:", data.toString().slice(0, 200));
});

ws.on("error", (err) => {
  console.error("WS ERROR:", err.message);
});

ws.on("close", (code) => {
  console.log("WS CLOSE:", code);
});

setTimeout(() => { ws.close(); process.exit(0); }, 5000);
