# Builds the ticket shop and its page. Run from the repository root.
#   docker build -t ticket-shop -f examples/ticket-shop/Dockerfile --build-context vampiric=<vampiric checkout> .
#   docker run --rm --init -p 127.0.0.1:4300:4300 ticket-shop          the shop, at http://localhost:4300
#   docker run --rm --init --network none ticket-shop bun lab/check.mjs    the same checks without a page
FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS bun

FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS compiler
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git curl clang lld libzstd1 libtinfo6 zlib1g
RUN curl --retry 3 -fsSL https://github.com/anomalyco/blood/releases/download/v0.0.30/blood-0.0.30-linux-x86_64.tar.gz -o /tmp/blood.tgz \
    && echo "634709a5df3dcea0b6922ad6d48c426cfe92987f1457c4a13e678ab4915cf1ab  /tmp/blood.tgz" | sha256sum -c - \
    && mkdir /opt/blood && tar -xzf /tmp/blood.tgz -C /opt/blood && rm /tmp/blood.tgz
ENV PATH=/opt/blood:$PATH BLOOD_THREADS=4
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun

FROM compiler AS tool
WORKDIR /tool
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts --production
COPY js/ ./js/
WORKDIR /shop/npm
COPY examples/ticket-shop/npm/package.json examples/ticket-shop/npm/bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts

FROM tool AS build
WORKDIR /shop
COPY --from=vampiric packages/ ./packages/
COPY --from=vampiric package.lock ./
COPY *.blood ./packages/bun/
RUN rm packages/bun/workspace.blood
COPY examples/ticket-shop/workspace.blood ./
COPY examples/ticket-shop/app/ ./app/
COPY examples/ticket-shop/npm/*.ts ./npm/
RUN bun /tool/js/cli.mjs generate --check
RUN blood pkg lock && blood pkg fetch && blood build tickets.main --release --opt 3 -o /usr/local/bin/tickets

FROM bun
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /shop
COPY --from=tool /shop/npm/ ./npm/
COPY --from=build /usr/local/bin/tickets /usr/local/bin/tickets
COPY test/stripe-api.mjs ./lab/
COPY README.md ./
COPY examples/ticket-shop/npm/*.ts ./npm/
COPY examples/ticket-shop/app/operations.blood ./app/
COPY examples/ticket-shop/poster.svg ./
RUN cd npm && bun -e "await (await import('sharp')).default('../poster.svg').png().toFile('../poster.png')"
COPY examples/ticket-shop/lab/ ./lab/
ENV BLOOD_THREADS=4
EXPOSE 4300
CMD ["bun", "lab/serve.mjs"]
