# syntax=docker/dockerfile:1.7

FROM node:22-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci

FROM deps AS build
COPY nest-cli.json tsconfig*.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine AS runtime
WORKDIR /app
# Só o node roda na imagem final: atualiza os pacotes do Alpine e remove npm, yarn e corepack,
# que trazem dependências próprias com vulnerabilidades e não são usados em execução.
RUN apk upgrade --no-cache && \
	rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
		/usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/corepack
# ffmpeg/ffprobe para extrair os frames; /trabalho recebe o emptyDir do pod (vídeo e frames temporários).
RUN apk add --no-cache ffmpeg && mkdir -p /trabalho && chown node:node /trabalho
ENV NODE_ENV=production
ENV DIRETORIO_TRABALHO=/trabalho
COPY --chown=node:node package*.json ./
COPY --chown=node:node --from=build /app/node_modules ./node_modules
COPY --chown=node:node --from=build /app/dist ./dist
COPY --chown=node:node contratos ./contratos
USER node
EXPOSE 3003
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- "http://127.0.0.1:${PORT:-3003}/health" || exit 1
CMD ["node", "dist/main.js"]
