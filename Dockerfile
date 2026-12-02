# Node base pinned to the already supplied release evidence. Docker staging is still required.
ARG NODE_IMAGE=node:24.22.1-alpine@sha256:06d7adf3e0ef61a13f1d28682726366f97a15aa1888c934d3ecec86c33918b53
FROM ${NODE_IMAGE} AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
FROM dependencies AS web-build
ENV VITE_APP_BASE_PATH=/power-tool/
COPY index.html vite.config.js ./
COPY src ./src
COPY server/approval-validity.js ./server/approval-validity.js
RUN npm run build
FROM dependencies AS production-dependencies
RUN npm prune --omit=dev --ignore-scripts --no-audit --no-fund
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=256
WORKDIR /app
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node api ./api
COPY --chown=node:node bridge ./bridge
COPY --chown=node:node shared ./shared
COPY --chown=node:node worker ./worker
COPY --chown=node:node server ./server
COPY --from=web-build --chown=node:node /app/dist ./dist
RUN mkdir /queue && chown node:node /queue
USER node
FROM runtime AS api
EXPOSE 5057
CMD ["node","api/gateway.mjs"]
FROM runtime AS bridge
EXPOSE 5065
CMD ["node","bridge/server.mjs"]
FROM runtime AS worker
CMD ["node","worker/main.mjs"]
