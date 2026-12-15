// A small Java interpreter for the Java Lab: the part of Java that interview problems use. One class body (methods,
// nested classes and records), primitives with Java's int, long, double and char arithmetic, arrays, strings, the
// common collections, lambdas. No threads, streams, interfaces or inheritance of your own.
// runJava(source) -> { ok, output, error }

// ---------- reading the source ----------

const PUNCT = ['>>>=', '<<=', '>>=', '>>>', '...', '->', '::', '++', '--', '&&', '||', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '(', ')', '{', '}', '[', ']', ';', ',', '.', '=', '>', '<', '!', '~', '?', ':', '+', '-', '*', '/', '&', '|', '^', '%', '@']
const PRIMITIVES = ['int', 'long', 'double', 'float', 'boolean', 'char', 'byte', 'short', 'void']
const MODIFIERS = ['public', 'private', 'protected', 'static', 'final', 'abstract', 'synchronized', 'volatile', 'transient']
const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', 0: '\0', "'": "'", '"': '"', '\\': '\\' }

class JavaError extends Error {
  constructor(message, line, thrown) {
    super(message)
    this.line = line
    this.thrown = thrown
  }
}

function lex(src) {
  const out = []
  let i = 0
  let line = 1
  const push = (t, v) => out.push({ t, v, line })
  while (i < src.length) {
    const c = src[i]
    if (c === '\n') { line++; i++; continue }
    if (/\s/.test(c)) { i++; continue }
    if (src.startsWith('//', i)) { while (i < src.length && src[i] !== '\n') i++; continue }
    if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2)
      const stop = end < 0 ? src.length : end + 2
      line += src.slice(i, stop).split('\n').length - 1
      i = stop
      continue
    }
    if (c === '"' || c === "'") {
      let s = ''
      i++
      while (i < src.length && src[i] !== c) {
        if (src[i] === '\\') { s += ESCAPES[src[i + 1]] ?? src[i + 1]; i += 2 }
        else if (src[i] === '\n') break
        else s += src[i++]
      }
      if (src[i] !== c) throw new JavaError('A text is not closed', line)
      i++
      push(c === '"' ? 'str' : 'chr', s)
      continue
    }
    const num = /^(0[xX][0-9a-fA-F_]+|\d[\d_]*(\.\d[\d_]*)?([eE][+-]?\d+)?)[lLdDfF]?/.exec(src.slice(i, i + 80))
    if (num) { push('num', num[0]); i += num[0].length; continue }
    const id = /^[A-Za-z_$][\w$]*/.exec(src.slice(i, i + 200))
    if (id) { push('id', id[0]); i += id[0].length; continue }
    const p = PUNCT.find((x) => src.startsWith(x, i))
    if (!p) throw new JavaError(`Unexpected character "${c}"`, line)
    push('p', p)
    i += p.length
  }
  push('end', '')
  return out
}

// ---------- the parser ----------

const BINARY = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>=', 'instanceof'], ['<<', '>>', '>>>'], ['+', '-'], ['*', '/', '%']]
const ASSIGN = ['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=', '>>>=']

