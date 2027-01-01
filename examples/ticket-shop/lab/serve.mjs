// Serves the lab page. Everything on it comes from calls to the running app.
import { compare, libraries, open, timed, watch } from './shop.mjs'

const good = await open([], 4317)
const wrong = await open(['wrong'], 4318)
const shops = { good, wrong }
// Both start with a loaded Bun, so the comparison shows the payment alone.
for (const shop of [good, wrong]) await shop.call('ada', 'check', { email: 'a@example.com', seats: 1 })
const pages = new Set()
const tell = (event) => { for (const send of pages) send(event) }
const state = () => ({ kind: 'state', bun: good.bun() ?? null, server: good.megabytes() })
const json = (value) => Response.json(value, { headers: { 'cache-control': 'no-store' } })

let stops = []
function reading(on) {
  for (const stop of stops) stop()
  stops = on ? Object.entries(shops).map(([shop, app]) => watch(app, 50, ({ at, ms }) => tell({ kind: 'read', shop, at, ms }))) : []
}

const routes = {
  libraries: () => libraries.map(({ name, with: also, version, task, op, show, note, typescript, blood }) =>
    ({ name, also, version, task, op, show, note, typescript, blood })),
  async run(op) {
    const library = libraries.find((each) => each.op === op)
    const answer = await compare(good, library)
    tell(state())
    return answer
  },
  async pay(shop) {
    tell({ kind: 'paying', shop, on: true })
    const { ms } = await timed(() => shops[shop].call('ada', 'pay', { amount: 900, card: 'pm_card_slow', request_id: crypto.randomUUID() }))
    tell({ kind: 'paying', shop, on: false })
    return { ms }
  },
  async kill() {
    if (!good.bun()) await good.call('ada', 'check', { email: 'a@example.com', seats: 1 })
    const answer = await good.kill()
    tell(state())
    return answer
  },
}

const server = Bun.serve({
  port: 4300,
  idleTimeout: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    if (request.method === 'GET' && pathname === '/') return new Response(Bun.file(new URL('page.html', import.meta.url)))
    if (request.method === 'GET' && pathname === '/events') {
      let send
      return new Response(new ReadableStream({
        start(controller) {
          send = (event) => controller.enqueue(`data: ${JSON.stringify(event)}\n\n`)
          pages.add(send)
          send(state())
          if (pages.size === 1) reading(true)
        },
        cancel() {
          pages.delete(send)
          if (!pages.size) reading(false)
        },
      }), { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
    }
    const [, route, name] = pathname.split('/')
    if (!Object.hasOwn(routes, route)) return new Response('Not found', { status: 404 })
    if (route !== 'libraries' && request.headers.get('sec-fetch-site') !== 'same-origin') return new Response('Refused', { status: 403 })
    try { return json(await routes[route](name)) } catch (error) { return json({ error: error.message }) }
  },
})
console.log(`The lab is at http://localhost:${server.port}`)
process.on('SIGTERM', () => { good.close(); wrong.close(); process.exit() })
