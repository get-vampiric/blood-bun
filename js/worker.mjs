// Answers calls from bridge.blood. Usage: bun worker.mjs <exports file> <address file>
// worker.blood carries this file inside every program. Run `bun js/embed.mjs` after a change.
// Request   u32 length | u16 target length | target | JSON [arguments, result fields?, files in the arguments?]
// Reply     u32 length | u8 status | JSON
//           status 0 value, 1 thrown, 2 refused, 3 one streamed item, 4 the answer could not be sent
// A stream sends any number of items and ends with a value or an error.
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [entry, addressPath] = process.argv.slice(2)
// A library that prints must never reach the app's stdout, which can carry a protocol.
process.stdout.write = process.stderr.write.bind(process.stderr)
console.log = console.info = console.debug = console.error

// Written in one step, so the app never reads half a file.
function publish(address) {
  writeFileSync(`${addressPath}.new`, JSON.stringify(address), { mode: 0o600 })
  renameSync(`${addressPath}.new`, addressPath)
}
function giveUp(reason) {
  publish({ error: reason })
  process.exit(1)
}

// What the package must finish before the program ends. types.ts registers it with `onExit`.
const EXIT_MS = 5000
const folder = dirname(addressPath)
const marker = join(folder, 'finishing')
const endings = []
globalThis[Symbol.for('blood-bun.onExit')] = (work) => {
  // The app gives a worker time to finish only when it finds this file.
  if (!endings.length) writeFileSync(marker, '')
  endings.push(work)
  watcher.postMessage(EXIT_MS)
}

// An app that was killed could not remove its private folder, so the worker does. It touches only its own files.
const mine = [join(folder, 'worker.mjs'), marker, addressPath]
function sweep() {
  for (const path of mine) rmSync(path, { force: true })
  try { rmdirSync(folder) } catch {}
}
let leaving = false
async function leave() {
  if (leaving) return
  leaving = true
  setTimeout(() => process.exit(0), EXIT_MS)
  await Promise.allSettled(endings.map(async (work) => work()))
  sweep()
  process.exit(0)
}
// The pipe closes when the app exits for any reason, including a crash.
process.stdin.on('end', leave).on('error', leave).resume()
// A package stuck in a loop never sees that, so a second thread watches for the app as well.
const watch = `import { rmSync, rmdirSync } from 'node:fs'
let grace = 0
onmessage = (event) => { grace = event.data }
const timer = setInterval(() => {
  if (process.ppid === ${process.ppid}) return
  clearInterval(timer)
  setTimeout(() => {
    for (const path of ${JSON.stringify(mine)}) rmSync(path, { force: true })
    try { rmdirSync(${JSON.stringify(folder)}) } catch {}
    process.kill(process.pid, 'SIGKILL')
  }, grace)
}, 500)`
const watcher = new Worker(URL.createObjectURL(new Blob([watch], { type: 'text/javascript' })), { smol: true, type: 'module' })
watcher.unref()

// Each call's own signal, for `signal()` in types.ts. It is made only when a function asks for it.
const calls = new AsyncLocalStorage()
globalThis[Symbol.for('blood-bun.signal')] = () => calls.getStore()?.signal()

if (!Bun.semver.satisfies(Bun.version, '>=1.4.0')) giveUp(`blood-bun needs Bun 1.4 or later, and this is ${Bun.version}. Run bun upgrade`)
const file = resolve(entry === 'npm/index.ts' ? process.env.BLOOD_BUN_ENTRY ?? entry : entry)
if (!existsSync(file)) giveUp(`there is no ${file}. Start the program from the folder that holds npm/, or set BLOOD_BUN_ENTRY to the full path of index.ts`)
let loaded
try {
  loaded = await import(pathToFileURL(file))
} catch (error) {
  console.error(error)
  const reason = explain(error)
  giveUp(`${entry} did not load. ${reason}${/Cannot find (package|module)/.test(reason) ? '. Run bun install in npm/' : ''}`)
}
const exported = loaded.default ?? loaded
// Once loaded, one careless call must not end the calls of everyone else.
process.on('unhandledRejection', (error) => console.error(error))
process.on('uncaughtException', (error) => console.error(error))
const MAX_REQUEST = 16 * 1024 * 1024

class Refused extends Error {}

