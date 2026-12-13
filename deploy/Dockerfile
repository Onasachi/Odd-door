# Odd Door on a server: the app (Next.js, `next start`) and the keeper (scripts/keeper.ts under
# Hardhat), as two images from the repo root:
#
#   docker build -f deploy/Dockerfile --target app    -t odddoor-app .
#   docker build -f deploy/Dockerfile --target keeper -t odddoor-keeper .
#
# See deploy/README.md.

# ---- app ---------------------------------------------------------------------------------------
FROM node:22-bookworm-slim AS app-build
WORKDIR /srv/app
ENV NEXT_TELEMETRY_DISABLED=1
COPY app/package.json app/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY app/ ./
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS app
WORKDIR /srv/app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=app-build --chown=node:node /srv/app ./
USER node
EXPOSE 3000
CMD ["node_modules/.bin/next", "start"]

# ---- keeper ------------------------------------------------------------------------------------
FROM node:22-bookworm-slim AS keeper
WORKDIR /srv/contracts
COPY contracts/package.json contracts/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY contracts/ ./
COPY scripts/ ../scripts/
# Compiled here, so that the keeper starts without downloading a compiler.
RUN node_modules/.bin/hardhat compile && chown -R node:node /srv
USER node
CMD ["node_modules/.bin/hardhat", "run", "../scripts/keeper.ts", "--network", "sepolia"]
