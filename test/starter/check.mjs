// What a new vampiric user does: start a project, add npm with one command, and call a package from an operation.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { after, test } from 'node:test'

const project = mkdtempSync('/work/npm-')
const read = (path) => readFileSync(join(project, path), 'utf8')
function edit(path, from, to) {
  const text = read(path)
  assert.ok(text.includes(from), `${path} lacks ${from}`)
  writeFileSync(join(project, path), text.replace(from, () => to))
}
function tool(...args) {
  const result = spawnSync('blood-bun', args, { cwd: project, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}
const workers = () => readdirSync('/proc').filter((name) => /^\d+$/.test(name)).filter((pid) => {
  try { return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('worker.mjs') } catch { return false }
})

let running
after(() => running?.kill())

async function start() {
  const child = spawn('vampiric', ['start', project], { stdio: ['ignore', 'pipe', 'pipe'] })
  running = child
  let errors = ''
  child.stderr.on('data', (text) => { errors += text })
  const { value } = await createInterface({ input: child.stdout })[Symbol.asyncIterator]().next()
  assert.ok(value, errors)
  const key = JSON.parse(read('.vampiric/state/access.json')).observe
  let session
  let id = 1
  async function post(body) {
    const reply = await fetch('http://127.0.0.1:4317/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', ...body }), headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${key}`,
      ...session && { 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' } } })
    session ??= reply.headers.get('mcp-session-id')
    const text = await reply.text()
    const json = text.startsWith('{') ? text : text.match(/^data: (\{.*)$/m)?.[1]
    return json && JSON.parse(json)
  }
  await post({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } } })
  await post({ method: 'notifications/initialized' })
  return {
    call: async (name, args = {}) => (await post({ id: ++id, method: 'tools/call', params: { name, arguments: args } })).result.structuredContent,
    async stop() {
      const closed = once(child, 'close')
      child.kill('SIGTERM')
      await closed
      assert.equal(errors, '')
      assert.equal(child.exitCode, 0)
    },
  }
}

test('one command adds npm to a new project, and it still starts', async () => {
  await (await start()).stop()
  const said = tool('add')
  assert.doesNotMatch(said, /Left for you/, said)
  assert.match(read('app/main.blood'), /std\.tasks\.PoolTasks, live\.Background, npm\.Vampiric, bun\.Live, Breakroom/)
  assert.equal(tool('add'), 'Nothing to change.\n')
  const server = await start()
  assert.deepEqual(workers(), [], 'Bun starts on the first call that needs it')
  await server.stop()
})

test('an operation uses a package, and a slow one holds up nobody', async () => {
  const pkg = mkdtempSync('/tmp/shout-')
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'shout', version: '1.0.0', type: 'module', exports: './index.js', types: './index.d.ts', bin: './index.js' }))
  writeFileSync(join(pkg, 'index.js'), "export const shout = text => text + '!'\n")
  writeFileSync(join(pkg, 'index.d.ts'), 'export function shout(text: string): string\n')
  tool('add', `shout@file:${pkg}`)
  edit('npm/index.ts', '/** Turns', `import { shout } from 'shout'

export async function nap(ms: number): Promise<string> {
  await new Promise(done => setTimeout(done, ms))
  return shout('awake')
}

/** Turns`)
  tool('generate')
  edit('app/operations.blood', '\npub layer Breakroom: live.Application {', `
@derive(std.Json, std.JsonSchema)
@std.Json(deny_unknown_fields)
priv struct Said { priv value: str }

priv fn slug(_state: State, _actor: live.Actor, _input: Empty) -> Said needs { bun.Packages } fails { live.Fault } {
    Said { value: npm.slug("Hello Breakroom") catch { _ => fail live.Fault { code: "npm_failed" } } }
}

priv fn nap(_state: State, _actor: live.Actor, _input: Empty) -> Said needs { bun.Packages } fails { live.Fault } {
    Said { value: npm.nap(2000.0) catch { _ => fail live.Fault { code: "npm_failed" } } }
}

pub layer Breakroom: live.Application needs { bun.Packages } {`)
  edit('app/operations.blood', '        reg.finish()?', `        let _ = reg.query(live.Spec { name: "slug", grant: "read", description: "Ask npm for a slug." }, slug)?
        let _ = reg.query(live.Spec { name: "nap", grant: "read", description: "Ask npm to wait." }, nap)?
        reg.finish()?`)
  const server = await start()
  assert.deepEqual(await server.call('slug'), { value: 'hello-breakroom' })
  let done = false
  const slow = server.call('nap').finally(() => { done = true })
  await new Promise((go) => setTimeout(go, 200))
  const times = []
  for (let i = 0; i < 50; i++) {
    const from = performance.now()
    await server.call('choices')
    times.push(performance.now() - from)
  }
  assert.equal(done, false)
  console.log(`reads during a 2 second npm call: slowest ${Math.max(...times).toFixed(1)} ms`)
  assert.ok(Math.max(...times) < 200)
  assert.deepEqual(await slow, { value: 'awake!' })
  await server.stop()
  assert.deepEqual(workers(), [], 'Bun stops with the app')
})
