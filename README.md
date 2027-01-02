<p align="center">
  <img src="docs/banner.png" alt="blood-bun. Call npm packages from Blood as typed functions." width="100%">
</p>

<p align="center">
  <a href="https://github.com/get-vampiric/blood-bun/actions/workflows/ci.yml"><img src="https://github.com/get-vampiric/blood-bun/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/Blood-0.0.30-ae0733" alt="Blood 0.0.30">
  <img src="https://img.shields.io/badge/Bun-1.4%2B-ae0733" alt="Bun 1.4 or later">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-ae0733" alt="MIT licence"></a>
</p>

## Give this to your agent

Change `stripe` to the package you want, and paste this in your Blood project.

```text
Use the npm package `stripe` from this Blood project, through blood-bun.

1. Install it into ~/.bun/bin: bun add --global github:get-vampiric/blood-bun#v0.3.1
2. Run `blood-bun guide` and follow it.
3. Run the program and show me the real result.
```

That is the whole setup. `add` also leaves a short note in your project's `AGENTS.md` or `CLAUDE.md`, so every agent that opens it later knows how to use blood-bun. The guide comes with the installed version, every command takes `--json`, and nothing asks a question or opens a browser. It needs Linux or macOS, Blood 0.0.30 and Bun 1.4 or later.

## What your agent writes

A TypeScript function that uses the package.

```ts
export async function charge(amount: Int, card: string, key: string): Promise<Payment> {
  return stripe.paymentIntents.create(
    { amount, currency: 'gbp', payment_method: card, confirm: true },
    { idempotencyKey: key },
  )
}
```

A call from [Blood](https://github.com/anomalyco/blood), with its types checked by the compiler.

```blood
let payment = npm.charge(1250, "pm_card_visa", key)?
```

- **Any package.** Stripe, sharp, React, the AI SDK. If it runs in Bun, you can call it.
- **Fast.** An empty call takes 0.1 ms there and back. One [Bun](https://bun.sh) process stays running, so nothing starts up on each call.
- **Typed.** Records, lists, files and streams become Blood types. A type that can't cross is an error with the file, the line and a fix.
- **Only when used.** Bun starts on the first call and stops with your program.
- **Honest errors.** You get the package's message, code and HTTP status, and whether the call may have gone through.

Use it when a good package exists and Blood has none.

## Quick start by hand

**1.** Install the command, then add a package to your Blood project.

```sh
bun add --global github:get-vampiric/blood-bun#v0.3.1
blood-bun add marked
```

**2.** Write a function in `npm/index.ts`.

```ts
import { marked } from 'marked'

/** Turns Markdown into HTML. */
export function html(markdown: string): string {
  return marked.parse(markdown, { async: false })
}
```

**3.** Run `blood-bun generate`, then call it. `add` has already put the two `bun` layers into `main`.

```blood
pub fn main() {
    provide { std.sys.Host, std.tasks.PoolTasks, bun.Direct, bun.Live } {
        std.sys.Stdio.eprintln(npm.html("**Hello** from npm") ?? "failed")
    }
}
```

![The same steps in a terminal](docs/terminal.gif)

## Examples

| | |
|---|---|
| [react](examples/react) | A Blood web server that renders React with Tailwind |
| [chat](examples/chat) | Streams a model's answer with the AI SDK |
| [card](examples/card) | Draws social cards from JSX, including the banner above |
| [markdown](examples/markdown) | Turns Markdown into a page with highlighted code |
| [ticket-shop](examples/ticket-shop) | Eight packages in one vampiric app, with a live page. You can't build it until vampiric is released. |

![The ticket shop's page runs eight packages, then shows one slow payment in vampiric and on a server that blocks](docs/demo.gif)

## Speed

| | With blood-bun | Bun alone |
|---|---|---|
| Empty call | 0.1 ms | |
| Stripe call, one at a time | 0.38 ms | 0.26 ms |
| Stripe calls a second, 8 at once | 8,694 | 26,001 |

In an app built with vampiric, our web framework that isn't released yet, a package that waits doesn't hold up anyone else. During a 3 second payment, the slowest read for other people took **under 10 ms**. On a server that blocks it took 3 seconds.

Bun itself uses 54 MB of memory, and about 180 MB with all eight of the ticket shop's packages loaded. These are from Linux containers with four CPUs, with a local stand-in for Stripe's server. [Run them yourself](AGENTS.md).

## Documentation

- [Guide](skills/blood-bun/SKILL.md) covers commands, types, streaming and errors. It is the text that `blood-bun guide` prints, and agents can load it as a skill.
- [Deploying](docs/deploying.md) has a Dockerfile and the limits.
- [In a vampiric app](docs/vampiric.md) needs a vampiric version that is not released yet.
- [How it works](docs/how-it-works.md) covers the process, security and limits.
- [Changelog](CHANGELOG.md) and [working on blood-bun](AGENTS.md).

An npm package runs with your program's permissions. Add only packages you trust.

## Licence

[MIT](LICENSE)
