# shiphip: read-only Internet Archive MCP server.
# Default: Streamable HTTP on port 8787 (/mcp). Because the container listens on 0.0.0.0,
# a bearer token is required:  docker run -e IA_HTTP_TOKEN=<long-random-secret> -p 8787:8787 shiphip
# For stdio (MCP clients that launch the server):  docker run -i --rm shiphip serve
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --ignore-scripts
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production \
    IA_DATA_DIR=/data \
    IA_HTTP_HOST=0.0.0.0 \
    IA_HTTP_PORT=8787
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json LICENSE README.md ./
RUN rm -rf dist/test && mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8787/healthz || exit 1
ENTRYPOINT ["node", "dist/cli.js"]
CMD ["serve", "--http"]
