// PostCSS plugin: the Platform Lab consoles are written in light colours. For each of their rules this adds a dark twin,
// used when the site theme is dark: pale surfaces turn dark, dark text turns pale, and hues are kept.
// The twin has the same specificity (:where adds none) and follows its rule, so the cascade stays as it was.
// To tune one rule by hand, write it in the stylesheet under :root[data-theme='dark']; such rules are left alone.

const FILES = /[\\/]src[\\/]pages[\\/](anypoint[\\/]|lab[\\/](platform-skin|exchange)\.css)/
const DARK = ":where(:root[data-theme='dark'])"
const COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)|(?<![-\w])(?:white|black)(?![-\w])/g

function parse(token) {
  if (token === 'white') return [255, 255, 255, 1]
  if (token === 'black') return [0, 0, 0, 1]
  if (token[0] === '#') {
    let h = token.slice(1)
    if (h.length < 6) h = [...h].map((c) => c + c).join('')
    const n = (i) => parseInt(h.slice(i, i + 2), 16)
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1]
  }
  const p = token.slice(token.indexOf('(') + 1, -1).split(/[\s,/]+/).filter(Boolean)
  const a = p[3] === undefined ? 1 : p[3].endsWith('%') ? parseFloat(p[3]) / 100 : Number(p[3])
  return p.length < 3 || p.slice(0, 3).some((x) => Number.isNaN(Number(x))) ? null : [Number(p[0]), Number(p[1]), Number(p[2]), a]
}

function toHsl([r, g, b]) {
  const [x, y, z] = [r / 255, g / 255, b / 255]
  const max = Math.max(x, y, z)
  const min = Math.min(x, y, z)
  const l = (max + min) / 2
  const d = max - min
  if (!d) return [0, 0, l]
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = max === x ? ((y - z) / d + 6) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4
  return [h * 60, s, l]
}

const hsl = (h, s, l, a) => `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%${a < 1 ? ` / ${a}` : ''})`

// pale fill -> dark fill (white becomes the panel colour, off-whites a step above it). Null: keep the colour.
function surface([h, s, l], a) {
  if (l < 0.72) return null
  const tinted = s > 0.25 && l < 0.985
  return hsl(tinted ? h : 222, tinted ? Math.min(s, 0.4) : 0.12, 0.11 + (1 - l) * 0.55, a)
}
// dark lettering -> pale lettering
function ink([h, s, l], a) {
  if (l > 0.58) return null
  return hsl(h, Math.min(s, s > 0.5 ? 0.85 : 0.2), s > 0.5 ? 0.68 : 0.88 - l * 0.45, a)
}
// lines: pale borders become dim ones
function line([h, s, l], a) {
  if (l < 0.6) return null
  return hsl(s > 0.25 ? h : 222, Math.min(s, 0.3), 0.22 + (1 - l) * 0.3, a)
}

const SKIP_PROP = /shadow|filter|mask/
function kindOf(prop) {
  if (SKIP_PROP.test(prop)) return null
  if (prop.startsWith('--')) return 'variable'
  if (prop === 'color' || prop === 'caret-color' || prop === '-webkit-text-fill-color') return 'ink'
  if (prop.startsWith('background')) return 'surface'
  if (/^(border|outline|column-rule)/.test(prop) || prop === 'stroke') return 'line'
  if (prop === 'fill') return 'ink'
  if (prop === 'scrollbar-color') return 'line'
  return null
}

function convert(prop, value, kind) {
  let changed = false
  const out = value.replace(COLOR, (token) => {
    const c = parse(token)
    if (!c) return token
    const v = toHsl(c)
    let next
    if (kind === 'variable') {
      if (/ink|text|dim|good|bad|warn|fg|muted/.test(prop)) next = ink(v, c[3])
      else if (/line|border|rule/.test(prop)) next = line(v, c[3])
      else next = surface(v, c[3])
    } else next = { ink, surface, line }[kind](v, c[3])
    if (!next) return token
    changed = true
    return next
  })
  return changed ? out : null
}

// a fill that stays as it is (a brand button, a yellow tag) keeps the lettering that was chosen for it
const keepsItsFill = (rule) =>
  rule.nodes.some((d) => {
    if (d.type !== 'decl' || !d.prop.startsWith('background')) return false
    const colors = (d.value.match(COLOR) ?? []).map(parse).filter((c) => c && c[3] > 0.5)
    return colors.length > 0 && colors.every((c) => toHsl(c)[2] < 0.72 && toHsl(c)[2] > 0.3)
  })

export default function darkSkin() {
  return {
    postcssPlugin: 'dark-skin',
    Once(root, { postcss }) {
      if (!FILES.test(root.source?.input?.file ?? '')) return
      const rules = []
      root.walkRules((rule) => {
        if (rule.parent.type === 'atrule' && /keyframes/.test(rule.parent.name)) return
        if (rule.selector.includes('data-theme')) return
        rules.push(rule)
      })
      for (const rule of rules) {
        const keep = keepsItsFill(rule)
        const decls = []
        for (const d of rule.nodes) {
          if (d.type !== 'decl') continue
          if (d.prop === 'color-scheme' && d.value === 'light') {
            decls.push(d.clone({ value: 'dark' }))
            continue
          }
          const kind = kindOf(d.prop)
          if (!kind || (keep && d.prop === 'color')) continue
          const value = convert(d.prop, d.value, kind)
          if (value) decls.push(d.clone({ value }))
        }
        if (!decls.length) continue
        const twin = postcss.rule({ selector: rule.selectors.map((s) => `${DARK} ${s}`).join(',\n') })
        twin.append(...decls)
        rule.after(twin)
      }
    },
  }
}
darkSkin.postcss = true