// Walks "stripe.customers.create" from the names the app exported. Built-in object and function
// members stay out of reach, so "constructor" or "call" can never turn a name into code.
function find(target) {
  const names = target.split('.')
  if (!Object.hasOwn(exported, names[0])) throw new Refused(`${names[0]} is not exported`)
  let owner
  let value = exported
  for (const name of names) {
    if (value == null || name in Object.prototype || name in Function.prototype) {
      throw new Refused(`${target} is not callable`)
    }
    owner = value
    value = value[name]
  }
  if (typeof value !== 'function') throw new Refused(`${target} is not callable`)
  return [owner, value]
}

// JSON has no bytes or undefined. These markers match bun.Bytes and bun.Args.maybe in Blood.
const file64 = (value) => Buffer.from(value.$bytes[0], 'base64')
const absent = (value) => (value?.$undefined === true ? undefined : value)
function decode(json) {
  if (!json.includes('"$')) return JSON.parse(json)
  let [args, fields, files] = JSON.parse(json)
  // A function that takes free-form JSON says where its files are, so a user's own data can never pass for one.
  if (files) args = args.map((value, i) => open(absent(value), files[i]))
  else args = args.map((value) => find64(absent(value)))
  return [args, fields]
}

// Turns every marked value into a buffer.
function find64(value) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value.$bytes)) return file64(value)
  for (const name of Object.keys(value)) value[name] = find64(value[name])
  return value
}

// Turns only the values that `files` points at into buffers.
function open(value, files) {
  if (!files || value == null) return value
  if (files === 'b') return file64(value)
  if (Array.isArray(files)) return value.map((item) => open(item, files[0]))
  if (files['()']) return value.map((item, i) => open(item, files['()'][i]))
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, open(item, files['*'] ?? files[name])]))
}

function bytes() { return { $bytes: [Buffer.from(this.buffer, this.byteOffset, this.byteLength).toString('base64')] } }

// Swaps in the byte form while encoding, then puts the originals back before any package code can run.
function encode(value) {
  const buffers = Buffer.prototype.toJSON
  Buffer.prototype.toJSON = bytes
  Uint8Array.prototype.toJSON = bytes
  try {
    return JSON.stringify(value) ?? 'null'
  } finally {
    Buffer.prototype.toJSON = buffers
    delete Uint8Array.prototype.toJSON
  }
}

class Unsendable extends Error {}

// Copies only the fields that the generated Blood type declares.
function keep(value, fields) {
  if (!fields || value == null) return value
  if (fields === 'i') {
    if (Number.isSafeInteger(value)) return value
    throw new Unsendable(`${text(value)} is not a whole number that JavaScript holds exactly. Return it as text or as number`)
  }
  if (Array.isArray(fields)) return value.map((item) => keep(item, fields[0]))
  if (fields['()']) return value.map((item, i) => keep(item, fields['()'][i]))
  const names = fields['*'] ? Object.keys(value) : Object.keys(fields)
  return Object.fromEntries(names.map((name) => [name, keep(value[name], fields['*'] ?? fields[name])]))
}

// The function has finished, so a failure here must not read as if the package had thrown.
function pack(value, fields) {
  try {
    return encode(keep(value, fields))
  } catch (error) {
    throw error instanceof Unsendable ? error : new Unsendable(`its answer does not fit its TypeScript type: ${text(error?.message)}`)
  }
}

function text(value) {
  try { return value == null ? '' : String(value) } catch { return 'unprintable' }
}

// `fetch failed` says nothing without the cause behind it.
function explain(error) {
  const parts = [text(error?.message ?? error)]
  for (let cause = error?.cause; cause && parts.length < 4; cause = cause.cause) {
    const more = text(cause.message ?? cause)
    if (more && !parts.some((part) => part.includes(more))) parts.push(more)
  }
  return parts.join(': ')
}

function failure(error) {
  if (error instanceof Refused) return [2, JSON.stringify({ message: error.message })]
  if (error instanceof Unsendable) return [4, JSON.stringify({ message: error.message })]
  // Stripe and the AI SDK, then most others, then axios, then AWS.
  const status = [error?.statusCode, error?.status, error?.response?.status, error?.$metadata?.httpStatusCode]
    .find((n) => Number.isInteger(n) && n > 0) ?? 0
  return [1, JSON.stringify({
    name: text(error?.name ?? 'Error'),
    message: explain(error),
    code: text(error?.code ?? error?.cause?.code),
    status,
  })]
}

