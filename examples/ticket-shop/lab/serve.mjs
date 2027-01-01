// Serves the shop's page. Everything on it comes from calls to the compiled Blood app.
import { readFileSync } from 'node:fs'
import { libraries, open, timed, watch } from './shop.mjs'
import { styles } from './tailwind.mjs'

const good = await open([], 4317)
const wrong = await open(['wrong'], 4318)
const shops = { good, wrong }
// A package is slower the first few times. Warm both up, so the page shows what a running shop does.
for (let i = 0; i < 12; i++) for (const shop of [good, wrong]) for (const { op, args } of libraries) await shop.call('ada', op, args())

const prompt = readFileSync(new URL('../README.md', import.meta.url), 'utf8').split('```text\n')[1].split('\n```')[0]
const FONTS = { '/outfit.woff2': '@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2', '/mono.woff2': '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2' }

const pages = new Set()
const tell = (message) => { for (const send of pages) send(message) }
const state = () => ({ kind: 'state', bun: good.bun() ?? null, server: good.megabytes() })

const routes = {
  libraries: () => libraries.map(({ name, with: also, version, op, calls, typescript, blood }) => ({ name, also, version, op, calls, typescript, blood })),
  /** Runs one operation as Ada and says how long the whole request took. */
  async run(op) {
    const { args } = libraries.find((library) => library.op === op)
    const { value, ms } = await timed(() => good.call('ada', op, args()))
    tell(state())
    return { value, ms }
  },
  async slow(shop) {
    tell({ kind: 'paying', shop, on: true })
    try { await shops[shop].call('ada', 'pay', { amount: 1250, card: 'pm_card_slow', request_id: crypto.randomUUID() }) } finally { tell({ kind: 'paying', shop, on: false }) }
    return {}
  },
  async kill() {
    if (!good.bun()) await routes.run('check')
    const answer = await good.kill()
    tell(state())
    return answer
  },
}

let stops = []
function reading(on) {
  for (const stop of stops) stop()
  stops = on ? Object.entries(shops).map(([shop, app]) => watch(app, 50, ({ at, ms }) => tell({ kind: 'read', shop, at, ms }))) : []
}

function events() {
  let send
  return new Response(new ReadableStream({
    start(controller) {
      send = (message) => controller.enqueue(`data: ${JSON.stringify(message)}\n\n`)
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

const server = Bun.serve({
  port: 4300,
  idleTimeout: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    if (request.method === 'GET') {
      if (pathname === '/') return new Response(Bun.file(new URL('page.html', import.meta.url)))
      if (pathname === '/style.css') return new Response(styles, { headers: { 'content-type': 'text/css' } })
      if (pathname === '/prompt') return new Response(prompt)
      if (pathname === '/events') return events()
      if (pathname === '/libraries') return Response.json(routes.libraries())
      if (Object.hasOwn(FONTS, pathname)) return new Response(Bun.file(`npm/node_modules/${FONTS[pathname]}`))
      return new Response('Not found', { status: 404 })
    }
    if (request.headers.get('sec-fetch-site') !== 'same-origin') return new Response('Refused', { status: 403 })
    const [, route, name] = pathname.split('/')
    if (!['run', 'slow', 'kill'].includes(route)) return new Response('Not found', { status: 404 })
    try { return Response.json(await routes[route](name)) } catch (error) { return Response.json({ error: error.message }, { status: 500 }) }
  },
})
console.log(`The ticket shop is open at http://localhost:${server.port}`)
process.on('SIGTERM', () => { good.close(); wrong.close(); process.exit() })
