#!/usr/bin/env bun
// Adds npm packages to a Blood project and writes typed Blood functions for npm/index.ts.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { Problem, generate } from './generate.mjs'

const home = join(import.meta.dirname, '..')
const { version } = JSON.parse(readFileSync(join(home, 'package.json'), 'utf8'))
const source = process.env.BLOOD_BUN_SOURCE ?? 'https://github.com/get-vampiric/blood-bun.git'
const CAPS = ['Clock', 'Fs', 'Net', 'Process']

const usage = `blood-bun ${version}
Call npm packages from Blood as typed functions.

Usage, from a Blood project:
  blood-bun add [package...] [--app folder]   set up npm/ and install packages
  blood-bun generate [--check]                write the Blood functions for npm/index.ts
  blood-bun guide                             explain everything, for an agent or a person

Add --json to add or generate for a result that programs can read.

Start with:
  blood-bun add marked`

const index = `// Ordinary TypeScript. Blood calls each exported function as npm.<name in snake case>.
// Run \`blood-bun generate\` after a change. \`blood-bun guide\` lists the types you can use.

/** Turns a title into a URL slug. */
export function slug(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}
`

const read = (path) => readFileSync(path, 'utf8')
const done = []
const todo = []
const skipped = []
let functions = []

function parse(path) {
  try { return JSON.parse(read(path)) } catch (error) { throw new Problem(`${path} is not valid JSON: ${error.message}`) }
}

// Comments may mention anything, so look at the code alone.
const code = (path) => (existsSync(path) ? read(path).replace(/^\s*\/\/.*$/gm, '') : '')

function write(root, path, text) {
  const target = join(root, path)
  const before = existsSync(target) ? read(target) : undefined
  if (before === text) return
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, text)
  done.push(`${before === undefined ? 'created' : 'changed'} ${path}`)
}

function findRoot() {
  // A project that has npm/ already keeps using it, even inside a larger workspace.
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'npm/index.ts')) && existsSync(join(dir, 'npm/package.json'))) return dir
    if (dir === dirname(dir)) break
  }
  for (const name of ['workspace.blood', 'package.blood']) {
    for (let dir = process.cwd(); ; dir = dirname(dir)) {
      if (existsSync(join(dir, name))) return dir
      if (dir === dirname(dir)) break
    }
  }
  throw new Problem('No workspace.blood or package.blood here. Run this inside a Blood project.')
}

/** The package whose main uses npm. npm/package.json remembers it. */
function findApp(root, asked) {
  if (asked) {
    const app = relative(root, resolve(asked)) || '.'
    if (!existsSync(join(root, app, 'package.blood'))) throw new Problem(`${asked} has no package.blood.`)
    return app
  }
  const manifest = join(root, 'npm/package.json')
  const saved = existsSync(manifest) && parse(manifest).blood?.app
  if (saved) return saved
  if (!existsSync(join(root, 'workspace.blood'))) return '.'
  const members = /members:\s*\[([^\]]*)\]/.exec(code(join(root, 'workspace.blood')))?.[1] ?? ''
  const folders = [...members.matchAll(/"([^"]+)"/g)].flatMap(([, name]) => {
    if (!name.endsWith('/*')) return [name]
    const parent = name.slice(0, -2)
    return existsSync(join(root, parent)) ? readdirSync(join(root, parent)).map((child) => `${parent}/${child}`) : []
  })
  const apps = folders.filter((dir) => /\bentry:/.test(code(join(root, dir, 'package.blood'))))
  if (apps.length === 1) return apps[0]
  throw new Problem(apps.length ? `Several packages have an entry. Choose one with --app: ${apps.join(', ')}`
    : 'No package has an entry. Name the one that uses npm with --app.')
}

const usesVampiric = (root, app) => code(join(root, app, 'package.blood')).includes('name: "live"')

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 })
  if (result.error?.code === 'ENOENT') throw new Problem(`${command} is not installed or not on PATH.`)
  if (result.status !== 0) throw new Problem(`${command} ${args.join(' ')} failed:\n${(result.stderr || result.stdout || String(result.error)).trim()}`)
}

/** The blood-bun version that a project imports, or undefined if it does not say. */
function imported(root, app) {
  const copy = join(root, 'packages/bun/package.blood')
  if (existsSync(copy)) return /version:\s*"([^"]+)"/.exec(code(copy))?.[1]
  return /name:\s*"bun"[^{}]*\{[^{}]*tag:\s*"v([^"]+)"/.exec(code(join(root, app, 'package.blood')))?.[1]
}

