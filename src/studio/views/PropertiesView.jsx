import { useState } from 'react'
import { COMPONENTS } from '../../flow/catalog.js'
import { createNode, findItem, insertNode, updateConfig } from '../../flow/model.js'
import { configOf } from '../../flow/xml.js'
import { useStudio } from '../store.js'

import { isRequired } from './ProblemsView.jsx'
import { globalsOf, insertGlobal, rawGlobal, replaceGlobal } from '../editor/xml-tools.js'
import { FormDialog } from '../editor/GlobalDialogs.jsx'
import { editGlobal, prefixOf, typeForElement } from '../editor/global-types.js'
import TransformEditor from './TransformEditor.jsx'
import { DwInput } from './dw-input.jsx'

const HEAVY = ['connectors', 'database', 'files', 'messaging', 'enterprise', 'modules']
const isEmpty = (v) => v === undefined || v === null || String(v).trim() === ''

// The selected component (or flow) of the active file, or null.
export function useSelectedItem() {
  const { state, designOf } = useStudio()
  const { design } = state.active ? designOf(state.active) : { design: null }
  const target = design ? (state.selected ?? state.selectedFlow) : null
  const found = target ? findItem(design, target) : null
  if (!found) return null
  const isFlow = !!found.ctx.isFlow
  // a branch of a router (a batch step, a When) has its own fields
  if (found.ctx.isRoute) {
    const router = COMPONENTS[found.ctx.parent.type]
    const label = found.ctx.parent.type === 'batch-job' ? 'Batch Step' : router.routeLabel
    return { design, item: found.item, isFlow, icon: found.ctx.parent.type, def: { label, kind: 'route', fields: router.routeFields } }
  }
  return { design, item: found.item, isFlow, def: isFlow ? null : COMPONENTS[found.item.type] }
}

function StatusIcon({ ok }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill={ok ? '#2e9e4f' : '#d9453d'} />
      {ok ? (
        <path d="M4.500 8.200l2.400 2.400 4.600-4.800" fill="none" stroke="#fff" strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M5.500 5.500l5 5M10.500 5.500l-5 5" stroke="#fff" strokeWidth="1.800" strokeLinecap="round" />
      )}
    </svg>
  )
}

// what is offered while an expression is typed: the variables of the file and the usual parts of the message
const SUGGESTIONS = ['payload', 'attributes.queryParams.', 'attributes.uriParams.', 'attributes.headers.', 'attributes.method', 'vars.', 'correlationId', 'error.description', 'error.errorType', 'uuid()', 'now()']

function Suggestions({ id }) {
  const { state, designOf } = useStudio()
  const design = state.active ? designOf(state.active).design : null
  const names = [...JSON.stringify(design ?? '').matchAll(/"(?:variableName|target)":"([A-Za-z_]\w*)"/g)].filter((m) => m[1] !== 'payload').map((m) => `vars.${m[1]}`)
  return (
    <datalist id={id}>
      {[...new Set([...names, ...SUGGESTIONS])].map((s) => <option key={s} value={s} />)}
    </datalist>
  )
}

