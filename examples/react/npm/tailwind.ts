// Compiles the Tailwind classes in page.tsx once, when Bun starts. There is no build step.
import { readFileSync } from 'node:fs'
import { compile } from 'tailwindcss'

const theme = `
@import 'tailwindcss';
@font-face { font-family: Outfit; src: url(/font.woff2); font-weight: 100 900 }
@theme {
  --font-sans: Outfit, sans-serif;
  --color-page: #09080b; --color-line: #39343d; --color-mute: #bdb6be; --color-text: #f9f6f3;
  --color-flash: #ff233c; --color-rose: #ff6977;
}`

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const compiler = await compile(theme, {
  loadStylesheet: async (_, base) => ({ path: 'tailwind.css', base, content: read('node_modules/tailwindcss/index.css') }),
})

export const styles = compiler.build(read('page.tsx').split(/[\s"'`{}]+/))
