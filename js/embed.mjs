// Puts worker.mjs inside the Blood package, so a program carries its own copy.
// Usage: bun js/embed.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
// Blood reads `$` inside a string as interpolation.
const text = JSON.stringify(readFileSync(join(root, 'js/worker.mjs'), 'utf8')).replaceAll('$', '$$$$')
const blood = `/// Written by js/embed.mjs from js/worker.mjs. Edit that file and run it again.
namespace bun

priv const WORKER: str = ${text}
`
const out = join(root, 'worker.blood')
if (!process.argv.includes('--check')) writeFileSync(out, blood)
else if (readFileSync(out, 'utf8') !== blood) {
  console.error('worker.blood is out of date. Run bun js/embed.mjs')
  process.exit(1)
}
