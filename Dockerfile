FROM node:22-alpine

# No npm dependencies: the app uses only Node's standard library.
ENV NODE_ENV=production \
    DATA_DIR=/data \
    APP=server \
    PORT=8080

RUN apk add --no-cache tzdata \
    && mkdir -p /data && chown node:node /data

WORKDIR /srv
COPY lib/ ./lib/
COPY site/ ./site/
COPY admin/ ./admin/
COPY build.mjs server.mjs admin.mjs ./

USER node
EXPOSE 8080 8095

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# APP=server serves the stats page and runs the daily refresh; APP=admin serves the configuration page.
CMD ["sh", "-c", "exec node /srv/${APP}.mjs"]
