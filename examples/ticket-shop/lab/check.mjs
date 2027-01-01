// Proves in the terminal what the page shows. Exits with an error if anything is wrong.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { compare, libraries, median, open, timed, watch } from './shop.mjs'

const from = createRequire(new URL('../npm/index.ts', import.meta.url))
const sharp = from('sharp')
const ExcelJS = from('exceljs')
const { PDFDocument } = from('pdf-lib')
const bytes = ({ base64 }) => Buffer.from(base64, 'base64')

// Each result is opened again by a reader of its format.
const proof = {
  pay: ({ payment }) => { assert.equal(payment.status, 'succeeded'); return `${payment.id} ${payment.status}` },
  poster: async (file) => { const { format, width, height } = await sharp(bytes(file)).metadata(); assert.deepEqual([format, width], ['webp', 480]); return `${format} ${width} x ${height}` },
  ticket: async ({ text }) => { const { width } = await sharp(Buffer.from(text)).metadata(); assert.ok(width > 20); return 'an SVG that renders' },
  receipt: async (file) => { const doc = await PDFDocument.load(bytes(file)); assert.match(doc.getTitle(), /^Receipt pi_/); return `PDF "${doc.getTitle()}"` },
  sheet: async (file) => { const book = new ExcelJS.Workbook(); await book.xlsx.load(bytes(file)); const sheet = book.getWorksheet('Sales'); assert.match(sheet.lastRow.getCell(2).formula, /^SUM/); return `${sheet.rowCount} rows, total ${sheet.lastRow.getCell(2).formula}` },
  describe: ({ text }) => { assert.match(text, /<strong>nine<\/strong>/); assert.doesNotMatch(text, /script/); return 'HTML without the script' },
  check: ({ problems }) => { assert.equal(problems.length, 2); return problems.join('; ') },
  email: ({ text }) => { assert.match(text, /^Subject: Your ticket for Opening Night/m); assert.match(text, /ticket\.svg/); return 'message with ticket.svg attached' },
}

const good = await open([], 4317)
const wrong = await open(['wrong'], 4318)
try {
  assert.equal(good.bun(), undefined)
  const plain = []
  for (let i = 0; i < 300; i++) plain.push((await timed(() => good.call('bo', 'sales'))).ms)
  console.log(`Before any npm call: no Bun process, the server uses ${good.megabytes()} MB, a read takes ${median(plain).toFixed(2)} ms\n`)

  console.log('package       Bun alone   whole request   result')
  for (const library of libraries) {
    const { result, alone, through } = await compare(good, library, 31)
    console.log(`${library.name.padEnd(13)}${alone.toFixed(1).padStart(6)} ms${through.toFixed(1).padStart(13)} ms   ${await proof[library.op](result)}`)
  }
  const after = []
  for (let i = 0; i < 300; i++) after.push((await timed(() => good.call('bo', 'sales'))).ms)
  console.log(`\nAfterwards: Bun uses ${good.bun().megabytes} MB, the server ${good.megabytes()} MB, a read still takes ${median(after).toFixed(2)} ms`)

  console.log('\nOne person makes a 3 second payment while another reads every 20 ms')
  for (const [name, shop] of [['blood-bun with vampiric', good], ['the wrong way, for comparison', wrong]]) {
    await shop.call('ada', 'check', { email: 'a@example.com', seats: 1 })
    const reads = []
    const stop = watch(shop, 20, ({ ms }) => reads.push(ms))
    const slow = await timed(() => shop.call('ada', 'pay', { amount: 900, card: 'pm_card_slow', request_id: crypto.randomUUID() }))
    stop()
    await new Promise((done) => setTimeout(done, 200))
    console.log(`  ${name.padEnd(31)} ${String(reads.length).padStart(3)} reads, median ${median(reads).toFixed(1)} ms, slowest ${Math.max(...reads).toFixed(1)} ms`)
    assert.ok(slow.ms > 3000)
    if (shop === good) assert.ok(Math.max(...reads) < 250, 'a read waited for the payment')
    else assert.ok(Math.max(...reads) > 2000, 'the comparison should block')
  }

  // Sixteen people read as fast as they can, with and without others using packages. Rounds alternate.
  let called
  const load = async (ms, packages) => {
    const until = performance.now() + ms
    let count = 0, calls = 0
    const read = async () => { while (performance.now() < until) { await good.call('bo', 'sales'); count++ } }
    const use = async () => { while (performance.now() < until) { await good.call('ada', 'check', { email: 'a@example.com', seats: 1 }); calls++; await new Promise((done) => setTimeout(done, 10)) } }
    await Promise.all([...Array.from({ length: 16 }, read), ...Array.from({ length: packages }, use)])
    called = calls / (ms / 1000)
    return count / (ms / 1000)
  }
  const busy = { 0: [], 2: [] }
  for (let i = 0; i < 5; i++) for (const packages of [0, 2]) busy[packages].push(await load(1500, packages))
  const rate = (packages) => Math.round(median(busy[packages])).toLocaleString('en')
  console.log(`\nReads a second from 16 people: ${rate(0)} with no npm calls, ${rate(2)} while ${Math.round(called)} npm calls a second run too`)

  const { pid, next, ms } = await good.kill()
  assert.notEqual(next, pid)
  console.log(`\nBun ${pid} was killed. The next call started Bun ${next} and answered in ${ms.toFixed(0)} ms`)
  console.log('\nEverything passed.')
  process.exitCode = 0
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  good.close()
  wrong.close()
}
process.exit()
