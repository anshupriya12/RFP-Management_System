# One image for all three backend processes; docker-compose.yml picks the command:
#   node src/api.js | node src/worker.js | node src/mailIngest.js | node scripts/migrate.js up
FROM node:20-slim

WORKDIR /app
ENV NODE_ENV=production

# Dependencies first, so this layer is reused when only the source changes.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY migrations ./migrations
COPY scripts ./scripts

# Received emails and attachments (STORAGE_DIR, default /app/storage). docker-compose.yml mounts a
# volume here; Docker copies this folder's owner into a new volume, so the node user can write.
RUN mkdir -p /app/storage && chown node:node /app/storage

# The official image's unprivileged user.
USER node

# Run node directly (not `npm start`), so SIGTERM from `docker stop` reaches the process
# and the graceful shutdown in src/process/lifecycle.js runs.
CMD ["node", "src/api.js"]
