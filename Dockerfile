FROM node:18-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV MADM_ARMAZENAMENTO_API_HOST=0.0.0.0
ENV MADM_ARMAZENAMENTO_API_PORT=3008

COPY package*.json ./
RUN npm ci --omit=dev

COPY --chown=node:node . .
RUN mkdir -p /app/armazem/dados && chown -R node:node /app/armazem

USER node

EXPOSE 3008

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3008/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
