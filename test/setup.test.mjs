// Sets up ordinary Blood projects with the command, importing this package over Git as a user would.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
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
  const commit = (tag) => {
    ok(copy, 'git', 'add', '-A')
    ok(copy, 'git', '-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'x')
    ok(copy, 'git', 'tag', tag)
  }
  commit(`v${version}`)
  const own = join(copy, 'package.blood')
  writeFileSync(own, readFileSync(own, 'utf8').replace(version, '0.0.1'))
  commit('v0.0.1')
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
  const added = tool(root, 'add', `shout@file:${join(root, 'shout')}`, '--json')
  assert.equal(added.code, 0, added.out)
  assert.deepEqual(JSON.parse(added.out).scripts_not_run, ['shout'])
  assert.equal(existsSync(join(root, 'script-ran')), false)
  writeFileSync(join(root, 'npm/index.ts'), "import { shout } from 'shout'\nexport const loud = (text: string): string => shout(text)\n")
  const stale = tool(root, 'generate', '--check')
  assert.equal(stale.code, 1)
  assert.match(stale.err, /out of date/)
  assert.equal(tool(root, 'generate').code, 0)
  assert.match(run(root, 'blood', 'run', 'hello.main').err, /hi!/)
})

test('a main it does not recognise is left alone, and the missing step is printed', () => {
  const odd = main.replace('provide { std.sys.Host, std.tasks.PoolTasks } {', 'provide { std.tasks.PoolTasks, std.sys.Host } {')
  const root = project({ 'package.blood': manifest, 'main.blood': odd })
  const result = tool(root, 'add')
  assert.equal(result.code, 0, result.err)
  assert.equal(readFileSync(join(root, 'main.blood'), 'utf8'), odd)
  assert.match(result.out, /Left for you:\n- Where main provides std\.sys\.Host, add bun\.Direct, bun\.Live/)
})

test('a main with one layer to a line keeps its shape', () => {
  const tall = main.replace('provide { std.sys.Host, std.tasks.PoolTasks } {', 'provide {\n        std.sys.Host,\n        std.tasks.PoolTasks,\n    } {')
  const root = project({ 'package.blood': manifest, 'main.blood': tall })
  const result = tool(root, 'add')
  assert.equal(result.code, 0, result.err)
  assert.equal(readFileSync(join(root, 'main.blood'), 'utf8'), tall.replace('PoolTasks,\n', 'PoolTasks,\n        bun.Direct,\n        bun.Live,\n'))
  const ran = run(root, 'blood', 'run', 'hello.main')
  assert.match(ran.err, /hello-from-blood/, ran.out + ran.err)
})

test('a package that cannot be installed leaves the project as it was', () => {
  const root = project({ 'package.blood': manifest, 'main.blood': main })
  const result = tool(root, 'add', 'no-such-package-here', '--json')
  assert.equal(result.code, 1)
  assert.match(JSON.parse(result.out).error, /no-such-package-here/)
  assert.deepEqual(readdirSync(root).sort(), ['main.blood', 'package.blood'])
})

test('a project on another version is told, and add moves it', () => {
  const root = project({ 'package.blood': manifest, 'main.blood': main })
  assert.equal(tool(root, 'add').code, 0)
  const path = join(root, 'package.blood')
  writeFileSync(path, readFileSync(path, 'utf8').replace(`v${version}`, 'v0.0.1'))
  const stale = tool(root, 'generate')
  assert.equal(stale.code, 1)
  assert.match(stale.err, /uses blood-bun 0\.0\.1 and this command is .*Run blood-bun add/)
  const moved = tool(root, 'add')
  assert.equal(moved.code, 0, moved.err)
  assert.match(readFileSync(path, 'utf8'), new RegExp(`tag: "v${version.replaceAll('.', '\\.')}"`))
  assert.equal(tool(root, 'generate').code, 0)
})