function parser(tokens) {
  let at = 0
  const peek = (n = 0) => tokens[at + n]
  const is = (v, n = 0) => peek(n).v === v && peek(n).t !== 'str' && peek(n).t !== 'chr'
  const fail = (what) => { throw new JavaError(`${what}, found "${peek().v || 'the end'}"`, peek().line) }
  const next = () => tokens[at++]
  const eat = (v) => (is(v) ? (at++, true) : false)
  const need = (v) => (eat(v) ? true : fail(`Expected "${v}"`))
  const name = () => (peek().t === 'id' ? next().v : fail('Expected a name'))

  // a ">>" that closes two generic lists is split into two ">"
  function closeAngle() {
    const t = peek()
    if (t.v === '>') { at++; return }
    if (t.v === '>>' || t.v === '>>>') { tokens[at] = { ...t, v: t.v.slice(1) }; return }
    fail('Expected ">"')
  }
  function typeArgs() {
    if (!eat('<')) return
    if (is('>') || is('>>')) return closeAngle()
    do {
      if (eat('?')) { if (eat('extends') || eat('super')) type() }
      else type()
    } while (eat(','))
    closeAngle()
  }
  // -> { name, dims }
  function type() {
    let n = name()
    typeArgs()
    while (is('.') && peek(1).t === 'id') { at++; n = name(); typeArgs() }
    let dims = 0
    while (is('[') && is(']', 1)) { at += 2; dims++ }
    return { name: n, dims }
  }
  // is a declaration starting here? Type name, followed by = ; , : or [
  function declares() {
    if (peek().t !== 'id') return false
    const save = at
    const copy = tokens.slice(save, save + 60)
    try {
      type()
      return peek().t === 'id' && ['=', ';', ',', ':', '['].includes(peek(1).v)
    } catch {
      return false
    } finally {
      tokens.splice(save, copy.length, ...copy)
      at = save
    }
  }
  const modifiers = () => {
    const found = []
    for (;;) {
      if (eat('@')) { name(); continue }
      if (MODIFIERS.includes(peek().v) && !(is('synchronized') && is('(', 1))) { found.push(next().v); continue }
      return found
    }
  }
  function params() {
    need('(')
    const out = []
    while (!is(')')) {
      modifiers()
      const t = type()
      const n = name()
      out.push({ type: t, name: n })
      if (!eat(',')) break
    }
    need(')')
    return out
  }

  function classBody(cls) {
    need('{')
    while (!eat('}')) {
      if (eat(';')) continue
      const line = peek().line
      const mods = modifiers()
      if (is('class') || is('record')) {
        const c = classDecl()
        cls.classes[c.name] = c
        continue
      }
      if (is('interface') || is('enum')) fail(`This runner does not support ${peek().v}`)
      if (is('<')) typeArgs()
      if (is(cls.name) && is('(', 1)) {
        at++
        const ps = params()
        cls.ctors.push({ params: ps, body: block() })
        continue
      }
      const t = type()
      const n = name()
      if (is('(')) {
        const ps = params()
        if (eat('throws')) do type(); while (eat(','))
        cls.methods.push({ name: n, params: ps, type: t, static: mods.includes('static'), body: block(), line })
        continue
      }
      let fieldName = n
      for (;;) {
        let dims = 0
        while (eat('[')) { need(']'); dims++ }
        const init = eat('=') ? (is('{') ? arrayLiteral({ name: t.name, dims: t.dims + dims }) : expr()) : null
        cls.fields.push({ name: fieldName, type: { name: t.name, dims: t.dims + dims }, init, static: mods.includes('static') })
        if (!eat(',')) break
        fieldName = name()
      }
      need(';')
    }
    return cls
  }
  function classDecl() {
    const kind = next().v
    const cls = { kind, name: name(), fields: [], methods: [], ctors: [], classes: {}, components: null }
    typeArgs()
    if (kind === 'record') cls.components = params()
    if (is('extends') || is('implements')) fail('This runner does not support extends or implements')
    return classBody(cls)
  }

  function arrayLiteral(t) {
    need('{')
    const items = []
    const inner = { name: t.name, dims: t.dims - 1 }
    while (!is('}')) {
      items.push(is('{') ? arrayLiteral(inner) : expr())
      if (!eat(',')) break
    }
    need('}')
    return { k: 'array', type: inner, items }
  }

  function block() {
    need('{')
    const body = []
    while (!eat('}')) body.push(statement())
    return { k: 'block', body }
  }
  function declaration() {
    modifiers()
    const t = type()
    const vars = []
    do {
      const n = name()
      let dims = 0
      while (eat('[')) { need(']'); dims++ }
      const full = { name: t.name, dims: t.dims + dims }
      const init = eat('=') ? (is('{') ? arrayLiteral(full) : expr()) : null
      vars.push({ name: n, type: full, init })
    } while (eat(','))
    return { k: 'var', vars }
  }
  function statement() {
    const line = peek().line
    const s = statementBody()
    s.line = line
    return s
  }
  function statementBody() {
    if (is('{')) return block()
    if (eat(';')) return { k: 'block', body: [] }
    if (eat('if')) {
      need('('); const test = expr(); need(')')
      const then = statement()
      return { k: 'if', test, then, else: eat('else') ? statement() : null }
    }
    if (eat('while')) {
      need('('); const test = expr(); need(')')
      return { k: 'for', init: [], test, update: [], body: statement() }
    }
    if (eat('do')) {
      const body = statement()
      need('while'); need('('); const test = expr(); need(')'); need(';')
      return { k: 'do', test, body }
    }
    if (eat('for')) {
      need('(')
      const init = []
      if (!is(';')) {
        if (declares() || MODIFIERS.includes(peek().v)) {
          const d = declaration()
          if (eat(':')) {
            const over = expr(); need(')')
            return { k: 'each', v: d.vars[0], over, body: statement() }
          }
          init.push(d)
        } else do init.push({ k: 'expr', e: expr() }); while (eat(','))
      }
      need(';')
      const test = is(';') ? null : expr()
      need(';')
      const update = []
      if (!is(')')) do update.push(expr()); while (eat(','))
      need(')')
      return { k: 'for', init, test, update, body: statement() }
    }
    if (eat('return')) {
      const e = is(';') ? null : expr(); need(';')
      return { k: 'return', e }
    }
    if (eat('break')) { need(';'); return { k: 'break' } }
    if (eat('continue')) { need(';'); return { k: 'continue' } }
    if (eat('throw')) { const e = expr(); need(';'); return { k: 'throw', e } }
    if (is('synchronized')) { at++; need('('); expr(); need(')'); return block() }
    if (eat('try')) {
      const body = block()
      const catches = []
      while (eat('catch')) {
        need('(')
        do type(); while (eat('|'))
        const n = name(); need(')')
        catches.push({ name: n, body: block() })
      }
      return { k: 'try', body, catches, last: eat('finally') ? block() : null }
    }
    if (is('switch')) {
      const s = switchExpr()
      return { k: 'expr', e: s }
    }
    if (is('yield')) { at++; const e = expr(); need(';'); return { k: 'yield', e } }
    if (is('record') || is('class')) fail('Declare classes and records outside the method')
    if (MODIFIERS.includes(peek().v) || declares()) {
      const d = declaration(); need(';')
      return d
    }
    const e = expr(); need(';')
    return { k: 'expr', e }
  }

  function switchExpr() {
    need('switch'); need('('); const on = expr(); need(')'); need('{')
    const cases = []
    let arrow = false
    while (!eat('}')) {
      const labels = []
      if (eat('default')) labels.push(null)
      else { need('case'); do labels.push(ternary()); while (eat(',')) }
      const body = []
      if (eat('->')) {
        arrow = true
        if (is('{')) body.push(block())
        else if (is('throw')) body.push(statement())
        else { body.push({ k: 'yield', e: expr() }); need(';') }
      } else {
        need(':')
        while (!is('case') && !is('default') && !is('}')) body.push(statement())
      }
      cases.push({ labels, body })
    }
    return { k: 'switch', on, cases, arrow }
  }

  // ( a, b ) -> ... or name -> ...
  function lambdaAhead() {
    if (peek().t === 'id' && is('->', 1)) return true
    if (!is('(')) return false
    let depth = 0
    for (let i = at; i < tokens.length; i++) {
      if (tokens[i].v === '(') depth++
      else if (tokens[i].v === ')' && --depth === 0) return tokens[i + 1]?.v === '->'
    }
    return false
  }
  function lambda() {
    const names = []
    if (eat('(')) {
      while (!is(')')) {
        if (!(is(',', 1) || is(')', 1))) type()
        names.push(name())
        if (!eat(',')) break
      }
      need(')')
    } else names.push(name())
    need('->')
    return { k: 'lambda', params: names, body: is('{') ? block() : expr() }
  }

  function expr() {
    if (lambdaAhead()) return lambda()
    const left = ternary()
    if (ASSIGN.includes(peek().v) && peek().t === 'p') {
      const op = next().v
      return { k: 'assign', op, target: left, value: expr(), line: peek().line }
    }
    return left
  }
  function ternary() {
    const test = binary(0)
    if (!eat('?')) return test
    const then = lambdaAhead() ? lambda() : ternary()
    need(':')
    return { k: 'cond', test, then, else: lambdaAhead() ? lambda() : ternary() }
  }
  function binary(level) {
    if (level === BINARY.length) return unary()
    let left = binary(level + 1)
    while (BINARY[level].includes(peek().v) && peek().t !== 'str') {
      const op = next().v
      if (op === 'instanceof') { const t = type(); left = { k: 'instanceof', e: left, type: t, bind: peek().t === 'id' ? name() : null } }
      else left = { k: 'bin', op, left, right: binary(level + 1) }
    }
    return left
  }
  function unary() {
    const t = peek()
    if (t.t === 'p' && ['!', '-', '+', '~'].includes(t.v)) { at++; return { k: 'unary', op: t.v, e: unary() } }
    if (t.t === 'p' && (t.v === '++' || t.v === '--')) { at++; return { k: 'step', op: t.v, prefix: true, target: unary() } }
    // a cast: ( primitive ) or ( Type ) followed by something a value starts with
    if (is('(') && peek(1).t === 'id') {
      const primitive = PRIMITIVES.includes(peek(1).v)
      let j = 2
      while (peek(j).v === '[' && peek(j + 1).v === ']') j += 2
      const after = peek(j + 1)
      if (peek(j).v === ')' && (primitive || (/^[A-Z]/.test(peek(1).v) && (after.t !== 'p' || after.v === '(')))) {
        at++
        const to = type()
        need(')')
        return { k: 'cast', type: to, e: unary() }
      }
    }
    return postfix()
  }
  function args() {
    need('(')
    const out = []
    while (!is(')')) {
      out.push(expr())
      if (!eat(',')) break
    }
    need(')')
    return out
  }
  function primary() {
    const t = peek()
    if (t.t === 'num') {
      at++
      const raw = t.v.replace(/_/g, '')
      if (/[lL]$/.test(raw)) return { k: 'lit', v: BigInt(raw.slice(0, -1)) }
      if (!/^0[xX]/.test(raw) && /[.eEdDfF]/.test(raw)) return { k: 'lit', v: new Dbl(Number(raw.replace(/[dDfF]$/, ''))) }
      return { k: 'lit', v: Number(raw) | 0 }
    }
    if (t.t === 'str') { at++; return { k: 'lit', v: t.v } }
    if (t.t === 'chr') { at++; return { k: 'lit', v: new Chr(t.v.charCodeAt(0)) } }
    if (eat('(')) { const e = expr(); need(')'); return e }
    if (eat('true')) return { k: 'lit', v: true }
    if (eat('false')) return { k: 'lit', v: false }
    if (eat('null')) return { k: 'lit', v: null }
    if (eat('this')) return { k: 'this' }
    if (is('switch')) return switchExpr()
    if (eat('new')) {
      const n = name()
      let base = n
      while (eat('.')) base = name()
      typeArgs()
      if (is('[')) {
        const sizes = []
        let dims = 0
        while (eat('[')) {
          if (!is(']')) sizes.push(expr())
          need(']')
          dims++
        }
        if (is('{')) return arrayLiteral({ name: base, dims })
        return { k: 'newArray', name: base, sizes, dims }
      }
      const a = args()
      if (is('{')) fail('This runner does not support classes made on the spot')
      return { k: 'new', name: base, args: a, line: t.line }
    }
    if (t.t === 'id') {
      // Type::method and int[]::new
      at++
      let dims = 0
      while (is('[') && is(']', 1) && (is('::', 2) || is('[', 2))) { at += 2; dims++ }
      if (is('<') && /^[A-Z]/.test(t.v)) {
        const save = at
        const copy = tokens.slice(at, at + 30)
        try { typeArgs(); if (!is('::')) throw new Error('not a type') }
        catch { tokens.splice(save, copy.length, ...copy); at = save }
      }
      if (is('(')) return { k: 'call', on: null, name: t.v, args: args(), line: t.line }
      return { k: 'name', name: t.v, dims, line: t.line }
    }
    return fail('Expected a value')
  }
  function postfix() {
    let e = primary()
    for (;;) {
      if (eat('.')) {
        if (is('<')) typeArgs()
        const line = peek().line
        const n = name()
        e = is('(') ? { k: 'call', on: e, name: n, args: args(), line } : { k: 'field', on: e, name: n, line }
      } else if (is('[')) {
        const line = next().line
        const index = expr()
        need(']')
        e = { k: 'index', on: e, index, line }
      } else if (eat('::')) {
        e = { k: 'ref', on: e, name: is('new') ? next().v : name() }
      } else if (is('++') || is('--')) {
        e = { k: 'step', op: next().v, prefix: false, target: e }
      } else return e
    }
  }

  // the program is always: imports, then one class that holds everything
  return () => {
    while (eat('import')) while (!eat(';')) next()
    modifiers()
    if (!is('class')) fail('Expected "class"')
    const main = classDecl()
    if (peek().t !== 'end') fail('There is one "}" too many')
    return main
  }
}

