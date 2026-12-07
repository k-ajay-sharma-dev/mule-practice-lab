import { useMemo, useState } from 'react'
import { COMPONENTS } from '../../flow/catalog.js'
import { walk } from '../../flow/model.js'
import { globalsOf } from '../editor/xml-tools.js'
import { isMuleFile, useStudio } from '../store.js'
import { UiIcon } from '../icons/StudioIcons.jsx'

// A field is required when the catalog says so, or when it has a default and is not marked optional.
export function isRequired(field) {
  if (field.required !== undefined) return !!field.required
  if (field.type !== 'text' && field.type !== 'expression') return false
  return field.default !== undefined && field.default !== '' && !/optional/i.test(field.label)
}

const empty = (v) => v === undefined || v === null || String(v).trim() === ''

// XML comments hide references that do not count: blank them out but keep every line break, so line numbers stay true.
const blankComments = (text) => text.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '))
const lineOf = (text, at) => text.slice(0, at).split('\n').length
// Properties and expressions are known only at run time
const dynamic = (v) => /\$\{|#\[|\{\{/.test(v)

// Computes the problems of the whole project from the text of its Mule files.
export function useProblems() {
  const { state, designOf } = useStudio()
  const files = state.project.files
  return useMemo(() => {
    const out = []
    const muleFiles = Object.keys(files).filter(isMuleFile).sort()
    // the names a reference can point to, over every file of the project
    const globalNames = new Set()
    const flowNames = new Set()
    for (const path of muleFiles) {
      const text = blankComments(files[path])
      try {
        for (const g of globalsOf(text)) if (g.key) globalNames.add(g.key)
      } catch {
        // a file that cannot be read reports its own error below
      }
      for (const m of text.matchAll(/<(?:flow|sub-flow)\b[^>]*?\sname\s*=\s*"([^"]*)"/g)) flowNames.add(m[1])
    }
    for (const path of muleFiles) {
      const resource = path.split('/').pop()
      const dir = path.slice(0, path.length - resource.length - 1)
      const { design, error } = designOf(path)
      if (!design) {
        out.push({ type: 'error', text: `The file is not valid XML: ${error}`, resource, dir, path, location: 'Line 1', line: 1 })
        continue
      }
      const seen = new Set()
      const dupes = new Set()
      for (const f of design.flows) (seen.has(f.name) ? dupes : seen).add(f.name)
      walk(design, (item, ctx) => {
        if (ctx.isFlow) {
          const kindLabel = item.kind === 'error-handler' ? 'Error Handler' : item.kind === 'sub-flow' ? 'Sub Flow' : 'Flow'
          const where = `${kindLabel}: ${item.name}`
          const base = { resource, dir, path, location: where, flowId: item.id, id: item.id }
          if (empty(item.name)) out.push({ ...base, location: kindLabel, type: 'error', text: `The name of the ${kindLabel.toLowerCase()} is empty` })
          else if (dupes.has(item.name)) out.push({ ...base, type: 'error', text: `Duplicate flow name "${item.name}"` })
          // an APIkit flow (get:\orders:api-config) is called by the router, so it needs no source
          if (item.kind === 'flow' && !item.source && !/^(get|post|put|patch|delete|head|options):\\.*:[^:]+$/i.test(item.name))
            out.push({ ...base, type: 'warning', text: 'Flow has no source and can only be called by a Flow Reference' })
          return
        }
        const def = COMPONENTS[item.type]
        if (!def || ctx.isRoute) return
        for (const field of def.fields ?? []) {
          if (isRequired(field) && empty(item.config?.[field.key]))
            out.push({
              type: 'warning',
              text: `The field ${field.label} of ${def.label} is required`,
              resource, dir, path,
              location: `${ctx.flow.name} / ${def.label}`,
              flowId: ctx.flow.id,
              id: item.id,
            })
        }
      })
      // references that point to nothing, read from the text (the design keeps no raw attributes)
      const text = blankComments(files[path])
      const refs = [
        [/<([\w.-]+:[\w.-]+)\b[^>]*?\sconfig-ref\s*=\s*"([^"]*)"/g, globalNames, (tag, v) => `The global element "${v}" referenced by ${tag} does not exist`],
        [/<(flow-ref)\b[^>]*?\sname\s*=\s*"([^"]*)"/g, flowNames, (tag, v) => `The flow "${v}" referenced by Flow Reference does not exist`],
      ]
      for (const [re, known, describe] of refs) {
        for (const m of text.matchAll(re)) {
          const value = m[2]
          if (dynamic(value) || !value.trim() || known.has(value)) continue
          const line = lineOf(text, m.index)
          out.push({ type: 'error', text: describe(m[1], value), resource, dir, path, line, offset: m.index, location: `Line ${line}` })
        }
      }
    }
    return out
  }, [files, designOf])
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
const COLS = [
  ['text', 'Description'],
  ['resource', 'Resource'],
  ['dir', 'Path'],
  ['location', 'Location'],
  ['type', 'Type'],
]

