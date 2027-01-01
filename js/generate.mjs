// Reads the functions that npm/index.ts exports and writes matching typed Blood functions.
import { createRequire } from 'node:module'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'

const OWN_TYPES = join(createRequire(import.meta.url).resolve('@types/node/package.json'), '../..')

const DEFAULT_TIMEOUT_MS = 30_000
const UNITS = { ms: 1, s: 1000, m: 60_000 }
// Words that Blood reserves. A raw identifier keeps the JavaScript name usable.
const RESERVED = new Set(`as break catch const continue defer derive else ensures enum fails false fn for fork fuzz global if impl in
  is layer let linear loop match move mut namespace needs priv provide pub recur region requires return scope self service shareable struct test
  trait true try type unsafe use view where while`.split(/\s+/))

// Names that the generated code itself uses. Taking one over would stop it from compiling.
const USED_VALUES = ['bun', 'std', 'live', 'npm']
const USED_TYPES = ['Vec', 'Option', 'Result', 'Map', 'Set', 'Box', 'String', 'Self', 'Vampiric']

const words = (name) => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .split(/[^A-Za-z0-9]+/).filter(Boolean)
const snake = (name) => {
  const text = words(name).join('_').toLowerCase()
  return /^[a-z]/.test(text) ? text : `_${text}`
}
const pascal = (name) => words(name).map((w) => w[0].toUpperCase() + w.slice(1)).join('')
const ident = (name) => (RESERVED.has(name) ? `r#${name}` : name)
// Blood reads `$` inside a string as interpolation.
const quote = (text) => JSON.stringify(text).replaceAll('$', '$$$$')

export class Problem extends Error {}

// vampiric runs an operation on a worker thread when it has to wait, and may run it again. This layer
// makes npm calls wait there and keeps their answers.
const VAMPIRIC = `/// Runs npm calls off the server loop and keeps each answer for the rest of the request.
pub layer Vampiric: bun.Journal needs { live.Outside } {
    fn ask(key: str, call: () -> str) -> str fails { bun.NotNow } { live.ask(key, call) ?? fail bun.NotNow {} }
    fn differ() { live.Outside.differ() }
}`

