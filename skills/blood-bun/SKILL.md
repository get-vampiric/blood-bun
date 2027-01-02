---
name: blood-bun
description: Call npm packages from Blood as typed functions. Use when a Blood or vampiric project needs an npm package such as Stripe, sharp or React, or has an npm/index.ts or npm.blood file.
---

# blood-bun

Use an npm package from Blood when Blood has no good package of its own. Check `blood pkg search` first.

You write a TypeScript function in `npm/index.ts`. `blood-bun generate` writes the matching Blood function in `npm.blood`. Nothing here asks questions or needs a browser.

## Steps

Run these in the Blood project. Every command takes `--json`.

1. `blood-bun add <package> --json` installs the package, adds the Blood dependency, edits `main` and leaves a note for later agents in `AGENTS.md` or `CLAUDE.md`. If `todo` is not empty, make those edits yourself. `scripts_not_run` lists packages whose install script was skipped. Most work without it.
2. Replace the sample in `npm/index.ts` with the functions you need. Give every parameter and result a type. Return only the fields Blood uses.
3. `blood-bun generate --json` returns `functions`, the exact Blood signatures. On an error it names the file, the line and the fix.
4. Call them as `npm.<name>` from Blood. Names become snake case, so `salesSheet` is `npm.sales_sheet`.
5. `blood check --all-errors`, then run the program and look at the real result.

To move a project to a newer blood-bun, install that version and run `blood-bun add` with no package.

Commit `npm.blood`, `npm/index.ts`, `npm/types.ts`, `npm/package.json` and `npm/bun.lock`. In CI, install with `bun install --frozen-lockfile --ignore-scripts` in `npm/`, then run `blood-bun generate --check`.

## Example

```ts
import Stripe from 'stripe'
import type { Int } from './types.ts'

const stripe = new Stripe(process.env.STRIPE_KEY!)
export interface Payment { id: string, status: string }

/** Charges a card. The key stops a retry from charging twice. */
export async function charge(amount: Int, card: string, key: string): Promise<Payment> {
  return stripe.paymentIntents.create(
    { amount, currency: 'gbp', payment_method: card, confirm: true },
    { idempotencyKey: key },
  )
}
```

```blood
fn pay(key: str) -> str needs { bun.Packages } {
    let payment = npm.charge(1250, "pm_card_visa", key) catch {
        bun.Error.Threw { message, .. } => return message
        e => return "$e"
    }
    payment.status
}
```

A function that calls a package `needs { bun.Packages }` and can fail with `bun.Error`. `main` provides the layers:

- Plain Blood uses `provide { std.sys.Host, std.tasks.PoolTasks, bun.Direct, bun.Live }`.
- vampiric uses `provide { std.sys.Host, std.tasks.PoolTasks, live.Background, npm.Vampiric, bun.Live, App }`.

## Types

| TypeScript | Blood |
|---|---|
| `string`, `boolean`, `number` | `str`, `bool`, `f64` |
| `Int` from `npm/types.ts` | `i64` |
| `T[]` | `Vec<T>` |
| an interface or object type | a generated record, `npm.Payment` |
| `Record<string, T>` | `Map<str, T>` |
| `T \| undefined`, `T \| null`, `name?: T` | `Option<T>` |
| `[A, B]` | a pair |
| `Uint8Array` | `bun.Bytes`, read with `.data()` |
| `unknown` | `std.json.Value` |
| `async function*` yielding `T` | a function that takes a block and receives each `T` |

Dates, class instances and package types can't cross. Return the text or the fields you need. Pass a path, not contents, for files over about a megabyte.

Return `true` from a stream's block to keep going:

```blood
npm.answer(question) { word =>
    std.sys.Stdio.write_out(word) catch { _ => () }
    true
}?
```

## Long calls and shutdown

`npm/types.ts` has two helpers.

```ts
import { onExit, signal } from './types.ts'

/** @timeout 5s */
export async function price(id: string): Promise<string> {
  const reply = await fetch(`https://example.com/prices/${id}`, { signal: signal() })
  return reply.text()
}

onExit(() => analytics.flush())
```

- `signal()` aborts when Blood stops waiting. Without it, a call that timed out keeps running in Bun.
- `onExit()` runs when the program ends and gets up to five seconds. Use it for packages that send in batches, such as analytics. Without it, Bun stops at once.

## Errors

| | |
|---|---|
| `Threw` | The package threw. Has its `name`, `message`, `code` and HTTP `status`. |
| `Timeout` | No answer in 30 seconds. Write `@timeout 5s` in the function's comment to change that. |
| `Lost` | Bun died during the call. The next call starts a new one. |
| `BadReply` | The call ran, but its answer didn't fit the declared type or size. |
| `Unavailable` | The call never ran. `reason` says why Bun could not start. |
| `Busy` | The call never ran, because 64 others were waiting. |
| `Refused` | The call never ran. `reason` says why. |

Nothing is retried for you. Before a retry, check `may_have_run()`. If it is true and the call changes something, retry only with the same idempotency key.

## Rules

- Never edit `npm.blood`. Change `npm/index.ts` and generate again.
- Packages' install scripts stay off. If a package needs its script, tell the user instead of turning scripts on.
- Ask before adding a package the user didn't name. It runs with the program's permissions.
- Start the program from the folder that holds `npm/`, or set `BLOOD_BUN_ENTRY` to the full path of `npm/index.ts`.
- Read keys from the environment in `npm/index.ts`. Never write them in code.
