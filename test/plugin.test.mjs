// Checks the generator: what it writes, and what it says when TypeScript cannot cross into Blood.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll as after, test } from 'bun:test'
import { generate } from '../js/generate.mjs'

// Inside the project, so `import 'stripe'` resolves.
const root = mkdtempSync(join('test', 'plugin-'))
after(() => rmSync(root, { recursive: true }))
let count = 0
const from = (code) => {
  const folder = join(root, `p${++count}`, 'npm')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'index.ts'), code)
  return generate(folder)
}
const int = `import type { Int } from '${join(process.cwd(), 'js/types.ts')}'\n`

test('names, documentation, whole numbers and timeouts carry over', () => {
  const blood = from(`${int}
    /** Adds tax.
     * @timeout 2s */
    export async function addVAT(netPence: Int, type?: string): Promise<Int> { return netPence * 2 }`)
  assert.match(blood, /\/\/\/ Adds tax\.\npub fn add_vat\(net_pence: i64, r#type: Option<str> = \.None\) -> i64 /)
  assert.match(blood, /bun\.run<i64>\("addVAT", bun\.args\(\)\.add\(net_pence\)\.maybe\(r#type\)\.keep\("\\"i\\""\), 2000\)/)
})

test('inferred results become records, nested lists and maps', () => {
  const blood = from(`export const report = (on: boolean) => ({
    'content-type': 'x', rows: [{ id: 'a', size: 1.5 }], tags: {} as Record<string, string[]>, note: on ? 'n' : null })`)
  assert.match(blood, /pub struct ReportResultRowsItem \{\n {4}pub id: str\n {4}pub size: f64\n\}/)
  assert.match(blood, /@std\.Json\(rename: "content-type"\) pub content_type: str/)
  assert.match(blood, /pub rows: Vec<ReportResultRowsItem>/)
  assert.match(blood, /pub tags: Map<str, Vec<str>>/)
  assert.match(blood, /pub note: Option<str>\n/)
})

test('a stream, a byte stream and a function with no result each get their own form', () => {
  const blood = from(`export async function* words() { yield 'a' }
    export const file = async (): Promise<ReadableStream<Uint8Array>> => new Response('x').body!
    export function forget(id: string) {}`)
  assert.match(blood, /pub fn words\(each: str -> bool\)/)
  assert.match(blood, /pub fn file\(each: bun\.Bytes -> bool\)/)
  assert.match(blood, /pub fn forget\(id: str\) needs/)
})

test('a pair of values becomes a Blood tuple', () => {
  const blood = from(`export interface Stop { name: string, at: [number, number] }
    export const route = (from: [number, number]): Stop[] => [{ name: 'a', at: from }]
    export const split = (s: string): [string, { id: string }] => [s, { id: s }]`)
  assert.match(blood, /pub at: \(f64, f64\)/)
  assert.match(blood, /pub fn route\(from: \(f64, f64\)\) -> Vec<Stop>/)
  assert.match(blood, /pub fn split\(s: str\) -> \(str, SplitResult2\)/)
  assert.ok(blood.includes('.keep("{\\"()\\":[0,{\\"id\\":0}]}")'), blood)
})

test('names that would clash in Blood get another one', () => {
  const blood = from(`export interface Option { id: string }
    export async function* f(each: string, bun: string, userId: string, user_id: string): AsyncGenerator<Option> { yield { id: each } }`)
  assert.match(blood, /pub struct FItem \{/)
  assert.match(blood, /pub fn f\(each_2: str, bun_2: str, user_id: str, user_id_2: str, each: FItem -> bool\)/)
})

test('a required argument that may be undefined reaches JavaScript as undefined', () => {
  const blood = from('export const f = (a: string | undefined, b: string | null) => 1')
  assert.match(blood, /\.maybe\(a\)\.add\(b\)/)
})

test('whole numbers are checked, and a function without a result sends none', () => {
  const blood = from(`${int} export const ids = (): { all: Int[], size: number } => ({ all: [], size: 1 })\nexport const quiet: () => void = () => {}`)
  assert.ok(blood.includes('.keep("{\\"all\\":[\\"i\\"],\\"size\\":0}")'), blood)
  assert.ok(blood.includes('"quiet", bun.args().keep("null")'), blood)
})

test('a function that takes free-form JSON says where its files are', () => {
  const blood = from(`export const save = (data: unknown, doc: { name: string, files: Uint8Array[] }) => 1
    export const plain = (doc: { file: Uint8Array, tags: Record<string, string> }) => 1`)
  assert.ok(blood.includes('.files("[0,{\\"files\\":[\\"b\\"]}]")'), blood)
  assert.equal(blood.match(/\.files\(/g).length, 1)
})

const refused = {
  'a date': ['export const f = () => new Date()', /index\.ts:1:\d+ Date has no JSON form\. Use value\.toISOString/],
  'a whole library object': [`import Stripe from 'stripe'\nexport const f = async (s: string) => new Stripe(s).customers.create({})`,
    /index\.ts:2:\d+ .*comes from a package\. Name the fields you need/],
  'a class': ['class A { x = 1 }\nexport const f = () => new A()', /is code, not data/],
  'a callback': ['export const f = (done: () => void) => 1', /is code, not data/],
  'a mixture': ['export const f = (a: string | number) => 1', /can be several shapes/],
  'a long pair': ["export const f = (): [1, 2, 3, 4, 5] => [1, 2, 3, 4, 5]", /two to four/],
  'an open list': ["export const f = (): [string, ...number[]] => ['a', 1]", /two to four/],
  'a value': ['export const f = 1', /f is not a function/],
  'a type parameter': ['export const f = <T,>(a: T) => a', /type parameters/],
  'a default export': ['export default () => 1', /instead of a default export/],
  'a name clash': ['export const getX = () => 1\nexport const get_x = () => 1', /would both be get_x/],
  'a type error': ["export const f = (): string => 1", /TS2322/],
  'a bad timeout': ['/** @timeout soon */\nexport const f = () => 1', /@timeout 500ms, 5s or 2m/],
  'a tree': ['interface T { kids: T[] }\nexport const f = (): T => ({ kids: [] })', /contains itself/],
}
for (const [name, [code, message]] of Object.entries(refused)) {
  test(`${name} is refused with the line and the fix`, () => assert.throws(() => from(code), { message }))
}
