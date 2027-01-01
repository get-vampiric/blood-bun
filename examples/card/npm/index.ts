import { Resvg } from '@resvg/resvg-js'
import satori from 'satori'
import { Card, fonts, tailwindConfig } from './card.tsx'
import type { Int } from './types.ts'

export interface CardText { title: string, subtitle: string, code: string }

/** Draws a card 1200 pixels wide and returns it as PNG. */
export async function card(text: CardText, height: Int): Promise<Uint8Array> {
  const svg = await satori(Card(text), { width: 1200, height, fonts, tailwindConfig })
  return new Resvg(svg).render().asPng()
}
