FROM node:20-bookworm-slim
ENV NODE_ENV=production PYTHON=python3 PIP_BREAK_SYSTEM_PACKAGES=1 BRIDGE_WORKERS=1
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pip libatomic1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt ./
RUN pip3 install --no-cache-dir -r requirements.txt && python3 -m playwright install --with-deps chromium && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
EXPOSE 3000
CMD ["node", "server.js"]