const isExprText = (v) => /^#\[[\s\S]*\]$/.test(String(v ?? '').trim())
const unwrap = (v) => String(v ?? '').trim().replace(/^#\[\s*([\s\S]*?)\s*\]$/, '$1')

// the expression between the brackets, with the spaces as typed
const inner = (v) => (isExprText(v) ? String(v).trim().slice(2, -1) : String(v))

function Field({ field, value, onChange, startFx = false }) {
  const v = value ?? ''
  const [fxOn, setFxOn] = useState(field.type === 'expression' && (isExprText(v) || (startFx && v === '')))
  const canFx = field.type === 'expression' || field.type === 'text'
  const fx = canFx && (fxOn || isExprText(v))
  const toggleFx = () => {
    if (fx) {
      setFxOn(false)
      if (isExprText(v)) onChange(unwrap(v))
    } else {
      setFxOn(true)
      onChange(`#[${String(v)}]`)
    }
  }
  const id = `st-f-${field.key}`
  const required = isRequired(field)
  const bad = required && isEmpty(v)
  let input
  if (field.type === 'select')
    input = (
      <span className="st-pp-sel">
        <select id={id} value={v} onChange={(e) => onChange(e.target.value)}>
          {field.options.map((o) => (
            <option key={o} value={o}>{o || field.blank}</option>
          ))}
        </select>
        <span className="st-chev" aria-hidden="true">
          <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.500l3 3 3-3" fill="none" stroke="#fff" strokeWidth="1.600" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </span>
      </span>
    )
  else if (field.type === 'textarea') {
    // SQL stays plain; an expression in a text area is coloured like the one-line fields
    const props = { id, rows: field.key === 'sql' ? 6 : 3, value: v, onChange: (e) => onChange(e.target.value), 'aria-invalid': bad || undefined }
    input = field.key !== 'sql' && (isExprText(v) || field.key === 'inputParameters') ? <DwInput area {...props} /> : <textarea {...props} />
  }
  else if (field.type === 'number' && field.property)
    // digits are kept as a number, a ${property} as text
    input = <input id={id} type="text" value={v} onChange={(e) => onChange(/^\d+$/.test(e.target.value) ? Number(e.target.value) : e.target.value)} />
  else if (field.type === 'number')
    input = <input id={id} type="number" value={v} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} aria-invalid={bad || undefined} />
  else
    input = (
      // as in Studio, #[ and ] stay where they are and only the expression between them is typed
      <span className={fx ? 'st-tbox st-fx' : 'st-tbox'}>
        {fx && <span className="st-fx-mark" aria-hidden="true">#[</span>}
        <DwInput
          colours={fx}
          id={id}
          type="text"
          value={fx ? inner(v) : v}
          list={fx ? `${id}-list` : undefined}
          placeholder={fx ? 'for example payload.id' : undefined}
          autoComplete="off"
          onChange={(e) => onChange(fx && !isExprText(e.target.value) ? `#[${e.target.value}]` : e.target.value)}
          aria-invalid={bad || undefined}
        />
        {fx && <span className="st-fx-mark" aria-hidden="true">]</span>}
        {fx && <Suggestions id={`${id}-list`} />}
      </span>
    )
  return (
    <div className="st-pp-row">
      <label htmlFor={id}>
        {field.label}
        {required && <b className="st-pp-req" title="Required"> *</b>}:
      </label>
      <div className="st-pp-ctl">
        {canFx && (
          <button type="button" className="st-fxbtn" data-on={fx} aria-pressed={fx} title={fx ? 'Switch to a literal value' : 'Use an expression #[ ]'} onClick={toggleFx}>
            fx
          </button>
        )}
        {input}
      </div>
      {bad && <div className="st-pp-err">{field.label} is required.</div>}
      {field.help && <div className="st-pp-help">{field.help}</div>}
    </div>
  )
}

