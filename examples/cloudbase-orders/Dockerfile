# Build outside the image with the candidate tarballs. Use the staged directory only.
FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY archives/ archives/
# Vite is both a dev dependency and an optional Router peer.
RUN npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund
COPY --chown=node:node dist/ dist/
COPY --chown=node:node dist-public/ dist-public/
COPY start.sh ./
ENV OPEN_ELEMENT_HOST=0.0.0.0 PORT=8080
EXPOSE 8080
USER node
CMD ["sh", "start.sh"]
