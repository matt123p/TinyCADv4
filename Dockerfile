# Uses the qualified engine and renderer for this CPU. See docs/self-hosted-container.md.
FROM node:24-trixie-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
# Only install the server runtime subset of the locked dependency tree.
RUN node -e "const p=require('./package.json'); const names=['@zip.js/zip.js','common-xml-features','ignore','proper-lockfile','jose']; p.dependencies=Object.fromEntries(names.map(k=>[k,p.dependencies[k]])); delete p.devDependencies; require('fs').writeFileSync('package.json',JSON.stringify(p))" \
 && npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-trixie-slim
WORKDIR /app
# Apply Debian fixes released since the base image was built. Only the
# dependencies stage needs npm and its bundled dependencies.
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-install-recommends \
 && apt-get install -y --no-install-recommends \
      git ca-certificates libsndfile1 libsamplerate0 tini \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx \
 && install -d -o node -g node /workspace
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json license.md ./
COPY electron/ ./electron/
COPY server/ ./server/
COPY shared/ ./shared/
COPY chatgpt/ ./chatgpt/
COPY build/workspace-web/ ./build/workspace-web/
COPY build/engines/native/ ./ngspice/
RUN node -e "const m=require('./ngspice/manifest.json'); if (m.arch!==process.arch || m.platform!==process.platform) throw Error('Wrong engine target'); require('fs').chmodSync('ngspice/'+m.helper, 0o755)"
ENV NODE_ENV=production TINYCAD_WORKSPACE=/workspace TINYCAD_HOST=0.0.0.0 PORT=8080 \
    TINYCAD_NATIVE_ENGINE_DIR=/app/ngspice TINYCAD_GIT=1 \
    GIT_AUTHOR_NAME=TinyCAD GIT_AUTHOR_EMAIL=tinycad@localhost
USER node
EXPOSE 8080
HEALTHCHECK --interval=20s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1))"
ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["node","server/workspace.mjs"]
