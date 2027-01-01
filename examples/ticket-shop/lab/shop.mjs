// Starts the compiled ticket shop twice and calls it the way an agent does, over MCP.
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripeApi } from './stripe-api.mjs'

const pause = (ms) => new Promise((done) => setTimeout(done, ms))
export const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]
const source = readFileSync('npm/index.ts', 'utf8')
const blood = readFileSync('app/operations.blood', 'utf8')
const { dependencies } = JSON.parse(readFileSync('npm/package.json', 'utf8'))

const stripe = await stripeApi()
process.env.STRIPE_API = stripe.url
process.env.STRIPE_KEY = 'sk_test_bridge'
// The same functions, called by Bun alone, show what Blood and vampiric add.
const npm = await import('../npm/index.ts')
const poster = readFileSync('poster.png').length

const payment = { id: 'pi_1', amount: 1250, status: 'succeeded' }
const words = '# Moth Night\n\nBring a **lamp**. Leave at *dawn*.\n\n- Doors at 9\n- Cocoa until 11\n\n<script>alert("stolen")</script>'
const event = { name: 'Moth Night' }

/** One entry for each package: the operation that uses it, and the same work without Blood. */
export const libraries = [
  { name: 'stripe', task: 'Charge a card', op: 'pay', calls: 'charge', show: 'payment',
    args: () => ({ amount: 1250, card: 'pm_card_visa', request_id: crypto.randomUUID() }),
    alone: () => npm.charge(1250, 'pm_card_visa', crypto.randomUUID()),
    note: 'Stripe’s real package, talking to a stand-in for Stripe’s server on this computer.' },
  { name: 'sharp', task: 'Shrink a picture', op: 'poster', calls: 'thumbnail', show: 'image', args: () => ({ width: 240 }),
    alone: () => npm.thumbnail('poster.png', 240), note: `A native C++ package. The original is ${(poster / 1e6).toFixed(1)} MB.` },
  { name: 'qrcode', task: 'Draw a ticket code', op: 'ticket', calls: 'ticketCode', show: 'svg', args: () => event,
    alone: () => npm.ticketCode('Moth Night / ada') },
  { name: 'pdf-lib', task: 'Write a receipt', op: 'receipt', calls: 'receipt', show: 'pdf', args: () => event,
    alone: () => npm.receipt('Moth Night', payment) },
  { name: 'exceljs', task: 'Write a sales sheet', op: 'sheet', calls: 'salesSheet', show: 'xlsx', args: () => ({}),
    alone: () => npm.salesSheet(Array.from({ length: stripe.paid }, () => payment)) },
  { name: 'marked', with: 'sanitize-html', task: 'Show Markdown safely', op: 'describe', calls: 'description', show: 'html',
    args: () => ({ markdown: words }), alone: () => npm.description(words), note: 'The text tries to run a script. It is gone from the result.' },
  { name: 'zod', task: 'Check a form', op: 'check', calls: 'checkBuyer', show: 'list', args: () => ({ email: 'ada@', seats: 12 }),
    alone: () => npm.checkBuyer({ email: 'ada@', seats: 12 }) },
  { name: 'nodemailer', task: 'Write an email', op: 'email', calls: 'ticketEmail', show: 'text', args: () => event,
    alone: async () => npm.ticketEmail('ada@example.com', 'Moth Night', await npm.ticketCode('Moth Night / ada')),
    note: 'Uses qrcode as well. Nothing is sent.' },
]
for (const library of libraries) {
  library.version = dependencies[library.name]
  library.typescript = source.match(new RegExp(`^export (?:async )?function ${library.calls}\\([\\s\\S]*?\\n}`, 'm'))[0]
  const called = library.calls.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
  library.blood = blood.split('\n').find((line) => line.includes(`npm.${called}(`)).trim()
}

