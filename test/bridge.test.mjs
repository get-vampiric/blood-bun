import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterAll as after, beforeAll as before, test } from 'bun:test'
import { stripeApi } from './stripe-api.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'js-bridge-'))
let api
let steps
let exit

const probe = (mode, extra = [], env = {}) => spawn('probe', [mode, 'test/exports.mjs', scratch, ...extra], {
  env: { ...process.env, STRIPE_API: api.url, STRIPE_KEY: 'sk_test_bridge', ...env },
  stdio: ['ignore', 'pipe', 'pipe'],
})
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const gone = async (pid) => {
  for (let i = 0; i < 100 && alive(pid); i++) await new Promise((done) => setTimeout(done, 20))
  return !alive(pid)
}

before(async () => {
  api = await stripeApi()
  const child = probe('checks')
  steps = { stderr: '' }
  child.stderr.on('data', (text) => { steps.stderr += text })
  for await (const line of createInterface({ input: child.stdout })) {
    const seen = JSON.parse(line)
    steps[seen.step] = seen
  }
  exit = child.exitCode ?? (await once(child, 'exit'))[0]
})
after(() => api.close())

const value = (step) => {
  assert.equal(steps[step]?.ok, true, `${step}: ${steps[step]?.value}`)
  return JSON.parse(steps[step].value)
}
const failure = (step) => {
  assert.equal(steps[step]?.ok, false, `${step} should fail`)
  return steps[step]
}

test('the real Stripe package creates a customer and Blood reads it as a typed value', () => {
  assert.deepEqual(value('create'), { id: 'cus_1', email: 'ada@example.com', created: 1767225600, metadata: { seat: '12F' } })
  const [sent] = api.requests
  assert.deepEqual([sent.method, sent.path, sent.auth, sent.key], ['POST', '/v1/customers', 'Bearer sk_test_bridge', 'order-1'])
  assert.deepEqual(sent.form, { email: 'ada@example.com', name: 'Ada — λ', 'metadata[seat]': '12F' })
})

test('an idempotency key makes a repeated call safe', () => {
  assert.equal(value('create again').id, 'cus_1')
  assert.equal(value('second').id, 'cus_2')
  assert.equal(api.customers.length, 3)
})

test('automatic pagination works through a small wrapper', () => {
  assert.deepEqual(value('pages'), ['cus_1', 'cus_2', 'cus_3'])
})

test('a payment succeeds and a declined card keeps its Stripe code and status', () => {
  assert.deepEqual(value('pay'), { id: 'pi_1', amount: 1250, status: 'succeeded' })
  const declined = failure('declined')
  assert.match(declined.value, /card_declined/)
  assert.match(declined.value, /402/)
  assert.match(declined.value, /Your card was declined/)
})

test('webhook signatures verify, and a forged one is rejected', () => {
  assert.deepEqual(value('webhook'), { id: 'evt_1', type: 'payment_intent.succeeded' })
  assert.match(failure('forged webhook').value, /signature/i)
})

test('a package with a native add-on works', () => {
  assert.equal(value('native add-on'), 'a{color:red;margin:0}')
})

test('package output goes to stderr and never into the app stdout', () => {
  assert.equal(value('print'), true)
  assert.match(steps.stderr, /printed by a package/)
})

test('names the app did not export are refused before anything runs', () => {
  for (const name of ['constructor', 'stripe.constructor', 'echo.call', '__proto__.x', 'process.exit', 'stripe.nothing']) {
    const refused = failure(`refuse ${name}`)
    assert.match(refused.value, /Refused/, name)
    assert.equal(refused.may_have_run, false)
  }
})

test('a wrong type is an error, and a 3 MB reply arrives whole', () => {
  assert.match(failure('wrong type').value, /BadReply/)
  assert.equal(value('large'), 'x'.repeat(3_000_000))
})

test('a deadline ends one slow call without restarting the worker', () => {
  const slow = failure('slow')
  assert.match(slow.value, /Timeout/)
  assert.equal(slow.may_have_run, true)
  assert.ok(slow.ms < 500, `took ${slow.ms} ms`)
  assert.equal(value('after slow'), 1)
})

test('32 calls overlap in one worker and each gets its own answer', () => {
  assert.equal(value('together'), true)
  // One after another, the 100 ms sleeps alone would take 3200 ms.
  assert.ok(steps.together.ms < 1500, `took ${steps.together.ms} ms`)
})

test('an endless loop or a crash is reported, then a fresh worker answers', () => {
  assert.match(failure('spin').value, /Timeout/)
  assert.equal(value('after spin'), 2)
  const died = failure('die')
  assert.match(died.value, /Lost/)
  assert.equal(died.may_have_run, true)
  assert.equal(value('after die'), 3)
  assert.equal(value('replaced'), true)
})

test('a clean exit leaves no process or socket behind', async () => {
  assert.equal(exit, 0)
  assert.ok(await gone(steps.open.pid))
  assert.deepEqual(readdirSync(scratch), [])
})

test('the worker stops when the app is killed outright', async () => {
  const child = probe('hold')
  const [line] = await once(createInterface({ input: child.stdout }), 'line')
  const { pid } = JSON.parse(line)
  assert.ok(alive(pid))
  child.kill('SIGKILL')
  const stopped = await gone(pid)
  if (!stopped) process.kill(pid, 'SIGKILL')
  assert.ok(stopped, 'the worker outlived the app')
})

test('a worker that was killed between calls costs nobody an error', () => {
  assert.equal(value('after kill'), 5)
})

test('a missing runtime or a broken export file fails at startup with a reason', async () => {
  for (const [args, reason] of [
    [['hold', 'test/exports.mjs', '/tmp', '', '0', '0', '0', 'no-such-runtime'], /no-such-runtime could not start.*bun\.sh/],
    [['hold', 'test/missing.mjs', '/tmp'], /there is no .*missing\.mjs/],
  ]) {
    const child = spawn('probe', args, { stdio: ['ignore', 'pipe', 'ignore'] })
    const [line] = await once(createInterface({ input: child.stdout }), 'line')
    const seen = JSON.parse(line)
    assert.equal(seen.ok, false)
    assert.match(seen.value, reason)
  }
})

test('a plain Blood server stays responsive during a slow package call', async () => {
  const child = spawn('web', ['test/exports.mjs'], { stdio: ['ignore', 'pipe', 'ignore'] })
  try {
    const [port] = await once(createInterface({ input: child.stdout }), 'line')
    const get = async (path) => (await fetch(`http://127.0.0.1:${port}${path}`)).text()
    await get('/fast')
    const slow = get('/lane')
    await new Promise((done) => setTimeout(done, 50))
    const from = performance.now()
    assert.equal(await get('/fast'), 'fast')
    const waited = performance.now() - from
    console.log(`page during a slow call: ${waited.toFixed(1)} ms`)
    assert.ok(waited < 100, `took ${waited} ms`)
    assert.equal(await slow, 'slept 300')
  } finally {
    child.kill('SIGKILL')
  }
})
