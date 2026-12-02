FROM mcr.microsoft.com/playwright:v1.52.0-noble

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg xvfb \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm install --omit=dev

COPY server.js ./
COPY src ./src
COPY public ./public

ENV PORT=4040
ENV VIDEO_CODEC=h264
EXPOSE 4040

# Env vars come from compose/cloud-init; do not require a baked .env file.
CMD ["node", "server.js"]
