// Answers calls from bridge.blood. Usage: bun worker.mjs <exports file> <address file>
// worker.blood carries this file inside every program. Run `bun js/embed.mjs` after a change.
// Request   u32 length | u16 target length | target | JSON [arguments, fields to keep?]
// Reply     u32 length | u8 status | JSON       status 0 value, 1 thrown, 2 refused, 3 one streamed item
// A stream sends any number of items and ends with a value or an error.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { renameSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [entry, addressPath] = process.argv.slice(2)
// A library that prints must never reach the app's stdout, which can carry a protocol.
process.stdout.write = process.stderr.write.bind(process.stderr)
console.log = console.info = console.debug = console.error
// The pipe closes when the app exits for any reason, including a crash.
process.stdin.on('end', () => process.exit(0)).on('error', () => process.exit(0)).resume()
// A package stuck in a loop never sees that, so a second thread watches for the app as well.
const watch = `setInterval(() => { if (process.ppid !== ${process.ppid}) process.kill(process.pid, 'SIGKILL') }, 500)`
new Worker(URL.createObjectURL(new Blob([watch], { type: 'text/javascript' })), { smol: true }).unref()

const loaded = await import(pathToFileURL(resolve(entry)))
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

// JSON has no bytes or undefined. These markers match bun.Bytes and bun.Args.maybe in Blood. Their values
// are not text, so a map of texts from a user can never look like one.
function decode(json) {
  if (!json.includes('"$')) return JSON.parse(json)
  return JSON.parse(json, (_, value) => {
    if (Array.isArray(value?.$bytes)) return Buffer.from(value.$bytes[0], 'base64')
    return value?.$undefined === true ? undefined : value
  })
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

// Copies only the fields that the generated Blood type declares.
function keep(value, fields) {
  if (!fields || value == null) return value
  if (Array.isArray(fields)) return value.map((item) => keep(item, fields[0]))
  if (fields['()']) return value.map((item, i) => keep(item, fields['()'][i]))
  const names = fields['*'] ? Object.keys(value) : Object.keys(fields)
  return Object.fromEntries(names.map((name) => [name, keep(value[name], fields['*'] ?? fields[name])]))
}

function text(value) {
  try { return value == null ? '' : String(value) } catch { return 'unprintable' }
}

function failure(error) {
  if (error instanceof Refused) return [2, JSON.stringify({ message: error.message })]
  const status = Number.isInteger(error?.statusCode) && error.statusCode > 0 ? error.statusCode : 0
  return [1, JSON.stringify({
    name: text(error?.name ?? 'Error'),
    message: text(error?.message ?? error),
    code: text(error?.code),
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
    if (typeof value?.[Symbol.asyncIterator] !== 'function') return [0, encode(keep(value, fields))]
    await stream(socket, value[Symbol.asyncIterator](), fields)
    return [0, 'null']
  } catch (error) {
    return failure(error)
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
  try {
    for (;;) {
      const step = await wait((done, fail) => Promise.resolve(items.next()).then(done, fail))
      if (step === closed) {
        Promise.resolve(items.return?.()).catch(() => {})
        return
      }
      if (step.done) return
      if (send(socket, [3, encode(keep(step.value, fields))])) continue
      let drained
      await wait((done) => socket.once('drain', drained = done))
      socket.off('drain', drained)
    }
  } finally { socket.off('close', onClose) }
}

function send(socket, [status, json]) {
  const size = Buffer.byteLength(json)
  const out = Buffer.allocUnsafe(5 + size)
  out.writeUInt32LE(1 + size, 0)
  out[4] = status
  out.write(json, 5)
  return socket.write(out)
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
    const reply = await answer(socket, frame.subarray(4))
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
  writeFileSync(`${addressPath}.new`, JSON.stringify({ port: server.address().port, hello, proof }), { mode: 0o600 })
  renameSync(`${addressPath}.new`, addressPath)
})
