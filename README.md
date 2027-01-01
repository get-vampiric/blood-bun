# blood-bun

Call npm packages from [Blood](https://github.com/anomalyco/blood) as typed functions.

You write a TypeScript function that uses any package. `blood-bun` writes the matching Blood function. Your program starts one [Bun](https://bun.sh) process the first time it needs it, keeps it running and stops it on exit. A program that never calls a package never starts Bun.

Use it when a good package exists and Blood has none, such as Stripe or sharp. It works in any Blood program. [vampiric](https://github.com/get-vampiric/vampiric) apps also keep serving everyone while a package is slow.

![Three npm packages called from Blood, with the code and the result of each](docs/packages.png)

## Start

You need Linux, Blood 0.0.30 and Bun 1.4 or later. Install the command once.

```sh
bun add --global github:get-vampiric/blood-bun#v0.1.0
```

While this repository is private, that command gets a 404, because Bun downloads without your GitHub sign-in. Use a clone instead.

```sh
git clone --branch v0.1.0 https://github.com/get-vampiric/blood-bun.git
export BLOOD_BUN_SOURCE="file://$PWD/blood-bun" BLOOD_PKG_ALLOW_LOCAL=1
bun add --global "git+$BLOOD_BUN_SOURCE#v0.1.0"
```

Then, inside a Blood project, name the packages you want.

```sh
blood-bun add marked
```

This installs them in `npm/`, adds the Blood package `bun` to your project and puts two layers into `main`. It edits only code it recognises, and prints the line to add when it does not. Packages' own install scripts stay off.

Write a function in `npm/index.ts`.

```ts
import { marked } from 'marked'

/** Turns Markdown into HTML. */
export function html(markdown: string): string {
  return marked.parse(markdown, { async: false })
}
```

Write the Blood side, then call it.

```sh
blood-bun generate
```

```blood
pub fn main() {
    provide { std.sys.Host, std.tasks.PoolTasks, bun.Direct, bun.Live } {
        std.sys.Stdio.eprintln(npm.html("**Hello** from npm") ?? "failed")
    }
}
```

Commit `npm.blood`. In CI, `blood-bun generate --check` fails if it is out of date.

## In a vampiric app

The same two commands work. `main` gets these layers, and operations stay ordinary functions.

```blood
provide { std.sys.Host, std.tasks.PoolTasks, live.Background, npm.Vampiric, bun.Live, App } { ... }
```

```blood
fn pay(mut shop: Shop, actor: live.Actor, input: Order) -> Paid needs { bun.Packages } fails { live.Fault } {
    let payment = npm.charge(input.amount.to_i64(), input.card.value, input.request_id.value) catch { e => fail refused(e) }
    shop.payments.push(payment.clone())
    Paid { request_id: input.request_id.clone(), payment }
}
```

vampiric moves an operation that waits to another thread by itself. This needs a vampiric version with `live.Background`, which is still in review. The signed-in host, `serve-sessions`, does not support it yet.

## See it work

The [ticket shop](examples/ticket-shop) uses Stripe, sharp, qrcode, pdf-lib, exceljs, marked, zod and nodemailer. Its page shows the code, the real output and the time for each. It also runs the same shop the wrong way next to it, so you can watch what a slow package does to everyone else.

![Reads during a three second payment take 7 ms with blood-bun and 3 seconds the wrong way](docs/slow.png)

```sh
docker build -t ticket-shop -f examples/ticket-shop/Dockerfile --build-context vampiric=<vampiric checkout> .
docker run --rm --init -p 127.0.0.1:4300:4300 ticket-shop
```

Open http://localhost:4300, or run the same checks in the terminal with `docker run --rm --init --network none ticket-shop bun lab/check.mjs`. Stripe's package talks to a small stand-in for Stripe's server, so no key or network is needed.

[Notes](examples/notes) is a command-line program without vampiric.

## What it costs

From `lab/check.mjs` and `test/measure.mjs` in Linux containers with four CPUs. Your numbers will differ.

| | |
|---|---|
| One empty call to Bun and back | 0.1 ms |
| A Stripe call through the ticket shop, saved to disk | 1.3 ms, and 0.5 ms in Bun alone |
| Someone else's read, before Bun starts and after | 0.3 ms and 0.2 ms |
| Their slowest read during a 3 second payment | 2.4 ms, and 2,985 ms the wrong way |
| Reads a second from 16 people | 45,014, and 43,818 with 184 npm calls a second |
| Blood server memory, before and after | 7 MB and 11 MB |
| Bun memory | 53 MB idle, 173 MB after using all the ticket shop's packages |
| Starting Bun | 0.03 s, and 0.3 to 0.5 s for a first call that also loads the ticket shop's packages |
| Stripe calls a second, 8 at once, without vampiric | 9,810, and 26,595 in Bun alone |

## What can cross

Text, numbers, booleans, lists, records, maps, optional values, pairs and file contents (`Uint8Array`). `Int` from `npm/types.ts` marks whole numbers. An `async function*` becomes a Blood function that receives each item as it arrives. Fields that your TypeScript type leaves out never leave Bun.

A type that cannot cross, such as a `Date` or a whole library object, stops `generate` with the file, the line and a fix.

Pass a path instead of contents for a file of more than a megabyte or so. Bun runs on the same computer and can open it. Each server thread keeps the memory for the largest contents it has carried.

## When something fails

Every function fails with `bun.Error`. `may_have_run()` says whether the package might have acted, so you know when a retry needs an idempotency key.

- `Threw` carries the package's own message, code and HTTP status, such as `card_declined`.
- `Timeout` follows 30 seconds without an answer. Write `@timeout 5s` in the function's comment to change it.
- `Lost` means Bun died during the call. The next call starts a new one. Nothing is repeated for you.
- `Unavailable`, `Busy` and `Refused` mean nothing ran.

## How it works

The Bun program is part of the Blood package and is written to a private temporary folder at start. The two talk over a loopback connection, and each side proves itself with a secret from that folder before anything is sent. Only functions you export can be called. All calls share one Bun process, so a package that calculates for a second delays other npm calls for that second, though not your server.

An npm package runs with your program's permissions. Add only packages you trust.

## Work on it

```sh
docker build -t blood-bun . && docker run --rm --init --network none blood-bun
docker run --rm --init --network none blood-bun bun test/measure.mjs
```

`js/worker.mjs` is carried in `worker.blood`. Run `bun js/embed.mjs` after changing it. [test/starter](test/starter) checks the whole path in a new vampiric project.
