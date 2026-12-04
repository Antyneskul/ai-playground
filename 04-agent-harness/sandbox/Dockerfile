# Runs a task's tests. The task copy is mounted read-only at /runner/work and the
# container is started without network; dependencies are installed at build time.
FROM node:24-slim
WORKDIR /runner
RUN npm install --no-fund --no-audit vitest@5.1.2 && chown -R node:node /runner
COPY vitest.config.mjs run-tests.sh ./
RUN mkdir work
USER node
CMD ["sh", "/runner/run-tests.sh"]
