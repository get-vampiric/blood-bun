// A local stand-in for api.stripe.com. The real Stripe package talks to it over real HTTP.
// It records every request so a test can check what the package sent, independent of the bridge.
import { createServer } from 'node:http'

export async function stripeApi() {
  const requests = []
  const replayed = new Map()
  const customers = []
  let payments = 0
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    const url = new URL(req.url, 'http://local')
    const form = Object.fromEntries(new URLSearchParams(body))
    const key = req.headers['idempotency-key']
    requests.push({ method: req.method, path: url.pathname, auth: req.headers.authorization, key, form })
    const reply = (status, value) => {
      res.writeHead(status, { 'content-type': 'application/json', 'request-id': `req_${requests.length}` })
      res.end(JSON.stringify(value))
    }
    const wait = form.payment_method === 'pm_card_slow' ? 3000 : 0
    if (wait) await new Promise((done) => setTimeout(done, wait))
    const refuse = (status, error) => reply(status, { error })

    if (req.headers.authorization !== 'Bearer sk_test_bridge') {
      return refuse(401, { type: 'invalid_request_error', message: 'Invalid API Key provided' })
    }
    if (req.method === 'POST' && key && replayed.has(key)) return reply(200, replayed.get(key))
    if (req.method === 'POST' && url.pathname === '/v1/customers') {
      const customer = {
        id: `cus_${customers.length + 1}`, object: 'customer', created: 1767225600, livemode: false,
        email: form.email ?? null, name: form.name ?? null, balance: 0, currency: null, address: null,
        metadata: form['metadata[seat]'] ? { seat: form['metadata[seat]'] } : {}, preferred_locales: [],
        invoice_settings: { custom_fields: null, default_payment_method: null, footer: null },
      }
      customers.push(customer)
      if (key) replayed.set(key, customer)
      return reply(200, customer)
    }
    if (req.method === 'GET' && url.pathname === '/v1/customers') {
      const after = customers.findIndex((c) => c.id === url.searchParams.get('starting_after')) + 1
      const data = customers.slice(after, after + 2)
      return reply(200, { object: 'list', url: '/v1/customers', has_more: after + 2 < customers.length, data })
    }
    if (req.method === 'POST' && url.pathname === '/v1/payment_intents') {
      if (form.payment_method === 'pm_card_chargeDeclined') {
        return refuse(402, { type: 'card_error', code: 'card_declined', message: 'Your card was declined.' })
      }
      const payment = { id: `pi_${++payments}`, object: 'payment_intent', amount: Number(form.amount), currency: form.currency, status: 'succeeded' }
      if (key) replayed.set(key, payment)
      return reply(200, payment)
    }
    refuse(404, { type: 'invalid_request_error', code: 'resource_missing', message: `No such path: ${url.pathname}` })
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const api = { url: `http://127.0.0.1:${server.address().port}`, requests, customers, get paid() { return payments }, close: () => server.close() }
  return api
}
