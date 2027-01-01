# How it works

```
your program (Blood)  ──  loopback connection  ──  one Bun process  ──  npm/index.ts
```

1. `blood-bun generate` reads the types in `npm/index.ts` and writes a Blood function for each export.
2. The first call starts Bun. It loads your file once and stays running until your program exits. A program that never calls a package never starts Bun.
3. Each call sends its arguments to Bun and waits for the answer. Calls on different threads overlap.

The Bun program is part of the Blood package. It is written to a private temporary folder on the first call and removed at the end, even if your program is killed, so there is nothing else to install or deploy beside Bun itself and `npm/`.

Both sides prove themselves with a secret from that folder before anything is sent. Only functions you export can be called.

If Bun dies, calls in progress fail with `Lost` and the next call starts another one. If your program dies, Bun stops. Work registered with `onExit` gets up to five seconds first.

## What to know first

- An npm package runs with your program's permissions. Add only packages you trust.
- All calls share one Bun process. A package that calculates for a second delays other npm calls for that second. In a vampiric app it does not delay your server.
