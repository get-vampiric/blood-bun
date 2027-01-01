# Checks the package. The checks run without a network.
#   docker build -t blood-bun . && docker run --rm --init --network none blood-bun
FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS bun

FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS compiler
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git curl clang lld libzstd1 libtinfo6 zlib1g
RUN case "$(uname -m)" in \
      x86_64) arch=x86_64 sum=634709a5df3dcea0b6922ad6d48c426cfe92987f1457c4a13e678ab4915cf1ab ;; \
      aarch64) arch=arm64 sum=db755c912a1de54152ba1cb7bebcc0cf7266356416df4f29e650df3bae96a387 ;; \
    esac \
    && curl --retry 3 -fsSL https://github.com/anomalyco/blood/releases/download/v0.0.30/blood-0.0.30-linux-$arch.tar.gz -o /tmp/blood.tgz \
    && echo "$sum  /tmp/blood.tgz" | sha256sum -c - \
    && mkdir /opt/blood && tar -xzf /tmp/blood.tgz -C /opt/blood && rm /tmp/blood.tgz
ENV PATH=/opt/blood:$PATH BLOOD_THREADS=4
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun

FROM compiler AS packages
WORKDIR /src
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts

# docker build --target examples .
FROM packages AS examples
COPY . .
RUN sh test/examples.sh

FROM packages AS check
COPY . .
RUN blood pkg fetch && bun js/embed.mjs --check && blood check --offline --all-errors \
    && blood test --offline --engine native bun
RUN blood build probe.main --offline --release --opt 3 -o /usr/local/bin/probe \
    && blood build web.main --offline --release --opt 3 -o /usr/local/bin/web
CMD ["bun", "test", "--timeout", "120000", "./test/"]