// ---------- values ----------

class Dbl { constructor(v) { this.v = v } }
class Chr { constructor(v) { this.v = v & 0xffff } }
class Arr { constructor(type, items) { this.type = type; this.items = items } }
class Obj { constructor(cls) { this.cls = cls; this.fields = {} } }
class Fn { constructor(call) { this.call = call } }
class Thrown { constructor(type, message) { this.type = type; this.message = message } }
class Box { constructor(type, value) { this.type = type; this.value = value } }

const num = (v) => (v instanceof Dbl || v instanceof Chr ? v.v : typeof v === 'bigint' ? Number(v) : v)
const kindOf = (v) => (v instanceof Dbl ? 'double' : typeof v === 'bigint' ? 'long' : v instanceof Chr ? 'char' : typeof v === 'number' ? 'int' : typeof v)

function showDouble(x) {
  if (!Number.isFinite(x)) return String(x)
  return Number.isInteger(x) && Math.abs(x) < 1e7 ? `${x}.0` : String(x)
}

// a key that is equal for values Java calls equal
function keyOf(v) {
  if (v === null || v === undefined) return 'n'
  if (typeof v === 'string') return `s${v}`
  if (typeof v === 'number') return `i${v}`
  if (typeof v === 'bigint') return `l${v}`
  if (typeof v === 'boolean') return `b${v}`
  if (v instanceof Dbl) return `d${v.v}`
  if (v instanceof Chr) return `c${v.v}`
  if (v instanceof JList) return `L${v.items.map(keyOf).join(',')}`
  if (v instanceof Obj && v.cls.kind === 'record') return `r${v.cls.name}(${v.cls.components.map((c) => keyOf(v.fields[c.name])).join(',')})`
  return `o${(v.__id ??= ++ids)}`
}
let ids = 0
const equals = (a, b) => keyOf(a) === keyOf(b)

function compare(a, b) {
  if (typeof a === 'string') return a < b ? -1 : a > b ? 1 : 0
  if (a === null || b === null) throw new Thrown('NullPointerException', 'compared with null')
  if (a instanceof Obj || a instanceof JList || a instanceof Arr) throw new Thrown('ClassCastException', 'these values have no natural order: give a comparator')
  const x = num(a)
  const y = num(b)
  return x < y ? -1 : x > y ? 1 : 0
}

// ---------- the collections ----------

const empty = () => { throw new Thrown('NoSuchElementException', 'the collection is empty') }
const bounds = (i, n) => { if (i < 0 || i >= n) throw new Thrown('IndexOutOfBoundsException', `Index ${i} out of bounds for length ${n}`) }

class JList {
  constructor(items = [], frozen = false) { this.items = items; this.frozen = frozen }
  change() { if (this.frozen) throw new Thrown('UnsupportedOperationException', 'this list cannot be changed'); return this.items }
}
// ArrayDeque, LinkedList as a queue, Stack
class JDeque extends JList {
  constructor(kind) { super(); this.kind = kind }
}
class JMap {
  constructor(sorted, order) { this.map = new Map(); this.sorted = sorted; this.order = order }
  keys() {
    const list = [...this.map.values()]
    if (this.sorted) list.sort((a, b) => this.order(a[0], b[0]))
    return list
  }
}
class JSet extends JMap {}
class JHeap {
  constructor(order) { this.order = order; this.items = [] }
  add(x) {
    if (x === null) throw new Thrown('NullPointerException', 'a priority queue takes no null')
    const a = this.items
    let i = a.push(x) - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.order(a[i], a[p]) >= 0) break
      ;[a[i], a[p]] = [a[p], a[i]]
      i = p
    }
  }
  pop() {
    const a = this.items
    const top = a[0]
    const last = a.pop()
    if (a.length) {
      a[0] = last
      let i = 0
      for (;;) {
        let m = i
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && this.order(a[c], a[m]) < 0) m = c
        if (m === i) break
        ;[a[i], a[m]] = [a[m], a[i]]
        i = m
      }
    }
    return top
  }
}
class JText { constructor(s = '') { this.s = s } }
class Entry { constructor(map, pair) { this.map = map; this.pair = pair } }

const iterate = (x) => {
  if (x instanceof Arr) return x.items
  if (x instanceof JList) return x.items
  if (x instanceof JSet) return x.keys().map((p) => p[0])
  if (x instanceof JHeap) return x.items
  throw new Thrown('RuntimeException', x === null ? 'a for loop over null' : 'this cannot be used in a for loop')
}

// ---------- running ----------

const MAX_STEPS = 3_000_000
const MAX_OUTPUT = 20000
const SIGNAL = { break: Symbol('break'), continue: Symbol('continue') }
class Return { constructor(value) { this.value = value } }
class Yield { constructor(value) { this.value = value } }

class Scope {
  constructor(parent, self = parent?.self ?? null, cls = parent?.cls ?? null) { this.parent = parent; this.vars = new Map(); this.self = self; this.cls = cls }
  find(n) { for (let s = this; s; s = s.parent) { const b = s.vars.get(n); if (b) return b } return null }
  declare(n, type, value) { this.vars.set(n, new Box(type, value)) }
}

const ZERO = { int: 0, short: 0, byte: 0, boolean: false }
const zero = (t) => (t.dims ? null : t.name === 'long' ? 0n : t.name === 'double' || t.name === 'float' ? new Dbl(0) : t.name === 'char' ? new Chr(0) : (ZERO[t.name] ?? null))

// the value as a variable of this type holds it
function coerce(t, v) {
  if (!t || t.dims || v === null) return v
  switch (t.name) {
    case 'double': case 'float': case 'Double':
      return v instanceof Dbl ? v : typeof v === 'number' || typeof v === 'bigint' || v instanceof Chr ? new Dbl(num(v)) : v
    case 'long': case 'Long':
      return typeof v === 'number' || v instanceof Chr ? BigInt(num(v)) : v
    case 'int':
      return v instanceof Chr ? v.v : v
    default:
      return v
  }
}

function cast(t, v) {
  if (t.dims) return v
  const toInt = (x) => (Number.isNaN(x) ? 0 : Math.max(-2147483648, Math.min(2147483647, Math.trunc(x))))
  switch (t.name) {
    case 'int': return typeof v === 'bigint' ? Number(BigInt.asIntN(32, v)) : v instanceof Dbl ? toInt(v.v) : num(v)
    case 'long': return typeof v === 'bigint' ? v : BigInt(Math.trunc(num(v)) || 0)
    case 'double': case 'float': return new Dbl(num(v))
    case 'char': return new Chr(Math.trunc(num(v)))
    case 'short': return (Math.trunc(num(v)) << 16) >> 16
    case 'byte': return (Math.trunc(num(v)) << 24) >> 24
    default: return v
  }
}

function arithmetic(op, a, b) {
  if (op === '+' && (typeof a === 'string' || typeof b === 'string')) return text(a) + text(b)
  if (a === null || b === null) throw new Thrown('NullPointerException', 'arithmetic with null')
  if (typeof a === 'boolean') return op === '&' ? a && b : op === '|' ? a || b : a !== b
  const ka = kindOf(a)
  const kb = kindOf(b)
  if (ka === 'double' || kb === 'double') {
    const x = num(a)
    const y = num(b)
    return new Dbl(op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === '/' ? x / y : x % y)
  }
  const shift = op === '<<' || op === '>>' || op === '>>>'
  if (ka === 'long' || (kb === 'long' && !shift)) {
    const x = BigInt(num(a) === a || a instanceof Chr ? num(a) : a)
    const y = BigInt(typeof b === 'bigint' ? b : num(b))
    if ((op === '/' || op === '%') && y === 0n) throw new Thrown('ArithmeticException', '/ by zero')
    const r = op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === '/' ? x / y : op === '%' ? x % y : op === '&' ? x & y : op === '|' ? x | y : op === '^' ? x ^ y : op === '<<' ? x << (y & 63n) : op === '>>' ? x >> (y & 63n) : BigInt.asUintN(64, x) >> (y & 63n)
    return BigInt.asIntN(64, r)
  }
  const x = num(a)
  const y = num(b)
  if ((op === '/' || op === '%') && y === 0) throw new Thrown('ArithmeticException', '/ by zero')
  switch (op) {
    case '+': return (x + y) | 0
    case '-': return (x - y) | 0
    case '*': return Math.imul(x, y)
    case '/': return Math.trunc(x / y) | 0
    case '%': return x % y | 0
    case '&': return x & y
    case '|': return x | y
    case '^': return x ^ y
    case '<<': return x << y
    case '>>': return x >> y
    default: return (x >>> y) | 0
  }
}

