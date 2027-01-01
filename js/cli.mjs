#!/usr/bin/env bun
// Adds npm packages to a Blood project and writes typed Blood functions for npm/index.ts.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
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
let functions = []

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
  const saved = existsSync(manifest) && JSON.parse(read(manifest)).blood?.app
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

/** Adds the Blood package. A project that keeps its packages in packages/ gets a copy there. */
function addDependency(root, app) {
  const manifest = join(app, 'package.blood')
  const text = read(join(root, manifest))
  if (code(join(root, manifest)).includes('name: "bun"')) return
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
  const list = /provide \{ (std\.sys\.Host(?:, std\.[\w.]+)*)(, [^{}\n]+)? \} \{/g
  const found = files.flatMap((name) => [...read(join(root, app, name)).matchAll(list)].map((match) => ({ name, match })))
  if (found.length !== 1) {
    todo.push(`Where main provides std.sys.Host, add ${layers} after the std layers`)
    return
  }
  const [{ name, match }] = found
  const text = read(join(root, app, name))
  const next = `provide { ${match[1]}, ${layers}${match[2] ?? ''} } {`
  write(root, join(app, name), text.slice(0, match.index) + next + text.slice(match.index + match[0].length))
}

function writeFunctions(root, app, check) {
  const folder = join(root, 'npm')
  if (!existsSync(join(folder, 'index.ts'))) throw new Problem('There is no npm/index.ts yet. Run blood-bun add first.')
  const from = process.cwd()
  process.chdir(root)
  let text
  try { text = generate('npm', { vampiric: usesVampiric(root, app) }) } finally { process.chdir(from) }
  functions = [...text.matchAll(/^pub fn (.*) \{$/gm)].map(([, signature]) => `npm.${signature}`)
  const out = join(app, 'npm.blood')
  if (!check) return write(root, out, text)
  if (!existsSync(join(root, out)) || read(join(root, out)) !== text) throw new Problem(`${out} is out of date. Run blood-bun generate.`)
}

function add(root, app, packages) {
  if (!existsSync(join(root, 'npm/index.ts'))) {
    write(root, 'npm/index.ts', index)
    mkdirSync(join(root, 'npm'), { recursive: true })
  }
  if (!existsSync(join(root, 'npm/types.ts'))) {
    copyFileSync(join(home, 'js/types.ts'), join(root, 'npm/types.ts'))
    done.push('created npm/types.ts')
  }
  if (!existsSync(join(root, 'npm/package.json'))) {
    write(root, 'npm/package.json', JSON.stringify({ name: 'npm', private: true, type: 'module', blood: { app } }, null, 2) + '\n')
  }
  const ignore = existsSync(join(root, '.gitignore')) ? read(join(root, '.gitignore')) : ''
  if (!/^(\/?npm\/)?node_modules\/?$/m.test(ignore)) {
    write(root, '.gitignore', `${ignore}${ignore && !ignore.endsWith('\n') ? '\n' : ''}npm/node_modules/\n`)
  }
  // Install scripts run someone else's code on this computer, so they stay off.
  if (packages.length) run('bun', ['add', '--exact', '--ignore-scripts', ...packages], join(root, 'npm'))
  else run('bun', ['install', '--ignore-scripts'], join(root, 'npm'))
  for (const name of packages) done.push(`installed ${name}`)
  addDependency(root, app)
  addLayers(root, app, usesVampiric(root, app))
  writeFunctions(root, app, false)
}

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
    const changes = done.map((line) => { const [, action, name] = /^(\w+) (.*)$/.exec(line); return { action, name } })
    return console.log(JSON.stringify({ ok: true, changes, todo, functions }, null, 2))
  }
  const paint = (code, text) => (process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[${code}m${text}\x1b[0m` : text)
  for (const line of done) {
    const [, verb, rest] = /^(\w+) (.*)$/.exec(line)
    console.log(`${paint(verb === 'changed' ? 33 : 32, verb)} ${rest}`)
  }
  if (!done.length) console.log('Nothing to change.')
  if (todo.length) console.log(`\n${paint(1, 'Left for you:')}\n- ${todo.join('\n- ')}`)
  else if (command === 'add' && done.includes('created npm/index.ts')) console.log(`\nNext: write a function in ${paint(1, 'npm/index.ts')}, then run ${paint(1, 'blood-bun generate')}.`)
}

const words = process.argv.slice(2)
const json = words.includes('--json')
try {
  main(words.filter((word) => word !== '--json'), json)
} catch (error) {
  if (!(error instanceof Problem)) throw error
  if (json) console.log(JSON.stringify({ ok: false, error: error.message }, null, 2))
  else console.error(error.message)
  process.exit(1)
}