/** Adds the Blood package, or moves it to this version. A project that keeps its packages in packages/ gets a copy there. */
function addDependency(root, app) {
  const manifest = join(app, 'package.blood')
  const text = read(join(root, manifest))
  const has = code(join(root, manifest)).includes('name: "bun"')
  const now = imported(root, app)
  if (has && (!now || now === version)) return
  const caps = `caps: [${CAPS.map((cap) => `.${cap}`).join(', ')}]`
  if (!existsSync(join(root, 'packages/live/package.blood'))) {
    run('blood', ['pkg', 'add', source, '--tag', `v${version}`, '--name', 'bun', ...CAPS.flatMap((cap) => ['--caps', cap])], join(root, app))
    done.push(`changed ${manifest}`, 'changed package.lock')
    return
  }
  for (const name of readdirSync(home).filter((name) => name.endsWith('.blood'))) {
    if (name === 'workspace.blood' || name.endsWith('_tests.blood')) continue
    write(root, `packages/bun/${name}`, read(join(home, name)))
  }
  const workspace = read(join(root, 'workspace.blood'))
  if (!code(join(root, 'workspace.blood')).includes('"packages/bun"')) {
    write(root, 'workspace.blood', workspace.replace(/members:\s*\[/, (open) => `${open}"packages/bun", `))
  }
  if (has) return
  const dep = `Dep { name: "bun", ${caps} }`
  const added = text.replace(/\bdeps:\s*\[/, (open) => `${open}${dep}, `)
  if (added === text) todo.push(`In ${manifest}, add deps: [${dep}]`)
  else write(root, manifest, added)
}

/** Puts the layers in the provide list that holds std.sys.Host, if there is exactly one. */
function addLayers(root, app, vampiric) {
  const layers = vampiric ? 'live.Background, npm.Vampiric, bun.Live' : 'bun.Direct, bun.Live'
  const files = readdirSync(join(root, app)).filter((name) => name.endsWith('.blood') && !name.endsWith('_tests.blood') && name !== 'npm.blood')
  if (files.some((name) => code(join(root, app, name)).includes('bun.Live'))) return
  const list = /provide\s*\{\s*(std\.sys\.Host(?:\s*,\s*std\.[\w.]+)*)(\s*,[^{}]*?)?\s*\}\s*\{/g
  const found = files.flatMap((name) => [...read(join(root, app, name)).matchAll(list)].map((match) => ({ name, match })))
  if (found.length !== 1) {
    todo.push(`Where main provides std.sys.Host, add ${layers} after the std layers`)
    return
  }
  const [{ name, match }] = found
  const text = read(join(root, app, name))
  const rest = (match[2] ?? '').replace(/^[\s,]+|[\s,]+$/g, '')
  const all = [...match[1].split(','), ...layers.split(','), ...rest ? [rest] : []].map((layer) => layer.trim())
  // Keeps one layer to a line where the program had that.
  const indent = /\n([ \t]*)std\.sys\.Host/.exec(match[0])?.[1]
  const next = indent === undefined ? `provide { ${all.join(', ')} } {`
    : `provide {\n${all.map((layer) => `${indent}${layer},`).join('\n')}\n${indent.replace(/ {4}$|\t$/, '')}} {`
  write(root, join(app, name), text.slice(0, match.index) + next + text.slice(match.index + match[0].length))
}

/** Tells every agent that opens the project later. The note goes in the files the project already has. */
function tellAgents(root, app) {
  const note = `<!-- blood-bun -->
## npm packages

This project calls npm packages from Blood through blood-bun. Before you add a package or change \`npm/index.ts\`, run \`blood-bun guide\` and follow it. Never edit \`${join(app, 'npm.blood')}\`, because \`blood-bun generate\` writes it.

If the command is missing, run \`bun add --global github:get-vampiric/blood-bun#v${version}\`.
<!-- /blood-bun -->`
  const has = (name) => existsSync(join(root, name))
  const files = ['AGENTS.md', 'CLAUDE.md'].filter(has)
  if (!files.length) {
    write(root, 'AGENTS.md', `${note}\n`)
    return write(root, 'CLAUDE.md', '@AGENTS.md\n')
  }
  for (const name of files) {
    const text = read(join(root, name))
    // A CLAUDE.md that points to AGENTS.md already has the note.
    if (name === 'CLAUDE.md' && files.length === 2 && text.includes('AGENTS.md')) continue
    const old = /<!-- blood-bun -->[^]*?<!-- \/blood-bun -->/
    write(root, name, old.test(text) ? text.replace(old, () => note) : `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${note}\n`)
  }
}

function writeFunctions(root, app, check) {
  const folder = join(root, 'npm')
  if (!existsSync(join(folder, 'index.ts'))) throw new Problem('There is no npm/index.ts yet. Run blood-bun add first.')
  const now = imported(root, app)
  if (now && now !== version) throw new Problem(`This project uses blood-bun ${now} and this command is ${version}. Run blood-bun add to move the project to ${version}.`)
  const from = process.cwd()
  process.chdir(root)
  let text
  try { text = generate('npm', { vampiric: usesVampiric(root, app) }) } finally { process.chdir(from) }
  functions = [...text.matchAll(/^pub fn (.*) \{$/gm)].map(([, signature]) => `npm.${signature}`)
  const out = join(app, 'npm.blood')
  if (!check) return write(root, out, text)
  if (!existsSync(join(root, out)) || read(join(root, out)) !== text) throw new Problem(`${out} is out of date. Run blood-bun generate.`)
}

/** Packages whose install script did not run. Most work anyway, and the caller should know if one does not. */
function unrun(root) {
  const folder = join(root, 'npm/node_modules')
  if (!existsSync(folder)) return []
  const names = readdirSync(folder).filter((name) => !name.startsWith('.'))
    .flatMap((name) => (name.startsWith('@') ? readdirSync(join(folder, name)).map((child) => `${name}/${child}`) : [name]))
  return names.filter((name) => {
    const path = join(folder, name, 'package.json')
    if (!existsSync(path)) return false
    const { scripts } = parse(path)
    return ['preinstall', 'install', 'postinstall'].some((script) => scripts?.[script])
  })
}

/** Installs packages. A failure, such as a misspelt name, leaves the project as it was. */
function install(root, app, packages) {
  const fresh = !existsSync(join(root, 'npm'))
  if (!existsSync(join(root, 'npm/package.json'))) {
    write(root, 'npm/package.json', JSON.stringify({ name: 'npm', private: true, type: 'module', blood: { app } }, null, 2) + '\n')
  }
  try {
    // Install scripts run someone else's code on this computer, so they stay off.
    run('bun', packages.length ? ['add', '--exact', '--ignore-scripts', ...packages] : ['install', '--ignore-scripts'], join(root, 'npm'))
  } catch (error) {
    if (fresh) rmSync(join(root, 'npm'), { recursive: true })
    throw error
  }
  for (const name of packages) done.push(`installed ${name}`)
  skipped.push(...unrun(root))
}

function add(root, app, packages) {
  install(root, app, packages)
  if (!existsSync(join(root, 'npm/index.ts'))) write(root, 'npm/index.ts', index)
  if (!existsSync(join(root, 'npm/types.ts'))) {
    copyFileSync(join(home, 'js/types.ts'), join(root, 'npm/types.ts'))
    done.push('created npm/types.ts')
  }
  const ignore = existsSync(join(root, '.gitignore')) ? read(join(root, '.gitignore')) : ''
  if (!/^(\/?npm\/)?node_modules\/?$/m.test(ignore)) {
    write(root, '.gitignore', `${ignore}${ignore && !ignore.endsWith('\n') ? '\n' : ''}npm/node_modules/\n`)
  }
  // Only on the first add and on a move to another version, so a note that someone removed stays removed.
  const moving = imported(root, app) !== version
  addDependency(root, app)
  if (moving) tellAgents(root, app)
  addLayers(root, app, usesVampiric(root, app))
  writeFunctions(root, app, false)
}

const changes = () => done.map((line) => { const [, action, name] = /^(\w+) (.*)$/.exec(line); return { action, name } })

function main([command, ...rest], json) {
  if (command === 'help' || command === '--help' || command === '-h') return console.log(usage)
  if (command === '--version' || command === '-v') return console.log(version)
  if (command === 'guide') return console.log(read(join(home, 'skills/blood-bun/SKILL.md')).replace(/^---\n[^]*?\n---\n\n/, '').trimEnd())
  const packages = []
  let asked, check = false
  while (rest.length) {
    const word = rest.shift()
    if (word === '--app' && command === 'add' && rest.length) asked = rest.shift()
    else if (word === '--check' && command === 'generate') check = true
    else if (command === 'add' && !word.startsWith('-')) packages.push(word)
    else throw new Problem(usage)
  }
  if (command !== 'add' && command !== 'generate') throw new Problem(usage)
  const root = findRoot()
  const app = findApp(root, asked)
  if (command === 'add') add(root, app, packages)
  else writeFunctions(root, app, check)
  if (json) {
    return console.log(JSON.stringify({ ok: true, changes: changes(), todo, functions, ...skipped.length ? { scripts_not_run: skipped } : {} }, null, 2))
  }
  const paint = (code, text) => (process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[${code}m${text}\x1b[0m` : text)
  for (const line of done) {
    const [, verb, rest] = /^(\w+) (.*)$/.exec(line)
    console.log(`${paint(verb === 'changed' ? 33 : 32, verb)} ${rest}`)
  }
  if (!done.length) console.log('Nothing to change.')
  if (skipped.length) console.log(`\nInstall scripts did not run for: ${skipped.join(', ')}. Most packages work without them.`)
  if (todo.length) console.log(`\n${paint(1, 'Left for you:')}\n- ${todo.join('\n- ')}`)
  else if (command === 'add' && done.includes('created npm/index.ts')) console.log(`\nNext: write a function in ${paint(1, 'npm/index.ts')}, then run ${paint(1, 'blood-bun generate')}.`)
}

const words = process.argv.slice(2)
const json = words.includes('--json')
try {
  if (!globalThis.Bun?.semver.satisfies(Bun.version, '>=1.4.0')) throw new Problem(`blood-bun needs Bun 1.4 or later${globalThis.Bun ? `, and this is ${Bun.version}. Run bun upgrade.` : '. Run it with Bun.'}`)
  main(words.filter((word) => word !== '--json'), json)
} catch (error) {
  if (!(error instanceof Problem) && !json) throw error
  if (json) console.log(JSON.stringify({ ok: false, error: error instanceof Problem ? error.message : `blood-bun itself failed: ${error.stack}`, ...done.length ? { changes: changes() } : {} }, null, 2))
  else console.error(error.message)
  process.exit(1)
}
