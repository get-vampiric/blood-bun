// What one call may do to the others. Talks to the worker directly, without Blood.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll as after, beforeAll as before, test } from 'bun:test'

const dir = mkdtempSync(join(tmpdir(), 'js-worker-'))
const entry = join(dir, 'exports.mjs')
writeFileSync(entry, `
export const slow = async (ms) => { await new Promise((done) => setTimeout(done, ms)); return 'paid' }
export const forgets = () => { Promise.reject(new Error('nobody waits for this')); return 'ok' }
export const later = () => { setTimeout(() => { throw new Error('too late') }); return 'ok' }
export const strange = () => { throw Object.create(null) }
export const spin = () => { for (;;); }
export const kind = (value) => Buffer.isBuffer(value) ? 'bytes' : JSON.stringify(value)
export const memory = () => { Bun.gc(true); return process.memoryUsage().rss / 1e6 }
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
function call(socket, target, ...args) {
  const name = Buffer.from(target)
  const body = Buffer.from(JSON.stringify([args]))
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
