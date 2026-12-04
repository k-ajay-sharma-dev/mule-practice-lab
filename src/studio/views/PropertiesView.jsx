import { useState } from 'react'
import { COMPONENTS } from '../../flow/catalog.js'
import { findItem, updateConfig } from '../../flow/model.js'
import { useStudio } from '../store.js'
import { ComponentIcon } from '../icons/StudioIcons.jsx'
import { isRequired } from './ProblemsView.jsx'
import { globalsOf } from '../editor/xml-tools.js'
import TransformEditor from './TransformEditor.jsx'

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

function DwButton() {
  return (
    <button type="button" className="st-dwbtn" title="Open the DataWeave editor" tabIndex={-1}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="7" fill="#f0832a" />
        <path d="M4.500 5.500l3 5 1-2M11.500 5.500l-3 5" fill="none" stroke="#fff" strokeWidth="1.400" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  )
}

function Expr({ value }) {
  const s = String(value ?? '')
  const m = /^#\[(.*)\]$/s.exec(s.trim())
  if (!m) return <span className="st-ex-plain">{s}</span>
  return (
    <>
      <span className="st-ex-plain">#[ </span>
      <span className="st-ex-code">{m[1].trim()}</span>
      <span className="st-ex-plain"> ]</span>
    </>
  )
}

function Field({ field, value, onChange }) {
  const v = value ?? ''
  const [fx, setFx] = useState(field.type === 'expression' || String(v).startsWith('#['))
  const id = `st-f-${field.key}`
  let input
  let isExpr = false
  if (field.type === 'select')
    input = (
      <span className="st-pp-sel">
        <select id={id} value={v} onChange={(e) => onChange(e.target.value)}>
          {field.options.map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
        <span className="st-chev" aria-hidden="true">
          <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.500l3 3 3-3" fill="none" stroke="#fff" strokeWidth="1.600" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </span>
      </span>
    )
  else if (field.type === 'textarea')
    input = <textarea id={id} rows={3} value={v} onChange={(e) => onChange(e.target.value)} />
  else if (field.type === 'number')
    input = <input id={id} type="number" value={v} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
  else {
    isExpr = field.type === 'expression' || field.type === 'text'
    input = (
      <span className="st-tbox">
        {isExpr && fx && <span className="st-tbox-view" aria-hidden="true"><Expr value={v} /></span>}
        <input id={id} type="text" className={isExpr && fx ? 'st-ex-in' : ''} value={v} onChange={(e) => onChange(e.target.value)} />
      </span>
    )
  }
  return (
    <div className="st-pp-row">
      <label htmlFor={id}>{field.label}:</label>
      <div className="st-pp-ctl">
        {isExpr && (
          <button type="button" className="st-fxbtn" data-on={fx} title="Use an expression" onClick={() => setFx(!fx)}>
            fx
          </button>
        )}
        {input}
        {isExpr && fx && <DwButton />}
      </div>
      {field.help && <div className="st-pp-help">{field.help}</div>}
    </div>
  )
}

// The Connector configuration of a connector component: the global elements of the file, with + (create one) and edit, both in the Global Elements tab
function ConnectorConfig({ type }) {
  const { state, setView } = useStudio()
  const names = globalsOf(state.project.files[state.active] ?? '')
    .map((g) => g.key)
    .filter(Boolean)
  const word = String(type).split(/[-_]/)[0].toLowerCase()
  const [pick, setPick] = useState(() => names.find((n) => n.toLowerCase().includes(word)) ?? '')
  const toGlobals = () => setView(state.active, 'global')
  return (
    <>
      <div className="st-pp-group">Basic Settings</div>
      <div className="st-pp-box st-pp-conn">
        <div className="st-pp-row">
          <label htmlFor="st-f-conn">Connector configuration:</label>
          <div className="st-pp-ctl">
            <span className="st-pp-sel">
              <select id="st-f-conn" value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">{names.length ? 'Select a configuration' : 'No configuration yet'}</option>
                {names.map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
              <span className="st-chev" aria-hidden="true">
                <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.500l3 3 3-3" fill="none" stroke="#fff" strokeWidth="1.600" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </span>
            </span>
            <button type="button" className="st-pp-ico" title="Add a global configuration (Global Elements)" aria-label="Add configuration" onClick={toGlobals}>+</button>
            <button type="button" className="st-pp-ico" title="Edit the configuration (Global Elements)" aria-label="Edit configuration" onClick={toGlobals} disabled={!pick}>✎</button>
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

function Editor({ item, def, isFlow, onPatch }) {
  const [tab, setTab] = useState('General')
  const [io, setIo] = useState(() => window.innerWidth >= 1400)
  const [doc, setDoc] = useState('')
  const cfg = isFlow ? item : item.config ?? {}
  const fields = def?.fields ?? []
  const split = fields.length > 8 || fields.some((f) => f.advanced)
  const general = split ? fields.filter((f, i) => (f.advanced === undefined ? i < 8 : !f.advanced)) : fields
  const advanced = split ? fields.filter((f) => !general.includes(f)) : []
  const canFail = !isFlow && def?.kind === 'processor' && HEAVY.includes(def.group)
  const pages = ['General', ...(advanced.length ? ['Advanced'] : []), ...(canFail ? ['Error Mapping'] : []), 'Metadata', 'Notes', 'Help']
  const current = pages.includes(tab) ? tab : 'General'
  const nameKey = isFlow ? 'name' : 'displayName'
  const nameValue = isFlow ? item.name : (cfg.displayName ?? def?.label ?? '')
  const group = item.type === 'logger' ? 'Generic' : 'General'
  const missing = fields.find((f) => isRequired(f) && isEmpty(cfg[f.key]))
  const renderFields = (list) =>
    list.map((f) => <Field key={f.key} field={f} value={cfg[f.key]} onChange={(val) => onPatch({ [f.key]: val })} />)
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
            <div className="st-pp-name">
              <label htmlFor="st-f-display">Display Name:</label>
              <input id="st-f-display" value={nameValue} onChange={(e) => onPatch({ [nameKey]: e.target.value })} />
            </div>
            {isFlow && (
              <div className="st-pp-name">
                <label>Initial State:</label>
                <input value="started" disabled readOnly />
              </div>
            )}
            {!isFlow && (HEAVY.includes(def?.group) || /^http/.test(item.type)) && <ConnectorConfig type={item.type} />}
            {!isFlow && general.length > 0 && (
              <>
                <div className="st-pp-group">{group}</div>
                <div className="st-pp-box">{renderFields(general)}</div>
              </>
            )}
          </>
        )}
        {current === 'Advanced' && <div className="st-pp-box">{renderFields(advanced)}</div>}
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
  const patch = (p) => setDesign(state.active, updateConfig(design, item.id, p))
  if (!isFlow && item.type === 'transform') return <TransformEditor key={item.id} item={item} onPatch={patch} />
  return <Editor key={item.id} item={item} def={def} isFlow={isFlow} onPatch={patch} />
}
