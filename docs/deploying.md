# Deploying

A deployed program needs three things: the compiled program, Bun on `PATH`, and the `npm/` folder with its packages installed. Blood and the `blood-bun` command are only needed to build.

This Dockerfile builds the quick start's project. Put `npm/node_modules` in `.dockerignore`.

```dockerfile
FROM debian:trixie-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git curl clang lld libzstd1 libtinfo6 zlib1g
RUN curl -fsSL https://github.com/anomalyco/blood/releases/download/v0.0.30/blood-0.0.30-linux-x86_64.tar.gz | tar -xz -C /opt
ENV PATH=/opt:$PATH
WORKDIR /app
COPY . .
RUN blood build hello.main --release -o /hello

FROM oven/bun:1.4.5-slim
WORKDIR /app
COPY npm/package.json npm/bun.lock ./npm/
RUN cd npm && bun install --frozen-lockfile --ignore-scripts --production
COPY npm/ ./npm/
COPY --from=build /hello /usr/local/bin/hello
CMD ["hello"]
```

The program looks for `npm/index.ts` in the folder it starts from. If that differs, set `BLOOD_BUN_ENTRY` to the file's full path.

## Limits

| | |
|---|---|
| Calls at once | 64. Another one fails at once with `Busy`. |
| Arguments of one call | 16 MB |
| Answer of one call, or one streamed item | 16 MB. A file grows by a third on the way, so about 12 MB of file. |
| Time | 30 seconds, or the function's `@timeout`. For a stream it covers the wait for each item. |
| Processor | One Bun process runs your code on one core. Packages such as sharp use more by themselves. |

`bun.Config` changes the first and third. Open a bridge with it and provide `bun.Over(bridge)` instead of `bun.Live`.

## Platforms

Every change is tested on Linux (x86-64 and ARM) and macOS (Apple silicon). Windows is untested.