function text(v, depth = 0) {
  if (v === null || v === undefined) return 'null'
  if (typeof v === 'string') return v
  if (v instanceof Dbl) return showDouble(v.v)
  if (v instanceof Chr) return String.fromCharCode(v.v)
  if (depth > 6) return '...'
  const all = (list) => list.map((x) => text(x, depth + 1)).join(', ')
  if (v instanceof JText) return v.s
  if (v instanceof JSet) return `[${all(iterate(v))}]`
  if (v instanceof JMap) return `{${v.keys().map(([k, x]) => `${text(k, depth + 1)}=${text(x, depth + 1)}`).join(', ')}}`
  if (v instanceof JList || v instanceof JHeap) return `[${all(v.items)}]`
  if (v instanceof Entry) return `${text(v.pair[0])}=${text(v.pair[1])}`
  if (v instanceof Arr) return `${v.type.name}[]@${(v.__id ??= ++ids).toString(16)}`
  if (v instanceof Obj) return v.cls.kind === 'record' ? `${v.cls.name}[${v.cls.components.map((c) => `${c.name}=${text(v.fields[c.name], depth + 1)}`).join(', ')}]` : `${v.cls.name}@${(v.__id ??= ++ids).toString(16)}`
  if (v instanceof Thrown) return `${v.type}: ${v.message}`
  return String(v)
}

const unsupported = (what) => { throw new Thrown('UnsupportedOperationException', `this runner does not support ${what}`) }

