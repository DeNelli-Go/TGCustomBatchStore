FROM node:22-alpine

RUN apk add --no-cache git \
 && git clone https://github.com/shamilhabeebnelli/moss /opt/moss \
 && cd /opt/moss \
 && git checkout faa2154458be7347682e283a66f3834644c8e280

WORKDIR /app
COPY src ./src
COPY moss.manifest.moss ./

ENV STATE_PATH=/data/state.json
ENV NODE_ENV=production

CMD ["node", "/opt/moss/bin/moss.js", "/app/src/main.moss"]
