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
cp .env.example .env   # se ainda não tiver .env
docker compose up --build
```

Abra: `http://localhost:4040/?url=https://example.com`

## Rodar localmente

Pré-requisitos: Node.js 20+, npm, `ffmpeg`, `Xvfb` e um Chrome/Chromium. Se o Playwright browser não estiver instalado, use `CHROME_PATH`.

```bash
npm install
CHROME_PATH=/usr/bin/google-chrome-stable npm start
```

## Deploy GCP (VM)

Mesmo fluxo do `video-call-server`: firewall + IP estático + Ubuntu 22.04 + Docker + systemd + Caddy (HTTPS).

### Pré-requisitos

1. `gcloud` autenticado na conta com acesso ao projeto (`GCP_ACCOUNT` no `.env`)
2. Domínio `SERVICE_DOMAIN` livre (ex.: `browser-capture.ruxailab.com`)
3. `.env` preenchido (veja `.env.example`)

### Criar VM e instalar

```bash
chmod +x scripts/*.sh scripts/gcp/*.sh
./scripts/configure.sh
./scripts/gcp/create-vm.sh
```

O script:

1. Cria regras de firewall (TCP 80/443/`PORT`, UDP `ICE_PORT_MIN–ICE_PORT_MAX`)
2. Reserva IP estático e imprime o DNS a configurar
3. Cria a VM com cloud-init (Docker)
4. Faz upload do código e sobe o serviço via systemd

**Antes do Caddy emitir certificado**, aponte o DNS:

```text
browser-capture.ruxailab.com -> <STATIC_IP>
```

### Redeploy (código/config)

```bash
./scripts/gcp/deploy.sh
```

### Manual (VM já existente)

```bash
./scripts/configure.sh
# empacota e sobe via gcloud scp + install.sh
./scripts/gcp/deploy.sh
```

### Frontend (RUXAILAB)

```env
VUE_APP_BROWSER_SIGNAL_CAPTURE_ENABLED=true
VUE_APP_BROWSER_SIGNAL_CAPTURE_URL=https://browser-capture.ruxailab.com
```

### Comandos úteis na VM

```bash
sudo systemctl status browser-signal-capture
sudo docker compose -f /opt/browser-signal-capture/docker-compose.gcp.yaml logs -f
sudo systemctl restart browser-signal-capture
curl -fsS https://browser-capture.ruxailab.com/health
```

### Portas (GCP)

| Porta | Protocolo | Uso |
|-------|-----------|-----|
| 80 | TCP | ACME / Let's Encrypt |
| 443 | TCP | HTTPS + WSS (Caddy) |
| 4040 | TCP | App direta (debug) |
| 50000–50100 | UDP | WebRTC ICE |

Machine type sugerido: `e2-standard-2` (Chromium + ffmpeg). `e2-micro` é insuficiente.

## Limitações

- **PoC**: sem autenticação, sem fila/escala multiusuário, sem hardening de produção.
- **WebRTC best-effort**: a negociação usa `werift` + RTP gerado por `ffmpeg`; pode exigir ajustes conforme rede/codec/browser.
- **Input**: teclado/IME/clipboard/drag-drop não estão totalmente cobertos.
- **Latência/qualidade**: depende de CPU, rede, codec, bitrate e resolução. O pipeline já usa flags `nobuffer`/`low_delay`, GOP curto, coalescing de mouse e `playoutDelayHint=0` no cliente. Em perda de pacotes, o servidor tenta pedir keyframe (PLI / stats).