// Returns the last frame to send.
async function answer(socket, frame) {
  try {
    const split = 2 + frame.readUInt16LE(0)
    const [owner, fn] = find(frame.toString('utf8', 2, split))
    const [args, fields] = decode(frame.toString('utf8', split))
    const value = await fn.apply(owner, args)
    // The function returns nothing in TypeScript, whatever it really gave back.
    if (fields === null) return [0, 'null']
    if (typeof value?.[Symbol.asyncIterator] !== 'function') return [0, pack(value, fields)]
    await stream(socket, value[Symbol.asyncIterator](), fields)
    return [0, 'null']
  } catch (error) {
    try { return failure(error) } catch { return [1, '{"name":"Error","message":"an error that cannot be read"}'] }
  }
}

// Waits for Blood to read before asking for more, and ends the source when Blood stops listening.
async function stream(socket, items, fields) {
  const closed = Symbol('closed')
  let stop
  const onClose = () => stop?.(closed)
  // Each wait has its own promise. One shared promise would keep every item alive for as long as the
  // connection, which outlives many calls.
  const wait = (start) => new Promise((done, fail) => {
    stop = done
    if (socket.destroyed) done(closed)
    else start(done, fail)
  })
  socket.on('close', onClose)
  let open = true
  try {
    for (;;) {
      const step = await wait((done, fail) => Promise.resolve(items.next()).then(done, fail))
      if (step === closed) return
      if (step.done) {
        open = false
        return
      }
      if (send(socket, [3, pack(step.value, fields)])) continue
      let drained
      await wait((done) => socket.once('drain', drained = done))
      socket.off('drain', drained)
    }
  } finally {
    socket.off('close', onClose)
    // Lets the source close its files and connections, however the stream ended.
    if (open) Promise.try(() => items.return?.()).catch(() => {})
  }
}

function send(socket, [status, json]) {
  const size = Buffer.byteLength(json)
  const out = Buffer.allocUnsafe(5 + size)
  out.writeUInt32LE(1 + size, 0)
  out[4] = status
  out.write(json, 5)
  return socket.write(out)
}

// Blood closes the connection when it stops waiting for a call. That aborts the call's signal.
class Call {
  constructor(socket) { this.socket = socket }
  signal() {
    if (this.abort) return this.abort.signal
    this.abort = new AbortController()
    this.stop = () => this.abort.abort(new Error('Blood stopped waiting for this call'))
    if (this.socket.destroyed) this.stop()
    else this.socket.once('close', this.stop)
    return this.abort.signal
  }
  end() { if (this.stop) this.socket.off('close', this.stop) }
}

// Each connection carries one call at a time. Calls on different connections overlap.
function serve(socket) {
  let held = []
  let size = 0
  socket.on('data', async (chunk) => {
    held.push(chunk)
    size += chunk.length
    if (size < 4) return
    if (held[0].length < 4) held = [Buffer.concat(held)]
    const need = 4 + held[0].readUInt32LE(0)
    if (need > MAX_REQUEST || size > need) return socket.destroy()
    if (size < need) return
    const frame = held.length === 1 ? held[0] : Buffer.concat(held)
    held = []
    size = 0
    const call = new Call(socket)
    const reply = await calls.run(call, () => answer(socket, frame.subarray(4)))
    call.end()
    if (!socket.destroyed) send(socket, reply)
  })
}

// Any program on this computer can reach a loopback port. Only the app can read the private folder that
// holds these, so the app shows `hello` first and this process answers with `proof`.
const hello = randomBytes(32).toString('hex')
const proof = randomBytes(32).toString('hex')
const server = net.createServer({ noDelay: true }, (socket) => {
  let opening = Buffer.alloc(0)
  const late = setTimeout(() => socket.destroy(), 5000)
  socket.on('error', () => socket.destroy()).on('close', () => clearTimeout(late))
  socket.on('data', function greet(chunk) {
    opening = Buffer.concat([opening, chunk])
    if (opening.length < hello.length) return
    socket.off('data', greet)
    clearTimeout(late)
    if (opening.length !== hello.length || !timingSafeEqual(opening, Buffer.from(hello))) return socket.destroy()
    serve(socket)
    socket.write(proof)
  })
})
server.listen(0, '127.0.0.1', () => {
  publish({ port: server.address().port, hello, proof })
})
