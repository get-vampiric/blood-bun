# In a vampiric app

The same two commands work. `blood-bun add` gives `main` these layers.

```blood
provide { std.sys.Host, std.tasks.PoolTasks, live.Background, npm.Vampiric, bun.Live, App } { ... }
```

Operations stay ordinary functions.

```blood
fn pay(mut shop: Shop, actor: live.Actor, input: Order) -> Paid
    needs { bun.Packages } fails { live.Fault } {
    let key = "${actor.id}-${input.request_id.value}"
    let payment = npm.charge(input.amount.to_i64(), input.card.value, key) catch {
        e => fail refused(e)
    }
    shop.payments.push(payment.clone())
    Paid { request_id: input.request_id.clone(), payment }
}
```

An operation that waits for a package moves to another thread by itself. You don't mark anything as slow, and everyone else keeps being served. The [ticket shop](../examples/ticket-shop) shows this next to a server that blocks.

## Limits

- This needs a vampiric version with `live.Background`, which is not released yet.
- The signed-in host, `serve-sessions`, does not support it yet.
