FROM node:20-alpine

WORKDIR /app

# Copy dependency manifests first for layer caching
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

# Copy application source
COPY . .

EXPOSE 3000

ENV PORT=3000

CMD ["node", "server/index.js"]
