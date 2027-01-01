# A vampiric starter image with Bun and blood-bun added. Run from the repository root.
#   docker build -t vampiric-starter --target starter -f tools/live/Dockerfile .      (in a vampiric checkout)
#   docker build -t starter-bun -f test/starter/Dockerfile .
#   docker run --rm --init --network none starter-bun                                  runs the checks
# To work in a project instead, replace the last command with `vampiric start /work/demo --container`.
ARG STARTER=vampiric-starter
FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS bun

FROM bun AS tool
WORKDIR /opt/blood-bun
COPY package.json bun.lock *.blood ./
COPY js/ ./js/
RUN bun install --frozen-lockfile --ignore-scripts --production

FROM ${STARTER}
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY --from=tool --chmod=755 /opt/blood-bun/ /opt/blood-bun/
RUN ln -s /opt/blood-bun/js/cli.mjs /usr/local/bin/blood-bun
COPY test/starter/check.mjs /opt/check.mjs
ENTRYPOINT []
CMD ["node", "--test", "--test-timeout=180000", "/opt/check.mjs"]
