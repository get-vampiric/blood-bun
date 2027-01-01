// What Blood may call in these tests. An app writes a file like this for its own packages.
import { transform } from 'lightningcss'
import Stripe from 'stripe'

const api = new URL(process.env.STRIPE_API ?? 'http://127.0.0.1:1')
const stripe = new Stripe(process.env.STRIPE_KEY ?? 'sk_test_bridge', {
  host: api.hostname, port: api.port, protocol: 'http', maxNetworkRetries: 0, telemetry: false,
})

let ended = false

export default {
  stripe,
  // Streams and callbacks need a small wrapper that returns plain data.
  async everyCustomer() {
    const ids = []
    for await (const customer of stripe.customers.list({ limit: 2 })) ids.push(customer.id)
    return ids
  },
  // Lightning CSS is a native add-on written in Rust.
  minify: (code) => transform({ filename: 'a.css', code: Buffer.from(code), minify: true }).code.toString(),
  // Under Bun, Stripe only signs and checks webhooks through its async functions.
  signed: (payload, secret) => stripe.webhooks.generateTestHeaderStringAsync({ payload, secret }),
  echo: (value) => value,
  letters: (count) => 'x'.repeat(count),
  sleep: (ms) => new Promise((done) => setTimeout(done, ms, ms)),
  print: () => { console.log('printed by a package'); return true },
  async *count(n) { for (let i = 1; i <= n; i++) yield i },
  async *breaks() { yield 1; yield 2; throw Object.assign(new Error('source ended early'), { code: 'early' }) },
  async *ticks(n, ms) { for (let i = 0; i < n; i++) { await new Promise((done) => setTimeout(done, ms)); yield i } },
  async *endless() { try { for (let i = 1; ; i++) yield i } finally { ended = true } },
  endlessEnded: () => ended,
  spin: () => { for (;;); },
  die: () => process.exit(3),
  leave: () => { setTimeout(() => process.kill(process.pid, 'SIGKILL'), 10); return true },
}
