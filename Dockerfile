# Build
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# Run
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    # Screenshots are up to 5 MB.
    BODY_SIZE_LIMIT=6M \
    # Orchard's ingress puts the visitor (or Cloudflare edge) address last in X-Forwarded-For.
    ADDRESS_HEADER=x-forwarded-for \
    XFF_DEPTH=1
# Also set ORIGIN (e.g. https://pawgrammed.hackclub.com) in the deployment, so URLs, cookies and
# the origin checks use the public address rather than trusting forwarded headers.
COPY --from=build --chown=node:node /app/build ./build
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/drizzle ./drizzle
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "build"]