export default function ProblemsView() {
  const { state, openFile, select, setView } = useStudio()
  const problems = useProblems()
  const [query, setQuery] = useState('')
  const [show, setShow] = useState({ error: true, warning: true })
  const [fileOnly, setFileOnly] = useState(false)
  const [folded, setFolded] = useState({})
  const [sort, setSort] = useState(null)
  const errors = problems.filter((p) => p.type === 'error').length
  const warnings = problems.length - errors
  const open = (p) => {
    openFile(p.path)
    if (p.id) {
      select(p.id, p.flowId)
      return
    }
    if (!p.line) return
    // a problem found in the text: show the XML and put the cursor on its line
    setView(p.path, 'xml')
    setTimeout(() => {
      const box = document.querySelector('.st-editor textarea.st-xml-area')
      if (!box) return
      const at = p.offset ?? box.value.split('\n').slice(0, p.line - 1).join('\n').length
      box.focus()
      box.setSelectionRange(at, at)
      box.scrollTop = Math.max(0, (p.line - 4) * 18)
      box.dispatchEvent(new Event('scroll'))
    }, 80)
  }
  const q = query.trim().toLowerCase()
  const shown = useMemo(() => {
    let list = problems.filter((p) => show[p.type])
    if (fileOnly) list = list.filter((p) => p.path === state.active)
    if (q) list = list.filter((p) => [p.text, p.resource, p.dir, p.location].some((v) => String(v ?? '').toLowerCase().includes(q)))
    return list
  }, [problems, show, fileOnly, state.active, q])
  const order = (list) => {
    if (!sort) return list
    const key = sort.col
    return [...list].sort((a, b) => String(a[key] ?? '').localeCompare(String(b[key] ?? '')) * sort.dir)
  }
  const groups = [
    ['error', 'Errors', order(shown.filter((p) => p.type === 'error'))],
    ['warning', 'Warnings', order(shown.filter((p) => p.type === 'warning'))],
  ].filter((g) => g[2].length)
  const clickSort = (col) => setSort((s) => (s?.col === col ? (s.dir === 1 ? { col, dir: -1 } : null) : { col, dir: 1 }))
  const filtered = shown.length !== problems.length
  return (
    <div className="st-pv" data-empty={problems.length === 0}>
      {problems.length > 0 && <div className="st-pv-head">
        <span className="st-pv-count">
          {plural(errors, 'error', 'errors')}, {plural(warnings, 'warning', 'warnings')}, 0 others
        </span>
        <span className="st-pv-tools">
          <button className="st-vbtn" data-on={show.error} aria-pressed={show.error} title="Show errors" onClick={() => setShow({ ...show, error: !show.error })}>
            <UiIcon name="error" size={13} />
          </button>
          <button className="st-vbtn" data-on={show.warning} aria-pressed={show.warning} title="Show warnings" onClick={() => setShow({ ...show, warning: !show.warning })}>
            <UiIcon name="warning" size={13} />
          </button>
          <button className="st-vbtn" data-on={fileOnly} aria-pressed={fileOnly} title="Show only the problems of the file in the editor" onClick={() => setFileOnly(!fileOnly)}>
            Current file
          </button>
          <input className="st-pv-filter" placeholder="Filter" aria-label="Filter problems" value={query} onChange={(e) => setQuery(e.target.value)} />
        </span>
      </div>}
      <div className="st-pv-scroll">
        <table className="st-pv-table">
          <thead>
            <tr>
              {COLS.map(([col, label], i) => (
                <th key={col} style={i === 0 ? { width: '55%' } : col === 'type' ? { width: 90 } : undefined} onClick={() => clickSort(col)} title="Click to sort">
                  {label}
                  {sort?.col === col && <span className="st-pv-sort">{sort.dir === 1 ? ' ▲' : ' ▼'}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map(([type, label, list]) => (
              <GroupRows key={type} type={type} label={label} list={list} folded={!!folded[type]} onFold={() => setFolded({ ...folded, [type]: !folded[type] })} onOpen={open} />
            ))}
          </tbody>
        </table>
        {shown.length === 0 && filtered && <div className="st-pv-empty">No problems match the filter.</div>}
      </div>
    </div>
  )
}

function GroupRows({ type, label, list, folded, onFold, onOpen }) {
  return (
    <>
      <tr className="st-pv-group" onClick={onFold}>
        <td colSpan={5}>
          <span className="st-pv-desc">
            <span className="st-pv-arrow">{folded ? '▸' : '▾'}</span>
            <UiIcon name={type} size={14} />
            {label} ({plural(list.length, 'item', 'items')})
          </span>
        </td>
      </tr>
      {!folded &&
        list.map((p, i) => (
          <tr key={i} onDoubleClick={() => onOpen(p)} title="Double click to open">
            <td>
              <span className="st-pv-desc st-pv-indent">
                <UiIcon name={p.type} size={14} />
                {p.text}
              </span>
            </td>
            <td>{p.resource}</td>
            <td>{p.dir}</td>
            <td>{p.location}</td>
            <td>{p.type === 'error' ? 'Mule Problem' : 'Mule Warning'}</td>
          </tr>
        ))}
    </>
  )
}
