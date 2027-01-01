// Sets up ordinary Blood projects with the command, importing this package over Git as a user would.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll as before, test } from 'bun:test'

const here = process.cwd()
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const scratch = mkdtempSync(join(tmpdir(), 'setup-'))
const origin = join(scratch, 'blood-bun.git')
const env = { ...process.env, BLOOD_PKG_ALLOW_LOCAL: '1', BLOOD_BUN_SOURCE: `file://${origin}` }

function run(cwd, command, ...args) {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 120_000 })
  return { code: result.status, out: result.stdout, err: result.stderr }
}
function ok(...args) {
  const result = run(...args)
  assert.equal(result.code, 0, result.err + result.out)
  return result.out
}
const tool = (cwd, ...args) => run(cwd, 'bun', join(here, 'js/cli.mjs'), ...args)

const main = `namespace hello

pub fn main() {
    provide { std.sys.Host, std.tasks.PoolTasks } {
        std.sys.Stdio.eprintln(npm.slug("Hello from Blood") ?? "failed")
    }
}
`
const manifest = 'Package { name: "hello", entry: "hello.main" }\n'

function project(files) {
  const root = mkdtempSync(join(scratch, 'p-'))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

before(() => {
  const copy = join(scratch, 'copy')
  cpSync(here, copy, { recursive: true, filter: (path) => !/node_modules|\.blood$|\.git$/.test(path) || /[a-z_]+\.blood$/.test(path) })
  ok(copy, 'git', 'init', '-q', '-b', 'main')
  ok(copy, 'git', 'add', '-A')
  ok(copy, 'git', '-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'x')
  ok(copy, 'git', 'tag', `v${version}`)
  ok(scratch, 'git', 'clone', '-q', '--bare', copy, origin)
})

test('one command sets up a workspace, and the program runs', () => {
  const root = project({ 'workspace.blood': 'Workspace { toolchain: "0.0.30", members: ["app"] }\n', 'app/package.blood': manifest, 'app/main.blood': main })
  const first = tool(root, 'add')
  assert.equal(first.code, 0, first.err)
  for (const line of ['created npm/index.ts', 'created app/npm.blood', 'changed app/package.blood', 'changed app/main.blood']) {
    assert.match(first.out, new RegExp(line.replace('/', '\\/')))
  }
  assert.doesNotMatch(first.out, /Left for you/)
  const ran = run(root, 'blood', 'run', 'hello.main')
  assert.match(ran.err, /hello-from-blood/, ran.out + ran.err)
  assert.equal(tool(root, 'add').out, 'Nothing to change.\n')
  assert.equal(tool(root, 'generate', '--check').code, 0)
})

test('a project that is a single package works too, from any folder inside it', () => {
  const root = project({ 'package.blood': manifest, 'main.blood': main, 'docs/x.md': '' })
  const first = tool(join(root, 'docs'), 'add')
  assert.equal(first.code, 0, first.err)
  const ran = run(root, 'blood', 'run', 'hello.main')
  assert.match(ran.err, /hello-from-blood/, ran.out + ran.err)
})

test('a local package installs without its scripts, and its function reaches Blood', () => {
  const root = project({
    'package.blood': manifest, 'main.blood': main.replace('npm.slug("Hello from Blood")', 'npm.loud("hi")'),
    'shout/package.json': JSON.stringify({ name: 'shout', version: '1.0.0', type: 'module', exports: './index.js', types: './index.d.ts', scripts: { postinstall: 'touch ../script-ran' } }),
    'shout/index.js': "export const shout = (text) => text + '!'\n", 'shout/index.d.ts': 'export function shout(text: string): string\n',
  })
  assert.equal(tool(root, 'add', `shout@file:${join(root, 'shout')}`).code, 0)
  assert.equal(existsSync(join(root, 'script-ran')), false)
  writeFileSync(join(root, 'npm/index.ts'), "import { shout } from 'shout'\nexport const loud = (text: string): string => shout(text)\n")
  const stale = tool(root, 'generate', '--check')
  assert.equal(stale.code, 1)
  assert.match(stale.err, /out of date/)
  assert.equal(tool(root, 'generate').code, 0)
  assert.match(run(root, 'blood', 'run', 'hello.main').err, /hi!/)
})

test('a main it does not recognise is left alone, and the missing step is printed', () => {
  const odd = main.replace('provide { std.sys.Host, std.tasks.PoolTasks } {', 'provide {\n        std.sys.Host\n    } {')
  const root = project({ 'package.blood': manifest, 'main.blood': odd })
  const result = tool(root, 'add')
  assert.equal(result.code, 0, result.err)
  assert.equal(readFileSync(join(root, 'main.blood'), 'utf8'), odd)
  assert.match(result.out, /Left for you:\n- Where main provides std\.sys\.Host, add bun\.Direct, bun\.Live/)
})

test('problems say what to do', () => {
  const empty = project({ 'x.txt': '' })
  assert.match(tool(empty, 'add').err, /inside a Blood project/)
  const bare = tool(empty)
  assert.equal(bare.code, 1)
  assert.match(bare.err, /Usage, from a Blood project/)
  const two = project({ 'workspace.blood': 'Workspace { members: ["a", "b"] }', 'a/package.blood': manifest, 'b/package.blood': manifest })
  assert.match(tool(two, 'add').err, /--app: a, b/)
  const root = project({ 'package.blood': manifest, 'main.blood': main })
  assert.equal(tool(root, 'add').code, 0)
  writeFileSync(join(root, 'npm/index.ts'), 'export const when = () => new Date()\n')
  const refused = tool(root, 'generate')
  assert.equal(refused.code, 1)
  assert.match(refused.err, /npm\/index\.ts:1:\d+ Date has no JSON form/)
})

test('help and the version work anywhere', () => {
  const empty = project({ 'x.txt': '' })
  const help = tool(empty, '--help')
  assert.equal(help.code, 0)
  assert.match(help.out, /Usage, from a Blood project/)
  assert.equal(tool(empty, '--version').out.trim(), version)
})

test('a folder with its own npm/ keeps using it inside a larger workspace', () => {
  const index = (name) => `export function ${name}(): string { return '' }\n`
  const root = project({
    'workspace.blood': 'Workspace { members: ["a", "b"] }',
    'npm/index.ts': index('outer'), 'npm/package.json': '{}',
    'a/package.blood': manifest, 'a/main.blood': main, 'a/npm/index.ts': index('inner'), 'a/npm/package.json': '{}',
    'b/package.blood': manifest,
  })
  const result = tool(join(root, 'a'), 'generate')
  assert.equal(result.code, 0, result.err)
  assert.match(readFileSync(join(root, 'a/npm.blood'), 'utf8'), /pub fn inner\(/)
})

test('an agent gets its guide, its results and its errors in a form it can use', () => {
  const root = project({ 'package.blood': manifest, 'main.blood': main })
  assert.match(tool(root, 'guide').out, /^# blood-bun\n/)
  const added = JSON.parse(tool(root, 'add', '--json').out)
  assert.equal(added.ok, true)
  assert.deepEqual(added.todo, [])
  assert.ok(added.changes.some(({ action, name }) => action === 'created' && name === 'npm/index.ts'))
  assert.deepEqual(added.functions, ['npm.slug(title: str) -> str needs { bun.Packages } fails { bun.Error }'])
  writeFileSync(join(root, 'npm/index.ts'), 'export const when = () => new Date()\n')
  const refused = tool(root, 'generate', '--json')
  assert.equal(refused.code, 1)
  assert.match(JSON.parse(refused.out).error, /npm\/index\.ts:1:\d+ Date has no JSON form/)
})
