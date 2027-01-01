// Measures what the bridge adds to a Stripe call. Takes under a minute.
//   docker run --rm --init --network none --cpus 4 blood-bun bun test/measure.mjs
// Runs alternate between the choices, so a busy machine affects all of them. Each line gives the
// median of five runs, then the lowest and highest run.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import { createInterface } from 'node:readline'
import { stripeApi } from './stripe-api.mjs'

const RUNS = 5
const COUNT = 400
const WIDTH = 8
const sorted = (list) => [...list].sort((a, b) => a - b)
const at = (list, share) => sorted(list)[Math.min(list.length - 1, Math.floor(list.length * share))]

// The same Stripe call made by Bun alone.
if (process.argv[2] === 'direct') {
  const { stripe } = (await import('./exports.mjs')).default
  const some = async (n) => { for (let i = 0; i < n; i++) await stripe.customers.list({ limit: 2 }) }
  await some(200)
  const times = []
  for (let i = 0; i < COUNT; i++) {
    const from = performance.now()
    await some(1)
    times.push((performance.now() - from) * 1000)
  }
  console.log(JSON.stringify(times))
  const from = performance.now()
  await Promise.all(Array.from({ length: WIDTH }, () => some(COUNT)))
  console.log(JSON.stringify({ calls: WIDTH * COUNT, ns: (performance.now() - from) * 1e6, ok: true }))
  process.exit(0)
}

const api = await stripeApi()
const env = { ...process.env, STRIPE_API: api.url, STRIPE_KEY: 'sk_test_bridge' }
for (const email of ['a@example.com', 'b@example.com']) {
  await fetch(`${api.url}/v1/customers`, { method: 'POST', headers: { authorization: 'Bearer sk_test_bridge' }, body: `email=${email}` })
}

const results = new Map()
const note = (name, unit, value) => {
  if (!results.has(name)) results.set(name, { unit, values: [] })
  results.get(name).values.push(value)
}
async function run(name, command, args) {
  const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'inherit'] })
  const lines = []
  for await (const line of createInterface({ input: child.stdout })) lines.push(JSON.parse(line))
  if (child.exitCode === null) await once(child, 'exit')
  if (child.exitCode !== 0) throw new Error(`${name} exited with ${child.exitCode}`)
  const [times, together] = lines.slice(-2)
  if (!together.ok) throw new Error(`${name}: a call failed`)
  note(`${name}, p50`, 'us', at(times, 0.5))
  note(`${name}, p99`, 'us', at(times, 0.99))
  note(`${name}, ${WIDTH} at once`, 'calls/s', together.calls / (together.ns / 1e9))
  return lines[0]
}
const bridge = (name, target, value) => run(name, 'probe', [
  'measure', 'test/exports.mjs', '/tmp', target, JSON.stringify(value), String(COUNT), String(WIDTH),
])

async function workerMemory() {
  const child = spawn('probe', ['hold', 'test/exports.mjs', '/tmp'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
  const [line] = await once(createInterface({ input: child.stdout }), 'line')
  const status = readFileSync(`/proc/${JSON.parse(line).pid}/status`, 'utf8')
  child.kill('SIGKILL')
  return Number(status.match(/VmRSS:\s+(\d+)/)[1]) / 1024
}

const load = loadavg()[0]
for (let i = 0; i < RUNS; i++) {
  const bridged = await bridge('Stripe, Bun bridge', 'stripe.customers.list', { limit: 2 })
  note('Bun worker start', 'ms', bridged.us / 1000)
  note('Bun worker idle memory', 'MB', await workerMemory())
  await run('Stripe, Bun alone', 'bun', ['test/measure.mjs', 'direct'])
  await bridge('empty bridge call', 'echo', 0)
  await bridge('64 KB each way', 'echo', 'x'.repeat(65_536))
}
api.close()

console.log(`${cpus().length} CPUs, load ${load.toFixed(1)} before the run, ${RUNS} runs, no failed calls`)
for (const [name, { unit, values }] of results) {
  const show = (n) => (n >= 100 ? Math.round(n).toLocaleString('en') : n.toFixed(1))
  const [low, ...rest] = sorted(values)
  console.log(`${name.padEnd(36)} ${show(at(values, 0.5)).padStart(8)} ${unit.padEnd(8)} ${show(low)} to ${show(rest.at(-1))}`)
}
