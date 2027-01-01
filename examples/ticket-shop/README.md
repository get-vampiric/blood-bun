# Ticket shop

A vampiric app that uses Stripe, sharp, qrcode, pdf-lib, exceljs, marked, zod and nodemailer. Its page shows the code, the real output and the time for each. It also runs the same shop on a server that blocks, so you can see what one slow payment does to everyone else.

![The ticket shop's page](../../docs/demo.gif)

From the repository root:

```sh
docker build -t ticket-shop -f examples/ticket-shop/Dockerfile --build-context vampiric=<vampiric checkout> .
docker run --rm --init -p 127.0.0.1:4300:4300 ticket-shop
```

Open http://localhost:4300. To run the same checks in the terminal:

```sh
docker run --rm --init --network none ticket-shop bun lab/check.mjs
```

It needs a vampiric checkout with `live.Background`, which is not released yet. Stripe's package talks to a small stand-in for Stripe's server, so no key or network is needed.