const processes = () => readdirSync('/proc').filter((name) => /^\d+$/.test(name)).flatMap((pid) => {
  try {
    return [{ pid: Number(pid), args: readFileSync(`/proc/${pid}/cmdline`, 'utf8'), status: readFileSync(`/proc/${pid}/status`, 'utf8') }]
  } catch { return [] }
})
// The first thread can end while others still hold the connections open.
function running(pid) {
  try { return readdirSync(`/proc/${pid}/task`).length > 1 } catch { return false }
}
const field = (status, name) => Number(status.match(new RegExp(`${name}:\\s+(\\d+)`))?.[1] ?? 0)

export async function open(mode, port) {
  const dir = mkdtempSync(join(tmpdir(), 'shop-'))
  const child = spawn('tickets', [...mode, 'serve', dir], { stdio: ['ignore', 'inherit', 'inherit'] })
  const origin = `http://127.0.0.1:${port}`
  for (let i = 0; ; i++) {
    if ((await fetch(`${origin}/ready`).catch(() => null))?.ok) break
    if (i > 200 || child.exitCode !== null) throw new Error('the ticket shop did not start')
    await pause(25)
  }
  const keys = JSON.parse(readFileSync(join(dir, 'access.json'), 'utf8'))
  const sessions = {}
  async function post(who, body) {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${keys[who]}` }
    if (sessions[who]) Object.assign(headers, { 'mcp-session-id': sessions[who], 'mcp-protocol-version': '2025-06-18' })
    const response = await fetch(`${origin}/mcp`, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', ...body }) })
    const text = await response.text()
    if (!response.ok) throw new Error(`${response.status} ${text}`)
    sessions[who] ??= response.headers.get('mcp-session-id')
    const json = text.startsWith('{') ? text : text.match(/^data: (\{.*)$/m)?.[1]
    return json && JSON.parse(json)
  }
  for (const who of ['ada', 'bo']) {
    await post(who, { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'lab', version: '1' } } })
    await post(who, { method: 'notifications/initialized' })
  }
  let id = 1
  return {
    child,
    /** Runs one operation as a person and returns its typed result. */
    async call(who, name, args = {}) {
      const reply = await post(who, { id: ++id, method: 'tools/call', params: { name, arguments: args } })
      if (reply.error || reply.result.isError) throw new Error(JSON.stringify(reply.error ?? reply.result.structuredContent))
      return reply.result.structuredContent
    },
    /** The Bun process that this server started, if a call has needed one. */
    bun() {
      const found = processes().find(({ args, status }) => args.includes('worker.mjs') && field(status, 'PPid') === child.pid)
      return found && { pid: found.pid, megabytes: Math.round(field(found.status, 'VmRSS') / 1024) }
    },
    /** Ends Bun from outside, as a crash would, and times the next call. */
    async kill() {
      const { pid } = this.bun()
      process.kill(pid, 'SIGKILL')
      // A call that reaches Bun while it is dying may or may not have run, and the app reports it as uncertain.
      while (running(pid)) await pause(1)
      const { ms } = await timed(() => this.call('ada', 'check', { email: 'a@example.com', seats: 1 }))
      return { pid, next: this.bun().pid, ms }
    },
    megabytes: () => Math.round(field(readFileSync(`/proc/${child.pid}/status`, 'utf8'), 'VmRSS') / 102.4) / 10,
    close: () => child.kill(),
  }
}

export async function timed(run) {
  const from = performance.now()
  const value = await run()
  return { value, ms: performance.now() - from }
}

/** Runs one package both ways, taking turns, so a busy computer affects both the same. */
export async function compare(shop, library, runs = 11) {
  const alone = [], through = []
  let result
  for (let i = 0; i < runs; i++) {
    alone.push((await timed(library.alone)).ms)
    const call = await timed(() => shop.call('ada', library.op, library.args()))
    through.push(call.ms)
    result = call.value
  }
  return { result, alone: median(alone), through: median(through) }
}

/** Reads as a second person every `every` ms and reports how long each read took. Returns a function that stops. */
export function watch(shop, every, report) {
  const from = performance.now()
  const timer = setInterval(async () => {
    const at = performance.now() - from
    const { ms } = await timed(() => shop.call('bo', 'sales'))
    report({ at, ms })
  }, every)
  return () => clearInterval(timer)
}