test('agents that open the project later are told about blood-bun', () => {
  const files = { 'package.blood': manifest, 'main.blood': main }
  const text = (root, name) => readFileSync(join(root, name), 'utf8')
  const notes = (root, name) => text(root, name).split('<!-- blood-bun -->').length - 1

  const bare = project(files)
  assert.equal(tool(bare, 'add').code, 0)
  assert.match(text(bare, 'AGENTS.md'), /run `blood-bun guide`/)
  assert.ok(text(bare, 'AGENTS.md').includes(`blood-bun#v${version}\``))
  assert.equal(text(bare, 'CLAUDE.md'), '@AGENTS.md\n')
  // Moving from another version replaces the note and keeps what is around it.
  const edited = `# Mine\n\n${text(bare, 'AGENTS.md').replace(`#v${version}`, '#v0.0.1')}\nMore.\n`
  writeFileSync(join(bare, 'AGENTS.md'), edited)
  const path = join(bare, 'package.blood')
  writeFileSync(path, readFileSync(path, 'utf8').replace(`v${version}`, 'v0.0.1'))
  assert.equal(tool(bare, 'add').code, 0)
  assert.equal(text(bare, 'AGENTS.md'), edited.replace('#v0.0.1', `#v${version}`))
  // A note that someone removed stays removed.
  writeFileSync(join(bare, 'AGENTS.md'), '# Mine\n')
  assert.equal(tool(bare, 'add').out, 'Nothing to change.\n')

  const linked = project({ ...files, 'AGENTS.md': '# Rules', 'CLAUDE.md': 'Read AGENTS.md first.\n' })
  assert.equal(tool(linked, 'add').code, 0)
  assert.match(text(linked, 'AGENTS.md'), /^# Rules\n\n<!-- blood-bun -->/)
  assert.equal(text(linked, 'CLAUDE.md'), 'Read AGENTS.md first.\n')

  const separate = project({ ...files, 'AGENTS.md': '# Rules\n', 'CLAUDE.md': '# Other rules\n' })
  assert.equal(tool(separate, 'add').code, 0)
  assert.deepEqual([notes(separate, 'AGENTS.md'), notes(separate, 'CLAUDE.md')], [1, 1])

  const claude = project({ ...files, 'CLAUDE.md': '# Rules\n' })
  assert.equal(tool(claude, 'add').code, 0)
  assert.equal(notes(claude, 'CLAUDE.md'), 1)
  assert.equal(existsSync(join(claude, 'AGENTS.md')), false)
})

test('a broken npm/package.json is reported as JSON too', () => {
  const root = project({ 'package.blood': manifest, 'main.blood': main, 'npm/package.json': '{ nope', 'npm/index.ts': 'export {}' })
  const result = tool(root, 'generate', '--json')
  assert.equal(result.code, 1)
  assert.match(JSON.parse(result.out).error, /package\.json is not valid JSON/)
})

test('whatever TypeScript calls things, the Blood compiles', () => {
  const root = project({ 'package.blood': manifest, 'main.blood': main })
  assert.equal(tool(root, 'add').code, 0)
  const words = `as break catch const continue defer derive do else ensures enum fails false fn for fork fuzz global if impl in is layer
    let linear loop match move mut namespace native needs priv provide pub recur region requires return scope self service shareable
    struct test trait true try type unsafe use view where while yield each bun std npm live str bool option vec`.split(/\s+/)
  const types = ['Vec', 'Option', 'Result', 'Map', 'Set', 'Box', 'String', 'Self', 'Error', 'Bytes', 'Vampiric', 'Ordering', 'Shared', 'Mutex']
  writeFileSync(join(root, 'npm/index.ts'), `
    export interface Words { ${words.map((word) => `${word}: string`).join(', ')}, $ref?: string, 'a-b': string | null }
    export function slug(w: Words): Words { return w }
    ${words.map((word) => `const call_${word} = (r_${word}: string): string => r_${word}\nexport { call_${word} as ${word} }`).join('\n')}
    ${words.map((word, i) => `export const param${i}: (${/^(break|catch|const|continue|do|else|enum|false|for|if|in|return|true|try|while|let|yield)$/.test(word) ? `${word}_` : word}: string, userId: string, user_id: string) => string = () => ''`).join('\n')}
    export async function* stream(each: string, bun: unknown): AsyncGenerator<string> { yield each }
    export const nothing: (std: Record<string, boolean[]>, file?: Uint8Array) => void = () => {}
  `)
  writeFileSync(join(root, 'npm/more.ts'), types.map((name) => `export interface ${name} { id: string, note?: string, all: string[], by: Record<string, string> }`).join('\n'))
  const index = readFileSync(join(root, 'npm/index.ts'), 'utf8')
  writeFileSync(join(root, 'npm/index.ts'), `import type * as more from './more.ts'\n${index}\n${types.map((name) => `export const use${name} = (a: more.${name}): more.${name}[] => [a]`).join('\n')}`)
  writeFileSync(join(root, 'main.blood'), 'namespace hello\n\npub fn main() { () }\n')
  const made = tool(root, 'generate')
  assert.equal(made.code, 0, made.err)
  const checked = run(root, 'blood', 'check', '--all-errors')
  assert.equal(checked.code, 0, (checked.err + checked.out).slice(0, 3000))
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
