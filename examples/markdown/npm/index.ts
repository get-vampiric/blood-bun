import hljs from 'highlight.js'
import { marked } from 'marked'

const renderer = new marked.Renderer()
renderer.code = ({ text, lang }) =>
  `<pre><code class="hljs">${hljs.highlight(text, { language: lang && hljs.getLanguage(lang) ? lang : 'plaintext' }).value}</code></pre>\n`

/** Turns Markdown into a web page with coloured code. */
export function article(markdown: string): string {
  return `<!doctype html>\n<meta charset="utf-8">\n${marked.parse(markdown, { async: false, renderer })}`
}
