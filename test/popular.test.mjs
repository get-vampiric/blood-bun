// One generic Blood program calls unrelated packages. No Blood code names any of them.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { beforeAll, test } from 'bun:test'
import ExcelJS from 'exceljs'
import { PDFDocument } from 'pdf-lib'

const url = 'https://example.com/sms'
const signature = createHmac('sha1', 'token').update(`${url}Bodyhi`).digest('base64')
const calls = [
  ['marked', '# Hi **there**'],
  ['twilio.validateRequest', 'token', signature, url, { Body: 'hi' }],
  ['email', { from: 'shop@example.com', to: 'ada@example.com', subject: 'Receipt', text: 'Thanks' }],
  ['uploadLink', 'photos', 'cat.png'],
  ['thumbnail', '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="red"/></svg>', 40],
  ['sheet', [['Item', 'Price'], ['Tea', 3.5]]],
  ['pdf', 'Invoice 1'],
].map(([target, ...args]) => ({ target, args }))
const seen = {}

beforeAll(async () => {
  const child = Bun.spawn(['probe', 'calls', 'test/popular.mjs', '/tmp', JSON.stringify(calls)], { stdout: 'pipe', stderr: 'inherit' })
  const text = await new Response(child.stdout).text()
  assert.equal(await child.exited, 0)
  for (const line of text.trim().split('\n').map(JSON.parse)) seen[line.step] = line
})
const value = (target) => {
  assert.equal(seen[target]?.ok, true, `${target}: ${seen[target]?.value}`)
  return JSON.parse(seen[target].value)
}

test('marked turns Markdown into HTML', () => assert.equal(value('marked'), '<h1>Hi <strong>there</strong></h1>\n'))
test('twilio checks a signature made elsewhere', () => assert.equal(value('twilio.validateRequest'), true))
test('nodemailer writes an email', () => {
  assert.match(value('email'), /^To: ada@example\.com\r?$/m)
  assert.match(value('email'), /^Subject: Receipt\r?$/m)
})
test('the AWS SDK signs an S3 upload link', () => {
  const link = new URL(value('uploadLink'))
  assert.equal(link.hostname + link.pathname, 'photos.s3.eu-west-2.amazonaws.com/cat.png')
  assert.equal(link.searchParams.get('X-Amz-Expires'), '60')
  assert.match(link.searchParams.get('X-Amz-Signature'), /^[0-9a-f]{64}$/)
})
test('sharp, a native add-on, resizes an image', () => {
  const png = Buffer.from(value('thumbnail'), 'base64')
  assert.equal(png.toString('latin1', 1, 4), 'PNG')
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [40, 40])
})
test('exceljs writes a spreadsheet', async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(Buffer.from(value('sheet'), 'base64'))
  assert.equal(book.getWorksheet('Sales').getCell('B2').value, 3.5)
})
test('pdf-lib writes a PDF', async () => {
  assert.equal((await PDFDocument.load(value('pdf'))).getPageCount(), 1)
})