function interpreter(main) {
  let steps = 0
  let depth = 0
  let output = ''
  let line = 0
  const classes = {}
  const statics = new Scope(null, null, main)
  const collect = (c) => { for (const x of Object.values(c.classes)) { classes[x.name] = x; collect(x) } }
  collect(main)

  const tick = () => { if (++steps > MAX_STEPS) throw new JavaError('Stopped: the program runs too long. Look for a loop that never ends.', line) }
  const print = (s) => {
    if (output.length > MAX_OUTPUT) throw new JavaError('Stopped: the program prints too much.', line)
    output += s
  }
  const order = (cmp) => (cmp ? (a, b) => num(cmp.call(a, b)) : compare)

  function invoke(method, self, cls, values) {
    if (++depth > 1500) throw new Thrown('StackOverflowError', `${method.name} calls itself too deeply`)
    const scope = new Scope(statics, self, cls)
    method.params.forEach((p, i) => scope.declare(p.name, p.type, coerce(p.type, values[i])))
    try {
      const r = run(method.body, scope)
      return r instanceof Return ? coerce(method.type, r.value) : undefined
    } finally {
      depth--
    }
  }
  const methodsOf = (cls, name, n) => cls?.methods.find((m) => m.name === name && m.params.length === n)

  function construct(cls, values) {
    const o = new Obj(cls)
    if (cls.kind === 'record') cls.components.forEach((c, i) => (o.fields[c.name] = coerce(c.type, values[i])))
    const scope = new Scope(statics, o, cls)
    for (const f of cls.fields) if (!f.static) o.fields[f.name] = f.init ? coerce(f.type, evaluate(f.init, scope)) : zero(f.type)
    const ctor = cls.ctors.find((c) => c.params.length === values.length)
    if (ctor) invoke({ name: cls.name, params: ctor.params, body: ctor.body }, o, cls, values)
    else if (values.length && cls.kind !== 'record') throw new Thrown('RuntimeException', `${cls.name} has no constructor with ${values.length} values`)
    return o
  }

  // where an assignment or ++ writes: { get, set, type }
  function place(e, scope) {
    if (e.k === 'name') {
      const b = scope.find(e.name)
      if (b) return { get: () => b.value, set: (v) => (b.value = v), type: b.type }
      if (scope.self && e.name in scope.self.fields) return field(scope.self, e.name)
      throw new JavaError(`Cannot find "${e.name}"`, e.line)
    }
    if (e.k === 'field') {
      if (e.on.k === 'name' && !scope.find(e.on.name) && classes[e.on.name]) {
        const b = statics.find(`${e.on.name}.${e.name}`) ?? statics.find(e.name)
        return { get: () => b.value, set: (v) => (b.value = v), type: b.type }
      }
      const o = evaluate(e.on, scope)
      if (o === null) throw new Thrown('NullPointerException', `cannot reach "${e.name}" of null`)
      if (!(o instanceof Obj) || !(e.name in o.fields)) throw new JavaError(`There is no field "${e.name}"`, e.line)
      return field(o, e.name)
    }
    if (e.k === 'index') {
      const a = evaluate(e.on, scope)
      const i = num(evaluate(e.index, scope))
      if (a === null) throw new Thrown('NullPointerException', 'the array is null')
      bounds(i, a.items.length)
      return { get: () => a.items[i], set: (v) => (a.items[i] = v), type: a.type }
    }
    throw new JavaError('This cannot be assigned to', e.line)
  }
  const field = (o, n) => ({ get: () => o.fields[n], set: (v) => (o.fields[n] = v), type: o.cls.fields.find((f) => f.name === n)?.type ?? o.cls.components?.find((c) => c.name === n)?.type })

  function run(s, scope) {
    tick()
    if (s.line) line = s.line
    switch (s.k) {
      case 'expr': evaluate(s.e, scope); return
      case 'var':
        for (const v of s.vars) {
          const value = v.init ? evaluate(v.init, scope) : zero(v.type)
          scope.declare(v.name, v.type.name === 'var' ? null : v.type, coerce(v.type, value))
        }
        return
      case 'block': {
        const inner = new Scope(scope)
        for (const x of s.body) {
          const r = run(x, inner)
          if (r !== undefined) return r
        }
        return
      }
      case 'if': return evaluate(s.test, scope) ? run(s.then, new Scope(scope)) : s.else ? run(s.else, new Scope(scope)) : undefined
      case 'for': {
        const outer = new Scope(scope)
        for (const x of s.init) run(x, outer)
        while (s.test === null || evaluate(s.test, outer)) {
          tick()
          const r = run(s.body, new Scope(outer))
          if (r === SIGNAL.break) break
          if (r !== undefined && r !== SIGNAL.continue) return r
          for (const u of s.update) evaluate(u, outer)
        }
        return
      }
      case 'do': {
        do {
          tick()
          const r = run(s.body, new Scope(scope))
          if (r === SIGNAL.break) break
          if (r !== undefined && r !== SIGNAL.continue) return r
        } while (evaluate(s.test, scope))
        return
      }
      case 'each': {
        for (const item of [...iterate(evaluate(s.over, scope))]) {
          tick()
          const inner = new Scope(scope)
          inner.declare(s.v.name, s.v.type.name === 'var' ? null : s.v.type, coerce(s.v.type, item))
          const r = run(s.body, inner)
          if (r === SIGNAL.break) break
          if (r !== undefined && r !== SIGNAL.continue) return r
        }
        return
      }
      case 'return': return new Return(s.e ? evaluate(s.e, scope) : undefined)
      case 'yield': return new Yield(evaluate(s.e, scope))
      case 'break': return SIGNAL.break
      case 'continue': return SIGNAL.continue
      case 'throw': {
        const t = evaluate(s.e, scope)
        throw t instanceof Thrown ? t : new Thrown('RuntimeException', text(t))
      }
      case 'try':
        try {
          return run(s.body, scope)
        } catch (e) {
          if (!(e instanceof Thrown) || !s.catches.length) throw e
          const inner = new Scope(scope)
          inner.declare(s.catches[0].name, null, e)
          return run(s.catches[0].body, inner)
        } finally {
          if (s.last) run(s.last, scope)
        }
      default: unsupported(s.k)
    }
  }

  function runSwitch(e, scope) {
    const on = evaluate(e.on, scope)
    const inner = new Scope(scope)
    let at = e.cases.findIndex((c) => c.labels.some((l) => l !== null && equals(evaluate(l, scope), on)))
    if (at < 0) at = e.cases.findIndex((c) => c.labels.includes(null))
    if (at < 0) return { value: undefined }
    for (const c of e.arrow ? [e.cases[at]] : e.cases.slice(at)) {
      for (const s of c.body) {
        const r = run(s, inner)
        if (r instanceof Yield) return { value: r.value }
        if (r === SIGNAL.break) return { value: undefined }
        if (r !== undefined) return { signal: r }
      }
    }
    return { value: undefined }
  }

  function evaluate(e, scope) {
    tick()
    switch (e.k) {
      case 'lit': return e.v
      case 'this': return scope.self
      case 'name': {
        const b = scope.find(e.name)
        if (b) return b.value
        if (scope.self && e.name in scope.self.fields) return scope.self.fields[e.name]
        line = e.line
        throw new JavaError(`Cannot find "${e.name}"`, e.line)
      }
      case 'array': return new Arr(e.type, e.items.map((x) => coerce(e.type, evaluate(x, scope))))
      case 'newArray': {
        const sizes = e.sizes.map((x) => num(evaluate(x, scope)))
        const make = (level) => {
          const type = { name: e.name, dims: e.dims - level - 1 }
          const n = sizes[level]
          if (n < 0) throw new Thrown('NegativeArraySizeException', String(n))
          if (n > 5_000_000) throw new Thrown('OutOfMemoryError', 'the array is too large for this runner')
          return new Arr(type, Array.from({ length: n }, () => (level + 1 < sizes.length ? make(level + 1) : zero(type))))
        }
        return make(0)
      }
      case 'assign': {
        const p = place(e.target, scope)
        const value = evaluate(e.value, scope)
        if (e.op === '=') return p.set(coerce(p.type, value))
        const old = p.get()
        let r = arithmetic(e.op.slice(0, -1), old, value)
        // a compound assignment keeps the type of the variable
        const t = kindOf(old)
        if (t === 'int' || t === 'char' || t === 'long') r = cast({ name: t, dims: 0 }, r)
        return p.set(r)
      }
      case 'step': {
        const p = place(e.target, scope)
        const old = p.get()
        let r = arithmetic(e.op === '++' ? '+' : '-', old, 1)
        if (old instanceof Chr) r = new Chr(num(r))
        p.set(r)
        return e.prefix ? r : old
      }
      case 'unary': {
        const v = evaluate(e.e, scope)
        if (e.op === '!') return !v
        if (e.op === '+') return v
        if (e.op === '~') return typeof v === 'bigint' ? ~v : ~num(v)
        return v instanceof Dbl ? new Dbl(-v.v) : typeof v === 'bigint' ? BigInt.asIntN(64, -v) : -num(v) | 0
      }
      case 'bin': {
        if (e.op === '&&') return evaluate(e.left, scope) && evaluate(e.right, scope)
        if (e.op === '||') return evaluate(e.left, scope) || evaluate(e.right, scope)
        const a = evaluate(e.left, scope)
        const b = evaluate(e.right, scope)
        if (e.op === '==' || e.op === '!=') {
          const primitive = (v) => typeof v === 'number' || typeof v === 'bigint' || typeof v === 'boolean' || v instanceof Dbl || v instanceof Chr
          const same = primitive(a) && primitive(b) ? (typeof a === 'boolean' ? a === b : num(a) === num(b)) : a === b
          return e.op === '==' ? same : !same
        }
        if (e.op === '<') return num(a) < num(b)
        if (e.op === '>') return num(a) > num(b)
        if (e.op === '<=') return num(a) <= num(b)
        if (e.op === '>=') return num(a) >= num(b)
        return arithmetic(e.op, a, b)
      }
      case 'cond': return evaluate(e.test, scope) ? evaluate(e.then, scope) : evaluate(e.else, scope)
      case 'cast': return cast(e.type, evaluate(e.e, scope))
      case 'instanceof': {
        const v = evaluate(e.e, scope)
        const ok = v instanceof Obj ? v.cls.name === e.type.name : e.type.name === 'String' ? typeof v === 'string' : e.type.name === 'Integer' ? typeof v === 'number' : false
        if (ok && e.bind) scope.declare(e.bind, e.type, v)
        return ok
      }
      case 'switch': {
        const r = runSwitch(e, scope)
        if (r.signal) throw r.signal
        return r.value
      }
      case 'lambda': return new Fn((...values) => {
        const inner = new Scope(scope)
        e.params.forEach((p, i) => inner.declare(p, null, values[i]))
        if (e.body.k !== 'block') return evaluate(e.body, inner)
        const r = run(e.body, inner)
        return r instanceof Return ? r.value : undefined
      })
      case 'ref': return reference(e, scope)
      case 'index': return place(e, scope).get()
      case 'field': return readField(e, scope)
      case 'new': return create(e, scope)
      case 'call': return call(e, scope)
      default: return unsupported(e.k)
    }
  }

  const isType = (e, scope) => e.k === 'name' && !scope.find(e.name) && !(scope.self && e.name in scope.self.fields)

  function reference(e, scope) {
    if (e.on.k === 'name' && e.name === 'new') {
      const t = e.on
      if (t.dims) return new Fn((n) => new Arr({ name: t.name, dims: t.dims - 1 }, Array.from({ length: num(n) }, () => null)))
      return new Fn((...v) => create({ k: 'new', name: t.name, args: v.map((x) => ({ k: 'lit', v: x })) }, scope))
    }
    if (isType(e.on, scope)) {
      const type = e.on.name
      return new Fn((...v) => {
        if (classes[type]) {
          const m = methodsOf(classes[type], e.name, v.length)
          if (m) return invoke(m, null, classes[type], v)
          return member(v[0], e.name, v.slice(1))
        }
        if (type === main.name || type === 'Main') return invoke(methodsOf(main, e.name, v.length), null, main, v)
        if (STATIC[type]?.[e.name]) {
          if (type === 'Integer' || type === 'Long' || type === 'Math' || type === 'String' || type === 'Character') {
            if (STATIC[type][e.name].length === v.length || type === 'Math' || type === 'String') return STATIC[type][e.name](...v)
            return member(v[0], e.name, v.slice(1))
          }
          return STATIC[type][e.name](...v)
        }
        return member(v[0], e.name, v.slice(1))
      })
    }
    if (e.on.k === 'name' && e.on.name === 'System') unsupported('this method reference')
    if (e.on.k === 'field' && e.on.name === 'out') return new Fn((v) => print(`${text(v)}\n`))
    const target = e.on.k === 'this' ? scope.self : evaluate(e.on, scope)
    return new Fn((...v) => member(target, e.name, v))
  }

  function readField(e, scope) {
    if (isType(e.on, scope)) {
      const n = e.on.name
      if (n === 'Integer' || n === 'Long') {
        if (e.name === 'MAX_VALUE') return n === 'Integer' ? 2147483647 : 9223372036854775807n
        if (e.name === 'MIN_VALUE') return n === 'Integer' ? -2147483648 : -9223372036854775808n
      }
      if (n === 'Double') {
        if (e.name === 'MAX_VALUE') return new Dbl(Number.MAX_VALUE)
        if (e.name === 'POSITIVE_INFINITY') return new Dbl(Infinity)
      }
      if (n === 'Math' && e.name === 'PI') return new Dbl(Math.PI)
      if (classes[n] || n === main.name) return place(e, scope).get()
    }
    const o = evaluate(e.on, scope)
    if (o === null) throw new Thrown('NullPointerException', `cannot read "${e.name}" of null`)
    if (o instanceof Arr && e.name === 'length') return o.items.length
    if (o instanceof Obj && e.name in o.fields) return o.fields[e.name]
    throw new JavaError(`There is no field "${e.name}"`, e.line)
  }

  function create(e, scope) {
    if (e.line) line = e.line
    const v = e.args.map((a) => evaluate(a, scope))
    if (classes[e.name]) return construct(classes[e.name], v)
    const from = v[0]
    const comparator = v.find((x) => x instanceof Fn)
    const fill = (list) => { if (from && typeof from === 'object' && !(from instanceof Fn) && !(from instanceof Dbl)) for (const x of iterate(from)) list.push(x); return list }
    switch (e.name) {
      case 'ArrayList': return new JList(fill([]))
      case 'LinkedList': case 'ArrayDeque': case 'Stack': { const d = new JDeque(e.name); fill(d.items); return d }
      case 'HashMap': case 'LinkedHashMap': case 'ConcurrentHashMap': case 'TreeMap': {
        const m = new JMap(e.name === 'TreeMap', order(comparator))
        m.access = e.name === 'LinkedHashMap' && v[2] === true
        if (from instanceof JMap) for (const [k, x] of from.keys()) m.map.set(keyOf(k), [k, x])
        return m
      }
      case 'HashSet': case 'LinkedHashSet': case 'TreeSet': {
        const s = new JSet(e.name === 'TreeSet', order(comparator))
        if (from instanceof JList || from instanceof JSet || from instanceof Arr) for (const x of iterate(from)) s.map.set(keyOf(x), [x, true])
        return s
      }
      case 'PriorityQueue': {
        const h = new JHeap(order(comparator))
        if (from instanceof JList || from instanceof JSet) for (const x of iterate(from)) h.add(x)
        return h
      }
      case 'StringBuilder': return new JText(typeof from === 'string' ? from : '')
      case 'String': return from instanceof Arr ? from.items.slice(v[1] ? num(v[1]) : 0, v[2] !== undefined ? num(v[1]) + num(v[2]) : undefined).map((c) => text(c)).join('') : text(from ?? '')
      case 'int[]': return unsupported('this')
      default:
        if (/(Exception|Error)$/.test(e.name)) return new Thrown(e.name, v.length ? text(v[0]) : '')
        if (e.name === 'Object') return new Obj({ kind: 'class', name: 'Object', fields: [], methods: [] })
        throw new JavaError(`This runner does not know the class "${e.name}"`, e.line)
    }
  }

  const sortItems = (items, cmp) => items.sort(order(cmp))
  const listOf = (v) => (v.length === 1 && v[0] instanceof Arr ? [...v[0].items] : v)
  const extreme = (list, sign, cmp) => {
    if (!list.length) empty()
    const o = order(cmp)
    return list.reduce((a, b) => (o(b, a) * sign > 0 ? b : a))
  }
  const comparing = (f) => new Fn((a, b) => compare(f.call(a), f.call(b)))
  const STATIC = {
    Math: {
      abs: (a) => (a instanceof Dbl ? new Dbl(Math.abs(a.v)) : typeof a === 'bigint' ? (a < 0n ? -a : a) : Math.abs(num(a)) | 0),
      max: (a, b) => numeric(a, b, num(a) >= num(b) ? a : b),
      min: (a, b) => numeric(a, b, num(a) <= num(b) ? a : b),
      sqrt: (a) => new Dbl(Math.sqrt(num(a))),
      pow: (a, b) => new Dbl(num(a) ** num(b)),
      floor: (a) => new Dbl(Math.floor(num(a))),
      ceil: (a) => new Dbl(Math.ceil(num(a))),
      round: (a) => BigInt(Math.round(num(a))),
      log: (a) => new Dbl(Math.log(num(a))),
      random: () => new Dbl(Math.random()),
      floorMod: (a, b) => (((num(a) % num(b)) + num(b)) % num(b)) | 0,
      floorDiv: (a, b) => Math.floor(num(a) / num(b)) | 0,
    },
    Integer: {
      compare: (a, b) => compare(a, b),
      sum: (a, b) => arithmetic('+', a, b),
      max: (a, b) => Math.max(a, b),
      min: (a, b) => Math.min(a, b),
      parseInt: (s) => { if (!/^[+-]?\d+$/.test(s)) throw new Thrown('NumberFormatException', `For input string: "${s}"`); return Number(s) | 0 },
      valueOf: (s) => (typeof s === 'string' ? STATIC.Integer.parseInt(s) : num(s)),
      toString: (a) => text(a),
      toBinaryString: (a) => (num(a) >>> 0).toString(2),
      bitCount: (a) => (num(a) >>> 0).toString(2).split('1').length - 1,
    },
    Long: { compare: (a, b) => compare(a, b), sum: (a, b) => arithmetic('+', a, b), parseLong: (s) => BigInt(s), valueOf: (s) => BigInt(typeof s === 'string' ? s : num(s)) },
    Double: { compare: (a, b) => compare(a, b), parseDouble: (s) => new Dbl(Number(s)) },
    Boolean: { parseBoolean: (s) => String(s).toLowerCase() === 'true' },
    Character: {
      isDigit: (c) => /\p{Nd}/u.test(text(c)),
      isLetter: (c) => /\p{L}/u.test(text(c)),
      isLetterOrDigit: (c) => /[\p{L}\p{Nd}]/u.test(text(c)),
      isUpperCase: (c) => /\p{Lu}/u.test(text(c)),
      isLowerCase: (c) => /\p{Ll}/u.test(text(c)),
      isWhitespace: (c) => /\s/.test(text(c)),
      toLowerCase: (c) => new Chr(text(c).toLowerCase().charCodeAt(0)),
      toUpperCase: (c) => new Chr(text(c).toUpperCase().charCodeAt(0)),
      getNumericValue: (c) => parseInt(text(c), 36),
    },
    String: {
      valueOf: (v) => (v instanceof Arr ? v.items.map((c) => text(c)).join('') : text(v)),
      join: (sep, ...rest) => (rest.length === 1 && typeof rest[0] === 'object' && !(rest[0] instanceof Chr) ? iterate(rest[0]) : rest).map((x) => text(x)).join(sep),
      format: (f, ...v) => { let i = 0; return f.replace(/%(\.(\d+))?([sdfc%n])/g, (m, p, d, t) => (t === '%' ? '%' : t === 'n' ? '\n' : t === 'f' ? num(v[i++]).toFixed(d === undefined ? 6 : Number(d)) : text(v[i++]))) },
    },
    Arrays: {
      sort: (a, b, c, d) => {
        if (b !== undefined && !(b instanceof Fn)) { const part = sortItems(a.items.slice(num(b), num(c)), d); a.items.splice(num(b), part.length, ...part) }
        else sortItems(a.items, b)
      },
      fill: (a, v) => { a.items.fill(coerce(a.type, v)) },
      toString: (a) => (a === null ? 'null' : `[${a.items.map((x) => text(x)).join(', ')}]`),
      deepToString: (a) => { const deep = (x) => (x instanceof Arr ? `[${x.items.map(deep).join(', ')}]` : text(x)); return deep(a) },
      asList: (...v) => new JList(listOf(v)),
      equals: (a, b) => a.items.length === b.items.length && a.items.every((x, i) => equals(x, b.items[i])),
      copyOf: (a, n) => new Arr(a.type, Array.from({ length: num(n) }, (_, i) => (i < a.items.length ? a.items[i] : zero(a.type)))),
      copyOfRange: (a, x, y) => new Arr(a.type, Array.from({ length: num(y) - num(x) }, (_, i) => (num(x) + i < a.items.length ? a.items[num(x) + i] : zero(a.type)))),
      stream: () => unsupported('streams'),
    },
    Collections: {
      sort: (l, c) => { sortItems(l.change(), c) },
      reverse: (l) => { l.change().reverse() },
      swap: (l, i, j) => { const a = l.change(); [a[num(i)], a[num(j)]] = [a[num(j)], a[num(i)]] },
      max: (l, c) => extreme(iterate(l), 1, c),
      min: (l, c) => extreme(iterate(l), -1, c),
      reverseOrder: (c) => { const o = order(c); return new Fn((a, b) => o(b, a)) },
      emptyList: () => new JList([], true),
      unmodifiableList: (l) => new JList(l.items, true),
    },
    Comparator: {
      comparing, comparingInt: comparing, comparingLong: comparing, comparingDouble: comparing,
      naturalOrder: () => new Fn(compare),
      reverseOrder: () => new Fn((a, b) => compare(b, a)),
    },
    List: { of: (...v) => new JList(listOf(v), true), copyOf: (l) => new JList([...iterate(l)], true) },
    Set: { of: (...v) => { const s = new JSet(false, compare); for (const x of listOf(v)) s.map.set(keyOf(x), [x, true]); return s } },
    Map: { of: (...v) => { const m = new JMap(false, compare); for (let i = 0; i < v.length; i += 2) m.map.set(keyOf(v[i]), [v[i], v[i + 1]]); return m } },
    Objects: { equals: (a, b) => equals(a, b), hash: (...v) => v.map(keyOf).join().length | 0 },
    System: { currentTimeMillis: () => BigInt(Date.now()), nanoTime: () => BigInt(Date.now()) * 1000000n, arraycopy: (a, i, b, j, n) => { bounds(num(i) + num(n) - 1, a.items.length); bounds(num(j) + num(n) - 1, b.items.length); b.items.splice(num(j), num(n), ...a.items.slice(num(i), num(i) + num(n))) } },
  }
  function numeric(a, b, pick) {
    if (a instanceof Dbl || b instanceof Dbl) return new Dbl(num(pick))
    if (typeof a === 'bigint' || typeof b === 'bigint') return BigInt(typeof pick === 'bigint' ? pick : num(pick))
    return num(pick)
  }

  function call(e, scope) {
    if (e.line) line = e.line
    const values = () => e.args.map((a) => evaluate(a, scope))
    if (e.on === null) {
      const local = methodsOf(scope.cls, e.name, e.args.length)
      if (local) return invoke(local, scope.self, scope.cls, values())
      const top = methodsOf(main, e.name, e.args.length)
      if (top) return invoke(top, null, main, values())
      throw new JavaError(`There is no method "${e.name}" with ${e.args.length} value(s)`, e.line)
    }
    // System.out.println
    if (e.on.k === 'field' && e.on.name === 'out' && e.on.on.name === 'System') {
      const v = values()
      if (e.name === 'println') return print(`${v.length ? (v[0] instanceof Arr && v[0].type.name === 'char' ? v[0].items.map((c) => text(c)).join('') : text(v[0])) : ''}\n`)
      if (e.name === 'print') return print(text(v[0]))
      if (e.name === 'printf') return print(STATIC.String.format(...v))
      return unsupported(`System.out.${e.name}`)
    }
    if (isType(e.on, scope)) {
      const n = e.on.name
      const cls = classes[n] ?? (n === main.name ? main : null)
      if (cls) {
        const m = methodsOf(cls, e.name, e.args.length)
        if (!m) throw new JavaError(`${n} has no method "${e.name}"`, e.line)
        return invoke(m, null, cls, values())
      }
      if (STATIC[n]) {
        const f = STATIC[n][e.name]
        if (!f) return unsupported(`${n}.${e.name}`)
        return f(...values())
      }
      throw new JavaError(`Cannot find "${n}"`, e.line)
    }
    const target = evaluate(e.on, scope)
    return member(target, e.name, values(), e.line)
  }

  // a method of a value
  function member(o, name, v, at) {
    if (o === null) throw new Thrown('NullPointerException', `cannot call "${name}" on null`)
    const no = () => unsupported(`${name} here`)
    if (o instanceof Obj) {
      const m = methodsOf(o.cls, name, v.length)
      if (m) return invoke(m, o, o.cls, v)
      if (o.cls.kind === 'record' && name in o.fields && !v.length) return o.fields[name]
      if (name === 'equals') return equals(o, v[0])
      if (name === 'hashCode') return keyOf(o).length
      if (name === 'toString') return text(o)
      throw new JavaError(`${o.cls.name} has no method "${name}"`, at)
    }
    if (name === 'equals') return equals(o, v[0])
    if (name === 'toString' && !(o instanceof Fn)) return text(o)
    if (o instanceof Fn) {
      if (name === 'reversed') return new Fn((a, b) => -num(o.call(a, b)))
      if (name === 'thenComparing' || name === 'thenComparingInt') {
        const second = name === 'thenComparingInt' || v[0].isKey ? comparing(v[0]) : v[0]
        return new Fn((a, b) => num(o.call(a, b)) || num(keyOrComparator(second, a, b)))
      }
      return o.call(...v)
    }
    if (typeof o === 'string') {
      const i = () => num(v[0])
      switch (name) {
        case 'length': return o.length
        case 'charAt': bounds(i(), o.length); return new Chr(o.charCodeAt(i()))
        case 'toCharArray': return new Arr({ name: 'char', dims: 0 }, [...o].map((c) => new Chr(c.charCodeAt(0))))
        case 'substring': { const end = v.length > 1 ? num(v[1]) : o.length; if (i() < 0 || end > o.length || i() > end) throw new Thrown('StringIndexOutOfBoundsException', `begin ${i()}, end ${end}, length ${o.length}`); return o.slice(i(), end) }
        case 'indexOf': return o.indexOf(text(v[0]), v.length > 1 ? num(v[1]) : 0)
        case 'lastIndexOf': return o.lastIndexOf(text(v[0]))
        case 'contains': return o.includes(text(v[0]))
        case 'startsWith': return o.startsWith(v[0])
        case 'endsWith': return o.endsWith(v[0])
        case 'isEmpty': return o.length === 0
        case 'isBlank': return o.trim() === ''
        case 'toLowerCase': return o.toLowerCase()
        case 'toUpperCase': return o.toUpperCase()
        case 'trim': case 'strip': return o.trim()
        case 'split': { const parts = o.split(new RegExp(v[0])); while (parts.length > 1 && parts.at(-1) === '') parts.pop(); return new Arr({ name: 'String', dims: 0 }, parts) }
        case 'replace': return o.split(text(v[0])).join(text(v[1]))
        case 'repeat': return o.repeat(i())
        case 'concat': return o + v[0]
        case 'compareTo': return compare(o, v[0])
        case 'equalsIgnoreCase': return o.toLowerCase() === String(v[0]).toLowerCase()
        case 'hashCode': { let h = 0; for (const c of o) h = (Math.imul(31, h) + c.charCodeAt(0)) | 0; return h }
        case 'chars': return unsupported('streams')
        default: return no()
      }
    }
    if (typeof o !== 'object' || o instanceof Dbl || o instanceof Chr) {
      if (name === 'compareTo') return compare(o, v[0])
      if (name === 'intValue') return cast({ name: 'int', dims: 0 }, o)
      if (name === 'longValue') return cast({ name: 'long', dims: 0 }, o)
      if (name === 'doubleValue') return new Dbl(num(o))
      if (name === 'hashCode') return num(o)
      return no()
    }
    if (o instanceof Thrown) return name === 'getMessage' ? o.message : no()
    if (name === 'stream') return unsupported('streams')
    if (name === 'forEach' && !(o instanceof JMap && !(o instanceof JSet))) { for (const x of [...iterate(o)]) v[0].call(x); return }
    if (o instanceof JText) return builder(o, name, v)
    if (o instanceof Entry) {
      if (name === 'getKey') return o.pair[0]
      if (name === 'getValue') return o.pair[1]
      if (name === 'setValue') return (o.pair[1] = v[0])
      return no()
    }
    if (o instanceof JSet) return set(o, name, v)
    if (o instanceof JMap) return map(o, name, v)
    if (o instanceof JHeap) {
      switch (name) {
        case 'add': case 'offer': o.add(v[0]); return true
        case 'poll': return o.items.length ? o.pop() : null
        case 'remove': if (v.length) { const i = o.items.findIndex((x) => equals(x, v[0])); if (i < 0) return false; const rest = o.items.filter((_, j) => j !== i); o.items = []; rest.forEach((x) => o.add(x)); return true } return o.items.length ? o.pop() : empty()
        case 'peek': return o.items[0] ?? null
        case 'element': return o.items.length ? o.items[0] : empty()
        case 'size': return o.items.length
        case 'isEmpty': return !o.items.length
        case 'clear': o.items = []; return
        case 'contains': return o.items.some((x) => equals(x, v[0]))
        default: return no()
      }
    }
    if (o instanceof JList) return o instanceof JDeque ? deque(o, name, v) : list(o, name, v)
    return no()
  }
  const keyOrComparator = (f, a, b) => (f.call.length === 1 ? compare(f.call(a), f.call(b)) : f.call(a, b))

  function list(o, name, v) {
    const a = o.items
    switch (name) {
      case 'add':
        if (v.length === 2) { if (num(v[0]) < 0 || num(v[0]) > a.length) bounds(num(v[0]), a.length); o.change().splice(num(v[0]), 0, v[1]); return }
        o.change().push(v[0]); return true
      case 'addAll': o.change().push(...iterate(v.at(-1))); return true
      case 'get': bounds(num(v[0]), a.length); return a[num(v[0])]
      case 'set': { bounds(num(v[0]), a.length); const old = a[num(v[0])]; o.change()[num(v[0])] = v[1]; return old }
      // remove(int) takes a place, remove(Object) takes a value
      case 'remove': {
        if (typeof v[0] === 'number') { bounds(v[0], a.length); return o.change().splice(v[0], 1)[0] }
        const i = a.findIndex((x) => equals(x, v[0]))
        if (i < 0) return false
        o.change().splice(i, 1); return true
      }
      case 'removeLast': return a.length ? o.change().pop() : empty()
      case 'removeFirst': return a.length ? o.change().shift() : empty()
      case 'getFirst': return a.length ? a[0] : empty()
      case 'getLast': return a.length ? a.at(-1) : empty()
      case 'size': return a.length
      case 'isEmpty': return !a.length
      case 'contains': return a.some((x) => equals(x, v[0]))
      case 'indexOf': return a.findIndex((x) => equals(x, v[0]))
      case 'lastIndexOf': return a.findLastIndex((x) => equals(x, v[0]))
      case 'clear': o.change().length = 0; return
      case 'sort': sortItems(o.change(), v[0]); return
      case 'subList': return new JList(a.slice(num(v[0]), num(v[1])))
      case 'toArray': return new Arr({ name: 'Object', dims: 0 }, [...a])
      case 'hashCode': return keyOf(o).length
      default: return unsupported(`List.${name}`)
    }
  }
  function deque(o, name, v) {
    const a = o.items
    const stack = o.kind === 'Stack'
    const put = (front, x) => { if (x === null && o.kind === 'ArrayDeque') throw new Thrown('NullPointerException', 'an ArrayDeque takes no null'); if (front) a.unshift(x); else a.push(x); return true }
    switch (name) {
      // a Stack pushes at the end, a deque at the front
      case 'push': put(!stack, v[0]); return v[0]
      case 'pop': return a.length ? (stack ? a.pop() : a.shift()) : empty()
      case 'peek': return a.length ? (stack ? a.at(-1) : a[0]) : null
      case 'add': if (v.length === 2) return list(o, name, v); return put(false, v[0])
      case 'offer': case 'addLast': case 'offerLast': return put(false, v[0])
      case 'addFirst': case 'offerFirst': return put(true, v[0])
      case 'poll': case 'pollFirst': return a.length ? a.shift() : null
      case 'pollLast': return a.length ? a.pop() : null
      case 'remove': return v.length ? list(o, name, v) : a.length ? a.shift() : empty()
      case 'element': return a.length ? a[0] : empty()
      case 'peekFirst': return a[0] ?? null
      case 'peekLast': return a.at(-1) ?? null
      case 'empty': return !a.length
      default: return list(o, name, v)
    }
  }
  function set(o, name, v) {
    const m = o.map
    const keys = () => o.keys().map((p) => p[0])
    switch (name) {
      case 'add': { const k = keyOf(v[0]); if (m.has(k)) return false; m.set(k, [v[0], true]); return true }
      case 'contains': return m.has(keyOf(v[0]))
      case 'remove': return m.delete(keyOf(v[0]))
      case 'size': return m.size
      case 'isEmpty': return !m.size
      case 'clear': m.clear(); return
      case 'addAll': { let changed = false; for (const x of iterate(v[0])) changed = set(o, 'add', [x]) || changed; return changed }
      case 'containsAll': return iterate(v[0]).every((x) => m.has(keyOf(x)))
      case 'first': return m.size ? keys()[0] : empty()
      case 'last': return m.size ? keys().at(-1) : empty()
      case 'floor': return keys().filter((x) => o.order(x, v[0]) <= 0).at(-1) ?? null
      case 'lower': return keys().filter((x) => o.order(x, v[0]) < 0).at(-1) ?? null
      case 'ceiling': return keys().find((x) => o.order(x, v[0]) >= 0) ?? null
      case 'higher': return keys().find((x) => o.order(x, v[0]) > 0) ?? null
      case 'pollFirst': { if (!m.size) return null; const x = keys()[0]; m.delete(keyOf(x)); return x }
      default: return unsupported(`Set.${name}`)
    }
  }
  function map(o, name, v) {
    const m = o.map
    const k = v.length ? keyOf(v[0]) : ''
    const touch = () => { if (o.access && m.has(k)) { const p = m.get(k); m.delete(k); m.set(k, p) } }
    const put = (key, value) => { const at = keyOf(key); const old = m.get(at); if (old) { old[1] = value; touch() } else m.set(at, [key, value]); return old }
    const keys = () => o.keys().map((p) => p[0])
    const entry = (p) => (p ? new Entry(o, p) : null)
    switch (name) {
      case 'get': touch(); return m.get(k)?.[1] ?? null
      case 'getOrDefault': touch(); return m.has(k) ? m.get(k)[1] : v[1]
      case 'put': { const old = m.get(k)?.[1] ?? null; put(v[0], v[1]); return old }
      case 'putIfAbsent': { if (m.has(k) && m.get(k)[1] !== null) return m.get(k)[1]; put(v[0], v[1]); return null }
      case 'containsKey': return m.has(k)
      case 'containsValue': return o.keys().some((p) => equals(p[1], v[0]))
      case 'remove': { const old = m.get(k)?.[1] ?? null; m.delete(k); return old }
      case 'size': return m.size
      case 'isEmpty': return !m.size
      case 'clear': m.clear(); return
      case 'keySet': { const s = new JSet(o.sorted, o.order); for (const [key] of o.keys()) s.map.set(keyOf(key), [key, true]); return s }
      case 'values': return new JList(o.keys().map((p) => p[1]))
      case 'entrySet': return new JList(o.keys().map(entry))
      case 'computeIfAbsent': { if (m.get(k)?.[1] != null) { touch(); return m.get(k)[1] } const made = v[1].call(v[0]); if (made !== null) put(v[0], made); return made }
      case 'computeIfPresent': { if (m.get(k)?.[1] == null) return null; const made = v[1].call(v[0], m.get(k)[1]); if (made === null) m.delete(k); else put(v[0], made); return made }
      case 'compute': { const made = v[1].call(v[0], m.get(k)?.[1] ?? null); if (made === null) m.delete(k); else put(v[0], made); return made }
      case 'merge': { const made = m.get(k)?.[1] != null ? v[2].call(m.get(k)[1], v[1]) : v[1]; if (made === null) m.delete(k); else put(v[0], made); return made }
      case 'forEach': for (const [key, value] of o.keys()) v[0].call(key, value); return
      case 'firstKey': return m.size ? keys()[0] : empty()
      case 'lastKey': return m.size ? keys().at(-1) : empty()
      case 'floorKey': return keys().filter((x) => o.order(x, v[0]) <= 0).at(-1) ?? null
      case 'ceilingKey': return keys().find((x) => o.order(x, v[0]) >= 0) ?? null
      case 'firstEntry': return entry(o.keys()[0])
      case 'lastEntry': return entry(o.keys().at(-1))
      default: return unsupported(`Map.${name}`)
    }
  }
  function builder(o, name, v) {
    const i = () => num(v[0])
    switch (name) {
      case 'append': o.s += v[0] instanceof Arr ? v[0].items.map((c) => text(c)).join('') : text(v[0]); return o
      case 'toString': return o.s
      case 'length': return o.s.length
      case 'charAt': bounds(i(), o.s.length); return new Chr(o.s.charCodeAt(i()))
      case 'reverse': o.s = [...o.s].reverse().join(''); return o
      case 'insert': o.s = o.s.slice(0, i()) + text(v[1]) + o.s.slice(i()); return o
      case 'deleteCharAt': bounds(i(), o.s.length); o.s = o.s.slice(0, i()) + o.s.slice(i() + 1); return o
      case 'delete': o.s = o.s.slice(0, i()) + o.s.slice(num(v[1])); return o
      case 'setCharAt': bounds(i(), o.s.length); o.s = o.s.slice(0, i()) + text(v[1]) + o.s.slice(i() + 1); return
      case 'setLength': o.s = o.s.slice(0, i()); return
      case 'isEmpty': return !o.s.length
      case 'indexOf': return o.s.indexOf(v[0])
      default: return unsupported(`StringBuilder.${name}`)
    }
  }

  return () => {
    try {
      for (const c of [main, ...Object.values(classes)]) {
        for (const f of c.fields.filter((x) => x.static)) {
          statics.declare(f.name, f.type, f.init ? coerce(f.type, evaluate(f.init, new Scope(statics, null, c))) : zero(f.type))
        }
      }
      const start = main.methods.find((m) => m.name === 'main')
      if (!start) throw new JavaError('There is no main method to run', 1)
      invoke(start, null, main, [new Arr({ name: 'String', dims: 0 }, [])])
      return { ok: true, output }
    } catch (e) {
      const where = line ? ` (line ${line})` : ''
      if (e instanceof Thrown) return { ok: false, output, error: `Exception in thread "main" java.lang.${e.type}: ${e.message}${where}` }
      if (e instanceof JavaError) return { ok: false, output, error: `${e.message}${e.line ? ` (line ${e.line})` : where}` }
      if (e instanceof RangeError) return { ok: false, output, error: `java.lang.StackOverflowError${where}` }
      return { ok: false, output, error: `The runner could not run this: ${e.message}${where}` }
    }
  }
}

export function runJava(source) {
  try {
    return interpreter(parser(lex(source))())()
  } catch (e) {
    return { ok: false, output: '', error: `Does not compile: ${e.message}${e.line ? ` (line ${e.line})` : ''}` }
  }
}
