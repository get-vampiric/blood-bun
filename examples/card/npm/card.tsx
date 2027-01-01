import { readFileSync } from 'node:fs'
import type { CardText } from './index.ts'

// Satori reads Tailwind classes from `tw`.
declare module 'react' { interface HTMLAttributes<T> { tw?: string } }

const font = (path: string) => readFileSync(new URL(`node_modules/@fontsource/${path}-normal.woff`, import.meta.url))

export const fonts = [
  { name: 'Outfit', data: font('outfit/files/outfit-latin-400'), weight: 400 as const },
  { name: 'Outfit', data: font('outfit/files/outfit-latin-600'), weight: 600 as const },
  { name: 'Plex', data: font('ibm-plex-mono/files/ibm-plex-mono-latin-400'), weight: 400 as const },
]

export const tailwindConfig = {
  theme: { extend: { colors: { page: '#09080b', line: '#39343d', mute: '#bdb6be', text: '#f9f6f3', flash: '#ff233c' } } },
}

export const Card = ({ title, subtitle, code }: CardText) => (
  <div tw="flex flex-col justify-between w-full h-full px-20 py-18 bg-page text-text" style={{ fontFamily: 'Outfit' }}>
    <div tw="flex flex-col">
      <div tw="flex items-end text-8xl font-semibold" style={{ letterSpacing: '-0.035em', lineHeight: 1 }}>
        {title}
        <svg width="22" height="18" viewBox="0 0 22 18" style={{ margin: '0 0 15px 9px' }}><path d="M6 0h16l-6 18H0z" fill="#ff233c" /></svg>
      </div>
      <div tw="flex mt-5 text-4xl text-mute">{subtitle}</div>
    </div>
    <div tw="flex pt-7 border-t border-line text-2xl text-mute" style={{ fontFamily: 'Plex' }}>{code}</div>
  </div>
)
