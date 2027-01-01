import { renderToStaticMarkup } from 'react-dom/server'
import { Page } from './page.tsx'
import type { Int } from './types.ts'

export interface Deploy { commit: string, title: string, branch: string, seconds: Int, state: string }

/** Renders the list of deploys as a web page. */
export function page(title: string, deploys: Deploy[]): string {
  return '<!doctype html>' + renderToStaticMarkup(Page({ title, deploys }))
}
