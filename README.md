# OpenBrowser PoC

PoC de **browser remoto via WebRTC**: o servidor sobe um Chromium controlado pelo Playwright, captura a tela com `ffmpeg` (`x11grab`, sem dupla compressão JPEG), e transmite para o cliente por WebRTC. A página abre em tela cheia pelo parâmetro `?url=...`.

## Como funciona

1. `index.html` lê `?url=<alvo>`, conecta em `ws://.../ws?url=<alvo>` e faz a negociação WebRTC.
2. `server.js` inicia Xvfb (se necessário), abre Chromium/Playwright, navega até a URL e captura a tela com `ffmpeg -f x11grab`.
3. O vídeo é codificado (H.264/VP8/AV1) e enviado por WebRTC (`werift` + RTP).
4. O cliente renderiza o `<video>` em tela cheia e envia mouse/teclado/scroll por WebSocket; o servidor despacha para o Playwright.

## Variáveis de ambiente

```bash
VIDEO_CODEC=h264       # h264 | vp8 | av1 (preferir h264 para baixa latência)
CHROME_PATH=...        # opcional: Chrome/Chromium do sistema
PORT=3000

VIEWPORT_WIDTH=1280
VIEWPORT_HEIGHT=720
STREAM_FPS=30

VIDEO_GOP=15
VIDEO_BITRATE=3M
VIDEO_MAXRATE=3M
VIDEO_BUFSIZE=1M
VIDEO_PRESET=ultrafast
VIDEO_TUNE=zerolatency
VIDEO_PROFILE=baseline
# VIDEO_CRF=23

MOUSE_LOG_PATH=logs/mouse-events.ndjson  # arquivo NDJSON com cliques/movimentos
```

Defaults acima priorizam latência (FPS 30, GOP curto, `bufsize` pequeno, `ultrafast` + `zerolatency`). Veja também [.env.example](.env.example).

## Rodar com Docker

```bash
docker compose up --build
```

Abra: `http://localhost:3000/?url=https://example.com`

## Rodar localmente

Pré-requisitos: Node.js 20+, npm, `ffmpeg`, `Xvfb` e um Chrome/Chromium. Se o Playwright browser não estiver instalado, use `CHROME_PATH`.

```bash
npm install
CHROME_PATH=/usr/bin/google-chrome-stable npm start
```

## Limitações

- **PoC**: sem autenticação, sem fila/escala multiusuário, sem hardening de produção.
- **WebRTC best-effort**: a negociação usa `werift` + RTP gerado por `ffmpeg`; pode exigir ajustes conforme rede/codec/browser.
- **Input**: teclado/IME/clipboard/drag-drop não estão totalmente cobertos.
- **Latência/qualidade**: depende de CPU, rede, codec, bitrate e resolução. O pipeline já usa flags `nobuffer`/`low_delay`, GOP curto, coalescing de mouse e `playoutDelayHint=0` no cliente. Em perda de pacotes, o servidor tenta pedir keyframe (PLI / stats).
