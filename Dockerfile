# Node 24 (con soporte hasta abril de 2028) trae SQLite y WebSocket incluidos: la base de datos y la casa en vivo no necesitan nada más
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY public ./public
RUN mkdir -p /data
ENV DATA_DIR=/data PORT=3000
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "server/index.js"]