// A table with a toolbar (add, delete) of name/value rows
function KvTable({ rows, onChange, nameLabel = 'Name', valueLabel = 'Value', title }) {
  const [sel, setSel] = useState(-1)
  const set = (i, k, val) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: val } : r)))
  return (
    <div className="st-pp-kv">
      {title && <div className="st-pp-kvtitle">{title}</div>}
      <div className="st-pp-kvbar">
        <button type="button" className="st-pp-ico" title="Add" aria-label={`Add ${nameLabel}`} onClick={() => { onChange([...rows, { name: '', value: '' }]); setSel(rows.length) }}>+</button>
        <button type="button" className="st-pp-ico st-pp-del" title="Delete" aria-label={`Delete ${nameLabel}`} disabled={sel < 0 || sel >= rows.length} onClick={() => { onChange(rows.filter((_, j) => j !== sel)); setSel(-1) }}>x</button>
      </div>
      <table className="st-pv-table">
        <thead><tr><th>{nameLabel}</th><th>{valueLabel}</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={i === sel ? 'is-sel' : ''} onFocus={() => setSel(i)} onClick={() => setSel(i)}>
              <td><input value={r.name} aria-label={`${nameLabel} ${i + 1}`} onChange={(e) => set(i, 'name', e.target.value)} /></td>
              <td><input value={r.value} aria-label={`${valueLabel} ${i + 1}`} onChange={(e) => set(i, 'value', e.target.value)} /></td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={2} className="st-pp-kvempty">No rows. Click + to add one.</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

// the table rows kept in one config key as JSON text of [{name, value}]
const readRows = (v) => {
  if (Array.isArray(v)) return v
  try {
    const r = JSON.parse(v || '[]')
    return Array.isArray(r) ? r : []
  } catch {
    return []
  }
}

// #[{ id: vars.orderId, qty: 2 }]  <->  rows; null when the text is not that simple shape
function paramsToRows(v) {
  const t = unwrap(v)
  if (!t) return []
  const m = /^\{([\s\S]*)\}$/.exec(t)
  if (!m) return null
  const parts = []
  let depth = 0
  let cur = ''
  for (const ch of m[1]) {
    if ('([{'.includes(ch)) depth++
    if (')]}'.includes(ch)) depth--
    if (ch === ',' && depth === 0) {
      parts.push(cur)
      cur = ''
    } else cur += ch
  }
  if (cur.trim()) parts.push(cur)
  const rows = parts.map((p) => /^\s*"?([\w.]+)"?\s*:\s*([\s\S]*?)\s*$/.exec(p))
  return rows.every(Boolean) ? rows.map((r) => ({ name: r[1], value: r[2] })) : null
}
const rowsToParams = (rows) => (rows.length ? `#[{ ${rows.map((r) => `${r.name.trim()}: ${r.value}`).join(', ')} }]` : '')

// Input parameters as in Studio: one DataWeave expression, #[{ name: value }]. The table is the same value as rows, for
// the simple shape; switching either way keeps what is typed.
function ParamsTable({ field, value, onChange }) {
  const [table, setTable] = useState(false)
  const [rows, setRows] = useState([])
  const parsed = paramsToRows(value)
  const change = (r) => {
    setRows(r)
    onChange(rowsToParams(r.filter((x) => x.name.trim())))
  }
  const toTable = () => {
    setRows(parsed ?? [])
    setTable(true)
  }
  return (
    <>
      <div className="st-params-mode" role="group" aria-label="How to write the input parameters">
        <button type="button" aria-pressed={!table} onClick={() => setTable(false)}>Expression (fx)</button>
        <button type="button" aria-pressed={table} disabled={parsed === null} title={parsed === null ? 'This expression is too complex for a table' : undefined} onClick={toTable}>Table</button>
      </div>
      {table ? (
        <KvTable title="Input Parameters" nameLabel="Name" valueLabel="Value" rows={rows} onChange={change} />
      ) : (
        // an empty expression is no parameters at all
        <Field field={field} value={value} startFx onChange={(v) => onChange(v === '#[]' ? '' : v)} />
      )}
    </>
  )
}

// The Connector configuration of a connector component: the global elements of the file of its type, + opens the Create
// dialog of that type and the pencil opens the form of the chosen one, both right here
function ConnectorConfig({ item, onPatch }) {
  const { state, designOf, setGlobals, log } = useStudio()
  const cfg = item.config ?? {}
  const text = state.project.files[state.active] ?? ''
  const { element, ref } = configOf(item)
  const gtype = typeForElement(element)
  const rows = globalsOf(text)
  // the configuration can be in any Mule file of the project, such as global.xml
  const everywhere = Object.entries(state.project.files)
    .filter(([path]) => /^src\/main\/mule\/.+\.xml$/.test(path))
    .flatMap(([, content]) => globalsOf(content))
  const mine = [...new Set(everywhere.filter((g) => g.key && gtype && g.el?.name === gtype.element).map((g) => g.key))]
  const wanted = cfg.configRef || ref
  const pick = mine.includes(wanted) ? wanted : ''
  const [dialog, setDialog] = useState(null)
  const prefixes = gtype ? [prefixOf(gtype.element)].filter(Boolean) : []
  const idx = rows.findIndex((g) => g.key === pick)
  const submit = (d, values) => {
    try {
      const xml = d.edit ? editGlobal(gtype, rawGlobal(text, idx), values) : gtype.build(values)
      const written = d.edit ? replaceGlobal(text, idx, xml, prefixes) : insertGlobal(text, xml, prefixes)
      setGlobals(state.active, written, designOf(state.active).design)
      log('INFO', `${d.edit ? 'Updated' : 'Created'} global element ${gtype.element} "${values.name}" in ${state.active}.`)
      // the XML already has the usual name; another one is written on the component
      if (values.name !== wanted) onPatch({ configRef: values.name }, written)
      setDialog(null)
    } catch (e) {
      log('ERROR', e.message)
    }
  }
  return (
    <>
      <div className="st-pp-group">Basic Settings</div>
      <div className="st-pp-box st-pp-conn">
        <div className="st-pp-row">
          <label htmlFor="st-f-conn">Connector configuration:</label>
          <div className="st-pp-ctl">
            <span className="st-pp-sel">
              <select id="st-f-conn" value={pick} onChange={(e) => onPatch({ configRef: e.target.value })}>
                <option value="">{mine.length ? 'Select a configuration' : 'No configuration yet'}</option>
                {mine.map((key) => (
                  <option key={key} value={key}>{key}</option>
                ))}
              </select>
              <span className="st-chev" aria-hidden="true">
                <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.500l3 3 3-3" fill="none" stroke="#fff" strokeWidth="1.600" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </span>
            </span>
            <button type="button" className="st-pp-ico" title="Create a global configuration" aria-label="Add configuration" disabled={!gtype} onClick={() => setDialog({ edit: false })}>+</button>
            <button type="button" className="st-pp-ico" title="Edit the configuration" aria-label="Edit configuration" disabled={idx < 0 || !gtype} onClick={() => setDialog({ edit: true })}>✎</button>
          </div>
          {!pick && <div className="st-pp-help">The global element "{wanted}" does not exist yet. Click + to create it.</div>}
        </div>
      </div>
      {dialog && gtype && (
        <FormDialog
          type={gtype}
          initial={dialog.edit ? gtype.read(rows[idx].el) : mine.includes(wanted) ? null : { name: wanted }}
          names={rows.filter((_, i) => !(dialog.edit && i === idx)).map((g) => g.key)}
          onClose={() => setDialog(null)}
          onOk={(v) => submit(dialog, v)}
        />
      )}
    </>
  )
}

// The error handling of a flow (or the content of a global error handler): use a shared handler by reference, or add
// On Error scopes of its own. A flow has one or the other.
function ErrorHandling({ flow, onPatch }) {
  const { state, designOf, setDesign, select } = useStudio()
  const shared = flow.kind === 'flow'
  const names = Object.entries(state.project.files)
    .filter(([path]) => /^src\/main\/mule\/.+\.xml$/.test(path))
    .flatMap(([, text]) => [...text.matchAll(/<error-handler\b[^>]*?\sname="([^"]+)"/g)].map((m) => m[1]))
  const own = flow.errorHandlers ?? []
  const ref = flow.handlerRef ?? ''
  const add = (type) => {
    const node = createNode(type)
    const design = designOf(state.active).design
    setDesign(state.active, insertNode(design, `${flow.id}:errorHandlers`, own.length, node))
    select(node.id, flow.id)
  }
  return (
    <>
      <div className="st-pp-group">Error handling</div>
      <div className="st-pp-box">
        {shared && (
          <div className="st-pp-row">
            <label htmlFor="st-f-ehref">Error handler reference:</label>
            <div className="st-pp-ctl">
              <span className="st-pp-sel">
                <select id="st-f-ehref" value={ref} disabled={own.length > 0} onChange={(e) => onPatch({ handlerRef: e.target.value })}>
                  <option value="">(none)</option>
                  {[...new Set([...names, ...(ref ? [ref] : [])])].map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
                <span className="st-chev" aria-hidden="true">
                  <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.500l3 3 3-3" fill="none" stroke="#fff" strokeWidth="1.600" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </span>
              </span>
            </div>
            <div className="st-pp-help">
              {own.length > 0
                ? 'This flow has its own On Error scopes. Delete them to use a shared error handler instead.'
                : names.length
                  ? 'With (none), the flow uses the default error handler of the application.'
                  : 'There is no global error handler in the project yet.'}
            </div>
          </div>
        )}
        <div className="st-pp-row">
          <label>Add a handler:</label>
          <div className="st-pp-ctl">
            <button type="button" className="st-vbtn st-pp-add" disabled={Boolean(ref)} onClick={() => add('on-error-continue')}>+ On Error Continue</button>
            <button type="button" className="st-vbtn st-pp-add" disabled={Boolean(ref)} onClick={() => add('on-error-propagate')}>+ On Error Propagate</button>
          </div>
        </div>
      </div>
    </>
  )
}

function ErrorMapping() {
  const [rows, setRows] = useState([])
  const set = (i, k, val) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: val } : r)))
  return (
    <div>
      <table className="st-pv-table">
        <thead>
          <tr><th>Source</th><th>Target</th><th style={{ width: 28 }} /></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td><input value={r.source} placeholder="ANY" onChange={(e) => set(i, 'source', e.target.value)} /></td>
              <td><input value={r.target} placeholder="APP:CUSTOM" onChange={(e) => set(i, 'target', e.target.value)} /></td>
              <td><button className="st-vbtn" title="Delete" onClick={() => setRows(rows.filter((_, j) => j !== i))}>x</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="st-vbtn st-pp-add" onClick={() => setRows([...rows, { source: '', target: '' }])}>+ Add</button>
    </div>
  )
}

