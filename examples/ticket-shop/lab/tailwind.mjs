// Compiles the Tailwind classes in page.html when the server starts. There is no build step.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const from = createRequire(new URL('../npm/index.ts', import.meta.url))
const { compile } = await import(from.resolve('tailwindcss'))
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const compiler = await compile(read('style.css'), {
  loadStylesheet: async (_, base) => ({ path: 'tailwind.css', base, content: readFileSync(from.resolve('tailwindcss/index.css'), 'utf8') }),
})
export const styles = compiler.build(read('page.html').split(/[\s"'`]+/))
