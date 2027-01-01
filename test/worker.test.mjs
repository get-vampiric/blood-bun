// What one call may do to the others. Talks to the worker directly, without Blood.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll as after, beforeAll as before, test } from 'bun:test'

const dir = mkdtempSync(join(tmpdir(), 'js-worker-'))
const entry = join(dir, 'exports.mjs')
const types = JSON.stringify(join(process.cwd(), 'js/types.ts'))
writeFileSync(entry, `
import { onExit, signal } from ${types}
export const slow = async (ms) => { await new Promise((done) => setTimeout(done, ms)); return 'paid' }
export const forgets = () => { Promise.reject(new Error('nobody waits for this')); return 'ok' }
export const later = () => { setTimeout(() => { throw new Error('too late') }); return 'ok' }
export const strange = () => { throw Object.create(null) }
export const spin = () => { for (;;); }
export const kind = (value) => Buffer.isBuffer(value) ? 'bytes' : JSON.stringify(value)
export const memory = () => { Bun.gc(true); return process.memoryUsage().rss / 1e6 }
export const fails = (error, cause) => { throw Object.assign(new Error('no', cause && { cause: new Error(cause) }), error) }
export const give = (kind) => ({ big: 2 ** 60, half: 1.5, whole: 7, loop: (() => { const a = {}; a.a = a; return a })() })[kind]
let closed = 0
export async function* unsendable() { try { yield 1; yield 2n } finally { closed++ } }
export const closedCount = () => closed
let aborted = 0
export const waits = () => new Promise((_, fail) => signal().addEventListener('abort', () => { aborted++; fail(new Error('stopped')) }))
export const abortedCount = () => aborted
export const finishLater = (path) => { onExit(async () => { await Bun.sleep(300); await Bun.write(path, 'sent') }); return 'ok' }
export async function* lots() { for (let i = 0; i < 20; i++) yield 'x'.repeat(1e6) }
`)
const pause = (ms) => new Promise((done) => setTimeout(done, ms))
const address = async (path) => {
  for (let i = 0; i < 200 && !existsSync(path); i++) await pause(20)
  return JSON.parse(readFileSync(path, 'utf8'))
}
const connect = async (path) => {
  const { port, hello, proof } = await address(path)
  const socket = net.connect(port, '127.0.0.1')
  socket.write(hello)
  assert.equal(String((await once(socket, 'data'))[0]), proof)
  return socket
}

// Sends one call and returns its last frame.
const call = (socket, target, ...args) => request(socket, target, [args])
function request(socket, target, content) {
  const name = Buffer.from(target)
  const body = Buffer.from(JSON.stringify(content))
  const head = Buffer.alloc(6)
  head.writeUInt32LE(2 + name.length + body.length, 0)
  head.writeUInt16LE(name.length, 4)
  return new Promise((done, fail) => {
    let held = Buffer.alloc(0)
    const closed = () => fail(new Error(`${target} lost its worker`))
    const read = (chunk) => {
      held = Buffer.concat([held, chunk])
      while (held.length >= 4 && held.length >= 4 + held.readUInt32LE(0)) {
        const end = 4 + held.readUInt32LE(0)
        const status = held[4]
        const json = held.toString('utf8', 5, end)
        held = held.subarray(end)
        if (status === 3) continue
        socket.off('data', read).off('close', closed)
        return done({ status, value: JSON.parse(json) })
      }
    }
    socket.on('data', read).once('close', closed)
    socket.write(Buffer.concat([head, name, body]))
  })
}

const path = join(dir, 'worker.json')
let worker
before(async () => {
  worker = spawn('bun', ['js/worker.mjs', entry, path], { stdio: ['pipe', 'ignore', 'ignore'] })
  ;(await connect(path)).destroy()
})
after(() => worker.kill('SIGKILL'))

test('another program on this computer gets nothing without the secret', async () => {
  const { port, hello } = await address(path)
  for (const opening of ['x'.repeat(64), hello.slice(0, 63) + 'x', hello + 'more', 'GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n' + 'x'.repeat(64)]) {
    const socket = net.connect(port, '127.0.0.1')
    let got = ''
    socket.on('data', (chunk) => { got += chunk }).on('error', () => {})
    socket.write(opening)
    await once(socket, 'close')
    assert.equal(got, '')
  }
})

test('one careless call does not end another person’s payment', async () => {
  const [payment, careless] = [await connect(path), await connect(path)]
  for (const name of ['forgets', 'later', 'strange']) {
    const paying = call(payment, 'slow', 100)
    assert.equal((await call(careless, name)).status, name === 'strange' ? 1 : 0)
    assert.deepEqual(await paying, { status: 0, value: 'paid' })
  }
})

test('text that looks like a marker stays text', async () => {
  const socket = await connect(path)
  for (const metadata of [{ $bytes: 'aGk=' }, { $undefined: 'true' }]) {
    assert.equal((await call(socket, 'kind', metadata)).value, JSON.stringify(metadata))
  }
  assert.equal((await call(socket, 'kind', { $bytes: ['aGk='] })).value, 'bytes')
})

test('a user’s own JSON can never pass for a file or for nothing', async () => {
  const socket = await connect(path)
  for (const json of [{ avatar: { $bytes: ['aGk='] } }, { $bytes: ['aGk='] }, { deleted: { $undefined: true } }]) {
    assert.equal((await request(socket, 'kind', [[json], 0, [0]])).value, JSON.stringify(json))
  }
  assert.equal((await request(socket, 'kind', [[{ $bytes: ['aGk='] }], 0, ['b']])).value, 'bytes')
})

