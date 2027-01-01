// Runs the functions that generate.mjs wrote, from compiled Blood, against the real packages.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterAll as after, beforeAll as before, test } from 'bun:test'
import sharp from 'sharp'
import { generate } from '../js/generate.mjs'
import { stripeApi } from './stripe-api.mjs'

const steps = {}
let api

async function run(mode, entry, ...extra) {
  const child = spawn('probe', [mode, entry, '/tmp', ...extra], {
    env: { ...process.env, STRIPE_API: api.url, STRIPE_KEY: 'sk_test_bridge' }, stdio: ['ignore', 'pipe', 'inherit'],
  })
  for await (const line of createInterface({ input: child.stdout })) {
    const seen = JSON.parse(line)
    steps[seen.step] = seen
  }
}

before(async () => {
  api = await stripeApi()
  const png = join(mkdtempSync(join(tmpdir(), 'typed-')), 'in.png')
  writeFileSync(png, await sharp({ create: { width: 32, height: 32, channels: 3, background: 'red' } }).png().toBuffer())
  await Promise.all([run('typed', 'test/npm/index.ts', png), run('streams', 'test/exports.mjs')])
})
after(() => api.close())

const value = (step) => {
  assert.equal(steps[step]?.ok, true, `${step}: ${steps[step]?.value}`)
  return JSON.parse(steps[step].value)
}
const failure = (step) => {
  assert.equal(steps[step]?.ok, false, `${step} should fail`)
  return steps[step].value
}

test('the committed Blood file matches its TypeScript', () => {
  assert.equal(generate('test/npm'), readFileSync('test/probe/npm.blood', 'utf8'))
})

test('a generated function returns a typed record with only the declared fields', () => {
  assert.deepEqual(value('typed 0'), { id: 'cus_1', email: 'ada@example.com', createdAt: 1767225600, metadata: {} })
  assert.deepEqual(value('typed pay'), { id: 'pi_1', amount: 1250, status: 'succeeded' })
  assert.match(failure('typed declined'), /card_declined/)
})

test('a field left out in Blood is left out of the request', () => {
  assert.deepEqual(api.requests.find((r) => r.key === 'k0').form, { email: 'ada@example.com' })
})

test('text and files cross in both directions', () => {
  assert.equal(value('typed markdown'), '<p><strong>hi</strong> $5</p>\n')
  assert.equal(value('typed file'), 8)
})

test('a stream reaches Blood item by item, across several pages', () => {
  assert.deepEqual(value('typed stream'), ['cus_1', 'cus_2', 'cus_3', 'cus_4', 'cus_5'])
  assert.deepEqual(value('stream all'), [20_000, 200_010_000])
})

test('stopping early ends the source', () => {
  assert.deepEqual(value('typed stream stopped'), ['cus_1'])
  assert.equal(value('endless ended'), true)
})

test('an error part way through keeps the items before it', () => {
  assert.match(failure('stream breaks after 2'), /source ended early/)
})

test('the timeout limits each wait, not the whole stream', () => {
  assert.equal(value('stream outlasts timeout'), true)
  assert.match(failure('stream stalls'), /Timeout/)
})

test('a plain call to a streaming function fails clearly and leaves the bridge usable', () => {
  assert.match(failure('stream called plainly'), /stream/)
  assert.equal(value('after streams'), 4)
})
