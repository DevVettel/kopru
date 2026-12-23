# syntax=docker/dockerfile:1
#
# Köprü REST sunucusu imajı. Depo kökünden derlenir:
#
#   docker build -f packages/server/Dockerfile -t kopru-server .
#
# Derleme aşaması paketleri npm'e yayımlanacak tarball'lar olarak üretir; çalışma aşaması
# bu tarball'ları npm ile kurar. Böylece imaj, npm'den kurulan paketlerle aynı içeriği
# çalıştırır ve kaynak kod, geliştirme bağımlılıkları veya pnpm içermez.

ARG NODE_VERSION=22

# ---------------------------------------------------------------------------
# 1. Derleme: bağımlılıkları kur, paketleri derle, tarball'ları üret
# ---------------------------------------------------------------------------
# Tarball'lar yalnızca JavaScript içerir; çok platformlu derlemede bu aşama öykünme (QEMU)
# olmadan, derleyen makinenin mimarisinde bir kez çalışır.
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-slim AS build
WORKDIR /repo
RUN corepack enable

COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@kopru/server... --output-logs=errors-only

# Sunucu ve imaja dahil edilen sağlayıcılar.
RUN mkdir /tarballs && for dir in core payment-iyzico payment-paytr cargo-yurtici cargo-aras server; do \
      (cd "packages/$dir" && pnpm pack --pack-destination /tarballs >/dev/null) || exit 1; \
    done && ls /tarballs

# Tarball'ları bağımlılık olarak kullanan çalışma projesi. `overrides`, sağlayıcıların
# @kopru/core bağımlılığını da yerel tarball'a yönlendirir (sürümler henüz npm'de olmayabilir).
RUN node -e ' \
  const fs = require("node:fs"); \
  const deps = {}; \
  for (const file of fs.readdirSync("/tarballs")) { \
    const name = "@kopru/" + file.replace(/^kopru-/, "").replace(/-\d+\.\d+\.\d+.*\.tgz$/, ""); \
    deps[name] = "file:/tarballs/" + file; \
  } \
  const manifest = { name: "kopru-server-image", private: true, dependencies: deps, overrides: deps }; \
  fs.writeFileSync("/tarballs/package.json", JSON.stringify(manifest, null, 2)); \
  console.log(manifest);'

# ---------------------------------------------------------------------------
# 2. Çalışma: yalnızca üretim bağımlılıkları, root olmayan kullanıcı
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-slim AS runtime
# `source`, GHCR'deki paketi depoya bağlar.
LABEL org.opencontainers.image.source="https://github.com/DevVettel/kopru" \
      org.opencontainers.image.title="kopru-server" \
      org.opencontainers.image.description="Köprü JSON/REST sunucusu" \
      org.opencontainers.image.licenses="MIT"
WORKDIR /app

COPY --from=build /tarballs/package.json ./package.json
RUN --mount=type=bind,from=build,source=/tarballs,target=/tarballs \
    NPM_CONFIG_UPDATE_NOTIFIER=false npm install --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force

ENV NODE_ENV=production \
    PATH=/app/node_modules/.bin:$PATH \
    KOPRU_SERVER_HOST=0.0.0.0 \
    KOPRU_SERVER_PORT=3000

# Dosyalar root'a aittir ve salt okunurdur; süreç `node` kullanıcısıyla çalışır.
USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.KOPRU_SERVER_PORT || 3000) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# Konfigürasyon ortam değişkenleriyle veya /app/kopru.config.json (ya da KOPRU_CONFIG) ile verilir.
ENTRYPOINT ["kopru-server"]