test('the HTTP status and the cause survive, whichever way a package reports them', async () => {
  const socket = await connect(path)
  for (const error of [{ statusCode: 402 }, { status: 402 }, { response: { status: 402 } }, { $metadata: { httpStatusCode: 402 } }]) {
    assert.equal((await call(socket, 'fails', error)).value.status, 402, JSON.stringify(error))
  }
  assert.equal((await call(socket, 'fails', { status: 'bad' })).value.status, 0)
  assert.equal((await call(socket, 'fails', {}, 'connect ECONNREFUSED')).value.message, 'no: connect ECONNREFUSED')
})

test('an answer that cannot be sent is not reported as a failure of the package', async () => {
  const socket = await connect(path)
  for (const [kind, fields] of [['big', 'i'], ['half', 'i'], ['loop', 0], ['whole', ['i']]]) {
    assert.equal((await request(socket, 'give', [[kind], fields])).status, 4, kind)
  }
  assert.deepEqual(await request(socket, 'give', [['whole'], 'i']), { status: 0, value: 7 })
  assert.deepEqual(await request(socket, 'give', [['loop'], null]), { status: 0, value: null })
})

test('a stream that cannot be sent still closes its source', async () => {
  const socket = await connect(path)
  assert.equal((await call(socket, 'unsendable')).status, 4)
  await pause(20)
  assert.equal((await call(socket, 'closedCount')).value, 1)
})

test('work stops when Blood stops waiting for it', async () => {
  const [gone, socket] = [await connect(path), await connect(path)]
  call(gone, 'waits').catch(() => {})
  await pause(50)
  assert.equal((await call(socket, 'abortedCount')).value, 0)
  gone.destroy()
  await pause(50)
  assert.equal((await call(socket, 'abortedCount')).value, 1)
})

test('work saved for the end runs when the app is gone, and nothing stays behind', async () => {
  for (const how of ['closes', 'is killed']) {
    const folder = mkdtempSync(join(tmpdir(), 'js-ending-'))
    const own = join(folder, 'private')
    mkdirSync(own)
    copyFileSync('js/worker.mjs', join(own, 'worker.mjs'))
    const app = spawn('bun', ['-e', `
      const child = require('node:child_process').spawn('bun', [${JSON.stringify(join(own, 'worker.mjs'))}, ${JSON.stringify(entry)}, ${JSON.stringify(join(own, '1.json'))}], { stdio: ['pipe', 'ignore', 'ignore'] })
      process.on('SIGTERM', () => child.stdin.end()); setInterval(() => {}, 1000)`], { stdio: 'ignore' })
    assert.equal((await call(await connect(join(own, '1.json')), 'finishLater', join(folder, 'sent'))).value, 'ok')
    app.kill(how === 'closes' ? 'SIGTERM' : 'SIGKILL')
    for (let i = 0; i < 150 && existsSync(own); i++) await pause(20)
    app.kill('SIGKILL')
    assert.ok(existsSync(join(folder, 'sent')), `not sent when the app ${how}`)
    assert.ok(!existsSync(own), `the private folder stayed when the app ${how}`)
  }
})

test('a worker that cannot start says why', async () => {
  const broken = join(dir, 'broken.mjs')
  writeFileSync(broken, "import 'no-such-package'\n")
  for (const [file, reason] of [[broken, /no-such-package.*Run bun install in npm/], [join(dir, 'nowhere.mjs'), /there is no .*nowhere\.mjs.*BLOOD_BUN_ENTRY/]]) {
    const out = join(dir, 'why.json')
    const child = spawn('bun', ['js/worker.mjs', file, out], { stdio: ['pipe', 'ignore', 'ignore'] })
    assert.match((await address(out)).error, reason)
    if (child.exitCode === null) await once(child, 'exit')
    assert.equal(child.exitCode, 1)
    await Bun.file(out).delete()
  }
})

test('a pooled connection keeps nothing from earlier streams', async () => {
  const socket = await connect(path)
  await call(socket, 'lots')
  const first = (await call(socket, 'memory')).value
  for (let i = 0; i < 8; i++) await call(socket, 'lots')
  const grown = (await call(socket, 'memory')).value - first
  assert.ok(grown < 60, `kept ${grown.toFixed(0)} MB of 160 MB`)
}, 30_000)

test('a worker stuck in a loop ends when the app is gone', async () => {
  const stuck = join(dir, 'stuck.json')
  const app = spawn('bun', ['-e', `
    const child = require('node:child_process').spawn('bun', ['js/worker.mjs', ${JSON.stringify(entry)}, ${JSON.stringify(stuck)}], { stdio: ['pipe', 'ignore', 'ignore'] })
    console.log(child.pid); setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'inherit'] })
  const pid = Number((await once(app.stdout, 'data'))[0])
  call(await connect(stuck), 'spin').catch(() => {})
  await pause(200)
  app.kill('SIGKILL')
  const alive = () => { try { process.kill(pid, 0); return true } catch { return false } }
  for (let i = 0; i < 150 && alive(); i++) await pause(20)
  const outlived = alive()
  if (outlived) process.kill(pid, 'SIGKILL')
  assert.ok(!outlived, 'the worker outlived the app')
})