/** Returns the Blood source. `vampiric` adds the layer that a vampiric app provides in `main`. */
export function generate(folder, { vampiric = false } = {}) {
  const entry = resolve(folder, 'index.ts')
  const program = ts.createProgram([entry], {
    strict: true, noEmit: true, skipLibCheck: true, allowImportingTsExtensions: true, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.Preserve, moduleResolution: ts.ModuleResolutionKind.Bundler,
    // The app's own Node types come first. The copy installed with this file serves an app that installs none.
    types: ['node'], typeRoots: [join(resolve(folder), 'node_modules/@types'), OWN_TYPES],
  })
  const checker = program.getTypeChecker()
  const at = (node) => {
    const file = node.getSourceFile()
    const { line, character } = file.getLineAndCharacterOfPosition(node.getStart())
    return `${relative(process.cwd(), file.fileName).replaceAll('\\', '/')}:${line + 1}:${character + 1}`
  }
  const errors = ts.getPreEmitDiagnostics(program)
  if (errors.length) {
    throw new Problem(ts.formatDiagnostics(errors, {
      getCurrentDirectory: () => process.cwd(), getCanonicalFileName: (name) => name, getNewLine: () => '\n',
    }).trim())
  }

  const structs = new Map()
  const taken = new Map(USED_TYPES.map((name) => [name, undefined]))
  const open = new Set()
  const flag = (type, flags) => (type.flags & flags) !== 0
  const external = (node) => program.isSourceFileFromExternalLibrary(node.getSourceFile())
  const standard = (node) => program.isSourceFileDefaultLibrary(node.getSourceFile()) || /[\\/]@types[\\/]node[\\/]/.test(node.getSourceFile().fileName)
  const declared = (type) => type.symbol?.declarations?.[0]

  // `where` names the spot for messages. `hint` names an anonymous object after its place in the API.
  function blood(type, hint, where) {
    const refuse = (why) => { throw new Problem(`${at(where)} ${checker.typeToString(type)} ${why}`) }
    if (flag(type, ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return 'std.json.Value'
    if (flag(type, ts.TypeFlags.StringLike)) return 'str'
    if (flag(type, ts.TypeFlags.BooleanLike)) return 'bool'
    if (flag(type, ts.TypeFlags.NumberLike)) return 'f64'
    if (flag(type, ts.TypeFlags.BigIntLike)) refuse('has no JSON form. Return String(value).')
    if (type.isUnion()) {
      const present = type.types.filter((t) => !flag(t, ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void))
      if (!present.length) refuse('is always empty. Leave it out.')
      const kinds = [...new Set(present.map((t) => blood(t, hint, where)))]
      if (kinds.length > 1) refuse('can be several shapes. Use one object with optional fields, or unknown to read raw JSON.')
      return present.length < type.types.length ? `Option<${kinds[0]}>` : kinds[0]
    }
    // Int from types.ts is a number with a marker that only exists in TypeScript.
    if (type.isIntersection() && type.types.some((t) => flag(t, ts.TypeFlags.Number))) {
      return type.getProperty('__int') ? 'i64' : 'f64'
    }
    if (!flag(type, ts.TypeFlags.Object | ts.TypeFlags.Intersection)) refuse('has no Blood form.')
    if (checker.isTupleType(type)) {
      const parts = checker.getTypeArguments(type)
      if (type.target.hasRestElement || type.target.minLength !== parts.length || parts.length < 2 || parts.length > 4) {
        refuse('is not a plain list of two to four values. Use an object with named fields.')
      }
      return `(${parts.map((part, i) => blood(part, `${hint}${i + 1}`, where)).join(', ')})`
    }
    if (checker.isArrayType(type)) return `Vec<${blood(checker.getTypeArguments(type)[0], `${hint}Item`, where)}>`
    const name = type.symbol?.name
    const home = declared(type)
    if (home && standard(home) && !(type.objectFlags & ts.ObjectFlags.Mapped)) {
      if (name === 'Uint8Array' || name === 'Buffer') return 'bun.Bytes'
      if (name === 'Date') refuse('has no JSON form. Use value.toISOString().')
      refuse('does not survive JSON. Return plain objects, lists, strings, numbers or a Uint8Array.')
    }
    if (type.getCallSignatures().length || type.getConstructSignatures().length || home && ts.isClassLike(home)) {
      refuse('is code, not data. Return the fields you need.')
    }
    const map = checker.getIndexTypeOfType(type, ts.IndexKind.String)
    if (map && !type.getProperties().length) return `Map<str, ${blood(map, `${hint}Value`, where)}>`
    if (home && external(home) && !(type.objectFlags & ts.ObjectFlags.Mapped)) {
      refuse(`comes from a package. Name the fields you need, such as { id: value.id } or Pick<${checker.typeToString(type)}, 'id'>.`)
    }
    return struct(type, hint, where, refuse)
  }

  function struct(type, hint, where, refuse) {
    if (structs.has(type)) return structs.get(type).name
    if (open.has(type)) refuse('contains itself. Use unknown for the nested part.')
    open.add(type)
    const symbol = type.aliasSymbol ?? type.symbol
    const named = symbol && !type.aliasTypeArguments && symbol.name !== '__type' && symbol.name !== '__object'
      && symbol.declarations?.every((node) => !standard(node) && !external(node))
    let name = named ? pascal(symbol.name) : hint
    if (taken.has(name)) name = hint
    while (taken.has(name)) name += 'Data'
    taken.set(name, type)
    const fields = new Map()
    for (const property of checker.getPropertiesOfType(type)) {
      const key = property.name
      const field = snake(key)
      if (fields.has(field)) refuse(`has two fields that Blood would both call ${field}.`)
      const kind = checker.getTypeOfSymbolAtLocation(property, where)
      const maybe = (property.flags & ts.SymbolFlags.Optional) !== 0
        || kind.isUnion() && kind.types.some((t) => flag(t, ts.TypeFlags.Undefined))
      const text = blood(kind, name + pascal(key), where)
      const attrs = [field === key ? '' : `rename: ${quote(key)}`, maybe ? 'omit_empty' : ''].filter(Boolean)
      fields.set(field, `${doc(property, '    ')}    ${attrs.length ? `@std.Json(${attrs.join(', ')}) ` : ''}pub ${ident(field)}: ${text}${maybe ? ' = .None' : ''}`)
    }
    if (!fields.size) refuse('has no fields.')
    open.delete(type)
    structs.set(type, { name, text: `@derive(std.Json, std.JsonSchema)\n@std.Json(deny_unknown_fields)\npub struct ${name} {\n${[...fields.values()].join('\n')}\n}` })
    return name
  }

  // Lists the declared fields, so the worker can drop everything else. A library object often carries more than
  // its TypeScript type admits, including secrets. `leaf` marks the scalars that need care. Others become 0.
  function shape(type, where, leaf) {
    const mark = leaf(type)
    if (mark) return mark
    if (type.isUnion()) return type.types.map((t) => shape(t, where, leaf)).find(Boolean) ?? 0
    if (checker.isTupleType(type)) {
      const parts = checker.getTypeArguments(type).map((part) => shape(part, where, leaf))
      return parts.some(Boolean) ? { '()': parts } : 0
    }
    if (checker.isArrayType(type)) {
      const item = shape(checker.getTypeArguments(type)[0], where, leaf)
      return item ? [item] : 0
    }
    const struct = structs.has(type)
    const map = struct ? undefined : !flag(type, ts.TypeFlags.Object) ? undefined : checker.getIndexTypeOfType(type, ts.IndexKind.String)
    if (map) {
      const value = shape(map, where, leaf)
      return value ? { '*': value } : 0
    }
    if (!struct) return 0
    return Object.fromEntries(checker.getPropertiesOfType(type)
      .map((p) => [p.name, shape(checker.getTypeOfSymbolAtLocation(p, where), where, leaf)]))
  }
  const whole = (type) => type.isIntersection() && type.types.some((t) => flag(t, ts.TypeFlags.Number)) && type.getProperty('__int') ? 'i' : 0
  const file = (type) => ['Uint8Array', 'Buffer'].includes(type.symbol?.name) && standard(declared(type)) ? 'b' : 0
  // Drops the branches of a shape that mark nothing.
  function prune(shape) {
    if (!shape || typeof shape === 'string') return shape
    if (Array.isArray(shape)) return prune(shape[0]) ? [prune(shape[0])] : 0
    if (shape['()']) return shape['()'].some(prune) ? { '()': shape['()'].map(prune) } : 0
    const kept = Object.entries(shape).map(([name, part]) => [name, prune(part)]).filter(([, part]) => part)
    return kept.length ? Object.fromEntries(kept) : 0
  }

  // Whether a caller can choose the keys, which may then look like one of the bridge's own markers.
  function loose(type, where) {
    if (flag(type, ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return true
    if (type.isUnion()) return type.types.some((t) => loose(t, where))
    if (checker.isTupleType(type) || checker.isArrayType(type)) return checker.getTypeArguments(type).some((t) => loose(t, where))
    if (structs.has(type)) return checker.getPropertiesOfType(type).some((p) => loose(checker.getTypeOfSymbolAtLocation(p, where), where))
    const map = flag(type, ts.TypeFlags.Object) && checker.getIndexTypeOfType(type, ts.IndexKind.String)
    return Boolean(map && !flag(map, ts.TypeFlags.StringLike) && !file(type))
  }

  function doc(symbol, indent) {
    const text = ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim()
    return text ? text.split('\n').map((line) => `${indent}/// ${line.trim()}`.trimEnd() + '\n').join('') : ''
  }

  function timeout(symbol, where) {
    const tag = symbol.getJsDocTags(checker).find((t) => t.name === 'timeout')
    if (!tag) return DEFAULT_TIMEOUT_MS
    const match = /^(\d+)\s*(ms|s|m)$/.exec(ts.displayPartsToString(tag.text).trim())
    if (!match || match[1] === '0') throw new Problem(`${at(where)} Write the timeout as @timeout 500ms, 5s or 2m.`)
    return match[1] * UNITS[match[2]]
  }

  function call(symbol, type, where) {
    const signatures = type.getCallSignatures()
    if (!signatures.length) throw new Problem(`${at(where)} ${symbol.name} is not a function. Remove \`export\`, or export a function that returns it.`)
    const [signature] = signatures
    if (signatures.length > 1 || signature.typeParameters?.length) {
      throw new Problem(`${at(where)} ${symbol.name} has overloads or type parameters. Export one plain signature.`)
    }
    const title = pascal(symbol.name)
    const params = []
    let args = 'bun.args()'
    const result = checker.getAwaitedType(signature.getReturnType()) ?? signature.getReturnType()
    const stream = iterator(result)
    const names = new Set(stream ? [...USED_VALUES, 'each'] : USED_VALUES)
    const files = []
    let free = false
    signature.parameters.forEach((parameter, i) => {
      const node = parameter.valueDeclaration
      if (node.dotDotDotToken) throw new Problem(`${at(node)} ${symbol.name} takes any number of arguments. Use a list.`)
      const plain = ts.isIdentifier(node.name)
      const base = plain ? snake(parameter.name) : i ? `input${i + 1}` : 'input'
      let name = base
      for (let n = 2; names.has(name); n++) name = `${base}_${n}`
      names.add(name)
      const type = checker.getTypeOfSymbolAtLocation(parameter, node)
      const optional = checker.isOptionalParameter(node)
      // `undefined` picks a JavaScript default, and null does not.
      const missing = optional || type.isUnion() && type.types.some((t) => flag(t, ts.TypeFlags.Undefined))
      const text = blood(type, title + (plain ? pascal(base) : 'Input'), node)
      params.push(`${ident(name)}: ${optional && !text.startsWith('Option<') ? `Option<${text}>` : text}${optional ? ' = .None' : ''}`)
      args += missing ? `.maybe(${ident(name)})` : `.add(${ident(name)})`
      files.push(prune(shape(type, node, file)))
      free ||= loose(type, node)
    })
    if (free) args += `.files(${quote(JSON.stringify(files))})`
    const head = `${doc(symbol, '')}pub fn ${ident(snake(symbol.name))}(`
    const tail = ' needs { bun.Packages } fails { bun.Error } {\n    '
    const run = (type) => {
      const fields = type ? shape(type, where, whole) : 'null'
      return `(${quote(symbol.name)}, ${args}${fields ? `.keep(${quote(type ? JSON.stringify(fields) : fields)})` : ''}, ${timeout(symbol, where)}`
    }
    if (stream) {
      const type = streamed(stream, where)
      const item = blood(type, `${title}Item`, where)
      return `${head}${[...params, `each: ${item} -> bool`].join(', ')})${tail}bun.run_stream<${item}>${run(type)}, each)?\n}`
    }
    if (flag(result, ts.TypeFlags.Void | ts.TypeFlags.Undefined)) return `${head}${params.join(', ')})${tail}let _ = bun.run<std.json.Value>${run()})?\n}`
    const text = blood(result, `${title}Result`, where)
    return `${head}${params.join(', ')}) -> ${text}${tail}bun.run<${text}>${run(result)})?\n}`
  }

  const iterator = (type) => checker.getPropertiesOfType(type).find((p) => p.name.startsWith('__@asyncIterator'))

  // The type that `for await` yields from a stream.
  function streamed(member, where) {
    const iterator = checker.getTypeOfSymbolAtLocation(member, where).getCallSignatures()[0].getReturnType()
    const next = checker.getTypeOfSymbolAtLocation(iterator.getProperty('next'), where).getCallSignatures()[0].getReturnType()
    const step = checker.getAwaitedType(next)
    const yields = (step.isUnion() ? step.types : [step]).filter((t) => {
      const done = t.getProperty('done')
      return !done || checker.typeToString(checker.getTypeOfSymbolAtLocation(done, where)) !== 'true'
    })
    if (yields.length !== 1) throw new Problem(`${at(where)} Could not tell what this stream yields. Declare it as AsyncGenerator<T>.`)
    return checker.getTypeOfSymbolAtLocation(yields[0].getProperty('value'), where)
  }

  const source = program.getSourceFile(entry)
  const module = source && checker.getSymbolAtLocation(source)
  if (!module) throw new Problem(`${relative(process.cwd(), entry)} exports nothing.`)
  const calls = []
  const seen = new Map()
  for (const exported of checker.getExportsOfModule(module)) {
    const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported
    if (!(symbol.flags & ts.SymbolFlags.Value)) continue
    const where = symbol.declarations[0]
    if (exported.name === 'default') throw new Problem(`${at(where)} Export functions by name instead of a default export.`)
    const name = snake(exported.name)
    if (seen.has(name)) throw new Problem(`${at(where)} ${exported.name} and ${seen.get(name)} would both be ${name} in Blood.`)
    seen.set(name, exported.name)
    calls.push(call(exported, checker.getTypeOfSymbolAtLocation(symbol, where), where))
  }
  return [
    '/// Generated by blood-bun from npm/index.ts. Edit that file and run `blood-bun generate`.\nnamespace npm',
    ...[...structs.values()].map((s) => s.text), ...calls, ...vampiric ? [VAMPIRIC] : [],
  ].join('\n\n') + '\n'
}
