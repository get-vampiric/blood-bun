// Eight popular npm packages, used as their own documentation shows. Blood calls each function below.
import ExcelJS from 'exceljs'
import { marked } from 'marked'
import nodemailer from 'nodemailer'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import QRCode from 'qrcode'
import sanitize from 'sanitize-html'
import sharp from 'sharp'
import Stripe from 'stripe'
import { z } from 'zod'
import type { Int } from './types.ts'

const api = new URL(process.env.STRIPE_API ?? 'https://api.stripe.com')
const stripe = new Stripe(process.env.STRIPE_KEY ?? 'sk_test_bridge', {
  host: api.hostname, port: api.port || undefined, protocol: api.protocol === 'http:' ? 'http' : 'https',
  maxNetworkRetries: 0, telemetry: false,
})

export interface Payment { id: string, amount: Int, status: string }

/** Charges a card in pence. Reuse `key` to retry without charging twice.
 * @timeout 10s */
export async function charge(amount: Int, card: string, key: string): Promise<Payment> {
  return stripe.paymentIntents.create(
    { amount, currency: 'gbp', payment_method: card, confirm: true }, { idempotencyKey: key })
}

/** Shrinks a picture and returns it as WebP. Bun runs on the same computer, so a path is enough. */
export async function thumbnail(path: string, width: Int): Promise<Uint8Array> {
  return sharp(path).resize(width).webp({ quality: 80 }).toBuffer()
}

/** Draws a QR code as SVG. */
export async function ticketCode(text: string): Promise<string> {
  return QRCode.toString(text, { type: 'svg', margin: 1 })
}

/** Writes a one-page PDF. */
export async function receipt(event: string, payment: Payment): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.setTitle(`Receipt ${payment.id}`)
  const page = doc.addPage([320, 200])
  const [bold, plain] = [await doc.embedFont(StandardFonts.HelveticaBold), await doc.embedFont(StandardFonts.Helvetica)]
  page.drawText(event, { x: 24, y: 150, size: 20, font: bold })
  page.drawText(`Paid £${(payment.amount / 100).toFixed(2)}`, { x: 24, y: 118, size: 14, font: plain })
  page.drawText(payment.id, { x: 24, y: 96, size: 10, font: plain, color: rgb(0.4, 0.4, 0.4) })
  return doc.save()
}

/** Writes a spreadsheet with a total that Excel calculates. */
export async function salesSheet(payments: Payment[]): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('Sales')
  sheet.columns = [{ header: 'Payment', key: 'id', width: 18 }, { header: 'Pounds', key: 'pounds', width: 12 }]
  for (const { id, amount } of payments) sheet.addRow({ id, pounds: amount / 100 })
  sheet.addRow({ id: 'Total', pounds: { formula: `SUM(B2:B${payments.length + 1})` } })
  return new Uint8Array(await book.xlsx.writeBuffer())
}

/** Turns Markdown into HTML that is safe to show. */
export function description(markdown: string): string {
  return sanitize(marked.parse(markdown, { async: false }))
}

const Buyer = z.object({ email: z.email(), seats: z.int().min(1).max(8) })

/** Returns one message for each problem, or an empty list. */
export function checkBuyer(buyer: { email: string, seats: Int }): string[] {
  return Buyer.safeParse(buyer).error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) ?? []
}

const mail = nodemailer.createTransport({ streamTransport: true, buffer: true })

/** Builds the email that a mail server would send, ticket attached. */
export async function ticketEmail(to: string, event: string, code: string): Promise<string> {
  const sent = await mail.sendMail({
    from: 'tickets@example.com', to, subject: `Your ticket for ${event}`, text: 'Show the attached code at the door.',
    attachments: [{ filename: 'ticket.svg', content: code, contentType: 'image/svg+xml' }],
  })
  return String(sent.message)
}