function IoPanel() {
  const [tab, setTab] = useState('Input')
  const [open, setOpen] = useState({ msg: true, payload: true, attrs: true, vars: false })
  const tog = (k) => setOpen({ ...open, [k]: !open[k] })
  const Row = ({ k, depth, label, type }) => (
    <div className="st-io-row" style={{ paddingLeft: 4 + depth * 14 }} onClick={k ? () => tog(k) : undefined}>
      <span className="st-io-tri">{k ? (open[k] ? '▾' : '▸') : ''}</span>
      <span>{label}</span>
      {type && <span className="st-io-type"> : {type}</span>}
    </div>
  )
  return (
    <div className="st-io">
      <div className="st-io-tabs" role="tablist">
        {['Input', 'Output'].map((t) => (
          <button key={t} role="tab" aria-selected={t === tab} data-on={t === tab} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>
      <input className="st-io-filter" placeholder="type filter text" aria-label="Filter metadata" />
      <div className="st-io-tree">
        <Row k="msg" depth={0} label="Mule Message" />
        {open.msg && (
          <>
            <Row k="payload" depth={1} label="Payload" />
            {open.payload && <Row depth={2} label="String" type="String" />}
            <Row k="attrs" depth={1} label="Attributes" />
            {open.attrs && <Row depth={2} label="HttpRequestAttributes" type="Object" />}
            <Row k="vars" depth={1} label="Variables" />
          </>
        )}
      </div>
      <a className="st-io-refresh" href="#refresh" onClick={(e) => e.preventDefault()}>Refresh Metadata</a>
    </div>
  )
}

const LISTENER_PAGES = ['MIME Type', 'Redelivery', 'Responses', 'Advanced']
const F = (key, label, type = 'text', extra = {}) => ({ key, label, type, required: false, ...extra })
const TRUE_FALSE = ['true', 'false']
const MIME = ['(auto)', 'application/json', 'application/xml', 'application/csv', 'text/plain', 'application/java']

// The extra pages of the HTTP Listener, as in Studio: MIME Type, Redelivery, Responses (Body, Headers, Status code, Reason phrase, Error response), Advanced
function ListenerPage({ page, cfg, onPatch }) {
  const fld = (f) => <Field key={f.key} field={f} value={cfg[f.key] ?? f.default} onChange={(val) => onPatch({ [f.key]: val })} />
  if (page === 'MIME Type')
    return (
      <>
        <div className="st-pp-group">MIME Type</div>
        <div className="st-pp-box">
          {fld(F('mimeType', 'Output MIME type', 'select', { options: MIME, default: '(auto)' }))}
          {fld(F('encoding', 'Encoding', 'text'))}
        </div>
      </>
    )
  if (page === 'Redelivery')
    return (
      <>
        <div className="st-pp-group">Redelivery</div>
        <div className="st-pp-box">
          {fld(F('redeliveryMax', 'Max redelivery count', 'number'))}
          {fld(F('redeliveryUseSecureHash', 'Use secure hash', 'select', { options: TRUE_FALSE, default: 'true' }))}
          {fld(F('redeliveryIdExpression', 'Id expression', 'expression'))}
        </div>
      </>
    )
  if (page === 'Advanced')
    return (
      <>
        <div className="st-pp-group">Advanced</div>
        <div className="st-pp-box">
          {fld(F('parseRequest', 'Parse request', 'select', { options: TRUE_FALSE, default: 'true' }))}
          {fld(F('readTimeout', 'Read timeout (ms)', 'number'))}
        </div>
      </>
    )
  const headers = readRows(cfg.responseHeaders)
  const eheaders = readRows(cfg.errorResponseHeaders)
  return (
    <>
      <div className="st-pp-group">Response</div>
      <div className="st-pp-box">
        {fld(F('responseBody', 'Body', 'expression', { default: '#[payload]' }))}
        <KvTable title="Headers" rows={headers} onChange={(r) => onPatch({ responseHeaders: JSON.stringify(r) })} />
        {fld(F('responseStatusCode', 'Status code', 'expression'))}
        {fld(F('responseReasonPhrase', 'Reason phrase', 'expression'))}
      </div>
      <div className="st-pp-group">Error Response</div>
      <div className="st-pp-box">
        {fld(F('errorResponseBody', 'Body', 'expression', { default: '#[payload]' }))}
        <KvTable title="Headers" rows={eheaders} onChange={(r) => onPatch({ errorResponseHeaders: JSON.stringify(r) })} />
        {fld(F('errorResponseStatusCode', 'Status code', 'expression', { default: '500' }))}
        {fld(F('errorResponseReasonPhrase', 'Reason phrase', 'expression'))}
      </div>
    </>
  )
}

function Editor({ item, def, isFlow, onPatch }) {
  const [tab, setTab] = useState('General')
  const [io, setIo] = useState(() => window.innerWidth >= 1400)
  const [doc, setDoc] = useState('')
  const cfg = isFlow ? item : item.config ?? {}
  const fields = (def?.fields ?? []).filter((f) => !f.show || f.show(cfg))
  const split = fields.length > 8 || fields.some((f) => f.advanced)
  const general = split ? fields.filter((f, i) => (f.advanced === undefined ? i < 8 : !f.advanced)) : fields
  const advanced = split ? fields.filter((f) => !general.includes(f)) : []
  const canFail = !isFlow && def?.kind === 'processor' && HEAVY.includes(def.group)
  const isListener = !isFlow && item.type === 'http-listener'
  const pages = ['General', ...(isListener ? LISTENER_PAGES : advanced.length ? ['Advanced'] : []), ...(canFail ? ['Error Mapping'] : []), 'Metadata', 'Notes', 'Help']
  const current = pages.includes(tab) ? tab : 'General'
  const nameKey = isFlow ? 'name' : 'displayName'
  const nameValue = isFlow ? item.name : (cfg.displayName ?? def?.label ?? '')
  const group = item.type === 'logger' ? 'Generic' : 'General'
  const missing = fields.find((f) => isRequired(f) && isEmpty(cfg[f.key]))
  const renderFields = (list) =>
    list.map((f) =>
      f.key === 'inputParameters' ? (
        <ParamsTable key={f.key} field={f} value={cfg[f.key]} onChange={(val) => onPatch({ [f.key]: val })} />
      ) : (
        <Field key={f.key} field={f} value={cfg[f.key]} onChange={(val) => onPatch({ [f.key]: val })} />
      ),
    )
  return (
    <div className={`st-pp${io ? '' : ' st-pp-noio'}`}>
      <div className="st-pp-pages" role="tablist" aria-orientation="vertical">
        {pages.map((t) => (
          <button key={t} role="tab" aria-selected={t === current} data-on={t === current} onClick={() => setTab(t)}>{t}</button>
        ))}
        <button type="button" className="st-pp-iotoggle" aria-pressed={io} title="Show or hide the Input and Output metadata" onClick={() => setIo(!io)}>
          {io ? 'Hide metadata' : 'Show metadata'}
        </button>
      </div>
      <div className="st-pp-body">
        {current === 'General' && (
          <>
            <div className="st-pp-status">
              <StatusIcon ok={!missing} />
              <span>{missing ? `The field ${missing.label} of ${def.label} is required` : 'There are no errors.'}</span>
            </div>
            {def?.kind !== 'route' && (
              <div className="st-pp-name">
                <label htmlFor="st-f-display">Display Name:</label>
                <input id="st-f-display" value={nameValue} onChange={(e) => onPatch({ [nameKey]: e.target.value })} />
              </div>
            )}
            {isFlow && item.kind === 'flow' && (
              <div className="st-pp-name">
                <label htmlFor="st-f-flowmax">Max Concurrency:</label>
                <input id="st-f-flowmax" value={item.maxConcurrency ?? ''} onChange={(e) => onPatch({ maxConcurrency: e.target.value })} />
              </div>
            )}
            {isFlow && item.kind !== 'error-handler' && (
              <div className="st-pp-name">
                <label>Initial State:</label>
                <input value="started" disabled readOnly />
              </div>
            )}
            {isFlow && item.kind !== 'sub-flow' && <ErrorHandling flow={item} onPatch={onPatch} />}
            {!isFlow && def?.kind !== 'route' && configOf(item) && <ConnectorConfig item={item} onPatch={onPatch} />}
            {!isFlow && general.length > 0 && (
              <>
                <div className="st-pp-group">{group}</div>
                <div className="st-pp-box">{renderFields(general)}</div>
              </>
            )}
          </>
        )}
        {isListener && LISTENER_PAGES.includes(current) && <ListenerPage page={current} cfg={cfg} onPatch={onPatch} />}
        {current === 'Advanced' && advanced.length > 0 && <div className="st-pp-box">{renderFields(advanced)}</div>}
        {current === 'Error Mapping' && <ErrorMapping />}
        {current === 'Metadata' && <div className="st-pp-text">Metadata is not resolved in this replica</div>}
        {current === 'Notes' && (
          <textarea className="st-pp-notes" aria-label="Notes" placeholder="Notes about this component" value={cfg.notes ?? ''} onChange={(e) => onPatch({ notes: e.target.value })} />
        )}
        {current === 'Help' && (
          <>
            <div className="st-pp-text">Help for this component is in the MuleSoft documentation.</div>
            <label className="st-pp-doclabel" htmlFor="st-f-doc">Description (doc:description)</label>
            <textarea id="st-f-doc" className="st-pp-notes" rows={3} value={doc} onChange={(e) => setDoc(e.target.value)} />
          </>
        )}
      </div>
      {io && <IoPanel />}
    </div>
  )
}

export default function PropertiesView() {
  const { state, setDesign } = useStudio()
  const sel = useSelectedItem()
  if (!sel)
    return (
      <div className="st-pp-empty">
        <svg width="56" height="56" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="none" stroke="currentColor" strokeWidth="1.600" strokeLinejoin="round"
            d="M10.300 3h3.400l.5 2.300 1.600.9 2.200-.8 1.700 2.900-1.700 1.600v1.800l1.700 1.600-1.700 2.900-2.200-.8-1.600.9-.5 2.300h-3.400l-.5-2.300-1.600-.9-2.200.8-1.700-2.900L6.200 13v-1.800L4.500 9.600l1.700-2.900 2.200.8 1.600-.9z"
          />
          <circle cx="12" cy="12" r="2.800" fill="none" stroke="currentColor" strokeWidth="1.600" />
        </svg>
        <div>Select a Mule message processor to edit its properties</div>
      </div>
    )
  const { design, item, isFlow, def } = sel
  const patch = (p, base) => setDesign(state.active, updateConfig(design, item.id, p), base)
  if (!isFlow && item.type === 'transform') return <TransformEditor key={item.id} item={item} onPatch={patch} />
  return <Editor key={item.id} item={item} def={def} isFlow={isFlow} onPatch={patch} />
}
