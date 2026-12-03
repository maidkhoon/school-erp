# One container serves the API and the built React app on port 4000.
# docker build -t school-erp .   then run with the env vars from server/.env.example (DATABASE_URL, JWT_SECRET, ...)
FROM node:22-alpine AS client
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/ ./
COPY --from=client /app/client/dist /app/client/dist
EXPOSE 4000
USER node
# Applies the (idempotent) schema, then starts the server
CMD ["sh", "-c", "node scripts/migrate.js && node src/index.js"]
