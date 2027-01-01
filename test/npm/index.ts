// Ordinary TypeScript. Blood can call every function exported here.
import { marked } from 'marked'
import sharp from 'sharp'
import Stripe from 'stripe'
import type { Int } from '../../js/types.ts'

const api = new URL(process.env.STRIPE_API ?? 'https://api.stripe.com')
const stripe = new Stripe(process.env.STRIPE_KEY ?? 'sk_test_bridge', {
  host: api.hostname, port: api.port || undefined, protocol: api.protocol === 'http:' ? 'http' : 'https',
  maxNetworkRetries: 0, telemetry: false,
})

export interface Customer {
  id: string
  email: string | null
  createdAt: Int
  metadata: Record<string, string>
}

const customer = (from: Stripe.Customer): Customer =>
  ({ id: from.id, email: from.email, createdAt: from.created, metadata: from.metadata })

/** Creates a customer. Reuse `key` to retry safely. */
export async function createCustomer(
  input: { email: string, name?: string, metadata?: Record<string, string> }, key: string,
): Promise<Customer> {
  return customer(await stripe.customers.create(input, { idempotencyKey: key }))
}

export interface Payment { id: string, amount: Int, status: string }

/**
 * Charges a card. Amounts are in pence. Stripe returns far more than a Payment, and the rest never leaves Bun.
 * @timeout 10s
 */
export async function charge(amount: Int, paymentMethod: string, key: string): Promise<Payment> {
  return stripe.paymentIntents.create(
    { amount, currency: 'gbp', payment_method: paymentMethod, confirm: true }, { idempotencyKey: key })
}

/** Every customer, one at a time. Stripe's package fetches the pages. */
export async function* customers(pageSize?: Int): AsyncGenerator<Customer> {
  for await (const each of stripe.customers.list({ limit: pageSize ?? 2 })) yield customer(each)
}

/** Shrinks an image and returns a PNG. */
export const thumbnail = async (image: Uint8Array, width: Int) => sharp(image).resize(width).png().toBuffer()

/** Turns Markdown into HTML. It does not remove unsafe markup. */
export function markdown(text: string): string {
  return marked.parse(text, { async: false })
}
