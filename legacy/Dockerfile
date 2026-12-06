FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

# Run as the unprivileged "node" user; it only needs to write to data/ and uploads/.
RUN mkdir -p data uploads && chown -R node:node data uploads
USER node

EXPOSE 3000

ENV PORT=3000
ENV NODE_ENV=production

CMD ["node", "server.js"]
