// The frame parts of the SAP GUI screen (SapGui.jsx): the standard toolbar buttons and the SM59 screens.
import { useState } from 'react'
import { createDestination, deleteDestination, testDestination } from '../../lab/platform-sap.js'
import { Btn, Table } from './parts.jsx'

const ICONS = {
  enter: ['#2b7d2b', <path key="p" d="M5 12.5l4.5 4.5L19 7" />],
  save: ['#3f5f8a', <path key="p" d="M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6" />],
  back: ['#2b7d2b', <path key="p" d="M11 6l-6 6 6 6M5 12h14" />],
  exit: ['#c98a00', <path key="p" d="M6 11l6-6 6 6M12 5v14" />],
  cancel: ['#bb0000', <path key="p" d="M6 6l12 12M18 6L6 18" />],
}

export function ToolIcon({ name, label, onClick, type = 'button', disabled }) {
  const [color, path] = ICONS[name]
  return (
    <button type={type} className="sg-icon-btn" onClick={onClick} disabled={disabled} title={label} aria-label={label}>
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke={color} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {path}
      </svg>
    </button>
  )
}

// SM59: the connection types as folders, as the real tree shows them
const FOLDERS = [
  ['3', 'ABAP Connections'],
  ['H', 'HTTP Connections to External Server'],
  ['G', 'HTTP Connections to ABAP System'],
  ['I', 'Internal Connections'],
  ['L', 'Logical Connections'],
  ['T', 'TCP/IP Connections'],
]
const TABS = ['Technical Settings', 'Logon & Security', 'Unicode', 'Special Options']
const ACTIVATION = ['Start on Application Server', 'Start on Explicit Host', 'Start on Front-End Work Station', 'Registered Server Program']
const NEW = { name: '', text: '', programId: '', gwhost: '', gwserv: '' }

// one screen row: label left, field right
function Row({ label, value, onChange, required, short }) {
  return (
    <label className="sg-line">
      <span>{label}</span>
      <input
        className={`sg-input${short ? ' sg-short' : ''}`}
        value={value}
        readOnly={!onChange}
        onChange={onChange && ((e) => onChange(e.target.value))}
        required={required}
        spellCheck="false"
        autoComplete="off"
      />
    </label>
  )
}

function Destination({ d, set, tab, setTab }) {
  const tcp = d.type === 'T'
  return (
    <>
      <div className="sg-head-fields">
        <Row label="RFC Destination" value={d.name} onChange={set && ((v) => set('name', v.toUpperCase()))} />
        <label className="sg-line">
          <span>Connection Type</span>
          <span className="sg-pair">
            <input className="sg-input sg-code" value={d.type} readOnly aria-label="Connection type key" />
            <span>{tcp ? 'TCP/IP Connection' : 'ABAP Connection'}</span>
          </span>
        </label>
        <fieldset className="sg-group-box">
          <legend>Description</legend>
          <Row label="Description 1" value={d.text ?? ''} onChange={set && ((v) => set('text', v))} />
        </fieldset>
      </div>
      <div className="sg-tabstrip" role="tablist">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      <div className="sg-tabpage">
        {tab !== 'Technical Settings' ? (
          <p className="sg-hint">This lab does not use the settings of this tab.</p>
        ) : tcp ? (
          <>
            <fieldset className="sg-group-box">
              <legend>Activation Type</legend>
              <div className="sg-radios">
                {ACTIVATION.map((a) => (
                  <label key={a}>
                    <input type="radio" checked={a === 'Registered Server Program'} disabled={a !== 'Registered Server Program'} readOnly />
                    {a}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="sg-group-box">
              <legend>Registered Server Program</legend>
              <Row label="Program ID" value={d.programId ?? ''} onChange={set && ((v) => set('programId', v))} />
            </fieldset>
            <fieldset className="sg-group-box">
              <legend>Gateway Options</legend>
              <Row label="Gateway Host" value={d.gwhost ?? ''} onChange={set && ((v) => set('gwhost', v))} />
              <Row label="Gateway service" value={d.gwserv ?? ''} onChange={set && ((v) => set('gwserv', v))} short />
            </fieldset>
          </>
        ) : (
          <fieldset className="sg-group-box">
            <legend>Target System Settings</legend>
            <Row label="Target Host" value={d.host ?? ''} />
          </fieldset>
        )}
      </div>
    </>
  )
}

export function Sm59({ y, act, msg }) {
  const [open, setOpen] = useState({ 3: true, T: true })
  const [sel, setSel] = useState('')
  const [shown, setShown] = useState('') // the destination on screen; '' while the tree is
  const [draft, setDraft] = useState(null) // a destination being created
  const [tab, setTab] = useState(TABS[0])
  const [test, setTest] = useState(null)
  const d = y.dests.find((x) => x.name === shown)

  const show = (name) => (setSel(name), setShown(name), setDraft(null), setTest(null), setTab(TABS[0]))
  const create = () => (setDraft({ ...NEW }), setShown(''), setTest(null), setTab(TABS[0]))
  const leave = () => (test ? setTest(null) : (setShown(''), setDraft(null)))

  function save(e) {
    e.preventDefault()
    const r = act((s) => createDestination(s, draft))
    msg(r.ok ? 'S' : 'E', r.text)
    if (r.ok) show(draft.name.trim().toUpperCase())
  }

  if (draft)
    return (
      <form className="sg-screen" onSubmit={save}>
        <div className="sg-actions">
          <Btn type="submit" data-save>
            Save
          </Btn>
          <Btn onClick={leave} data-back data-cancel>
            Cancel
          </Btn>
        </div>
        <Destination d={{ ...draft, type: 'T' }} set={(k, v) => setDraft({ ...draft, [k]: v })} tab={tab} setTab={setTab} />
      </form>
    )

  if (d)
    return (
      <div className="sg-screen">
        <div className="sg-actions">
          <Btn onClick={() => setTest(act((s) => testDestination(s, d.name)))}>Connection Test</Btn>
          {d.type === 'T' && (
            <Btn
              onClick={() => {
                const r = act((s) => deleteDestination(s, d.name))
                msg(r.ok ? 'S' : 'E', r.text)
                if (r.ok) setShown('')
              }}
            >
              Delete
            </Btn>
          )}
          <Btn onClick={leave} data-back data-cancel>
            Back
          </Btn>
        </div>
        {test ? (
          <div className={`sg-result ${test.ok ? 'sg-ok' : 'sg-err'}`}>
            <h3>Connection Test {d.name}</h3>
            <b>{test.text}</b>
            {test.rows && (
              <Table
                heads={['Action', 'Result']}
                rows={test.rows.map(([a, b]) => (
                  <tr key={a}>
                    <td>{a}</td>
                    <td>{b}</td>
                  </tr>
                ))}
              />
            )}
          </div>
        ) : (
          <Destination d={d} tab={tab} setTab={setTab} />
        )}
      </div>
    )

  return (
    <div className="sg-screen">
      <div className="sg-actions">
        <Btn onClick={create}>Create</Btn>
        <Btn disabled={!sel} onClick={() => show(sel)}>
          Display
        </Btn>
      </div>
      <div className="sg-grid-tree" role="tree" aria-label="RFC connections">
        <div className="sg-grid-head">
          <span>RFC Connections</span>
          <span>Comment</span>
        </div>
        {FOLDERS.map(([type, label]) => {
          const list = y.dests.filter((x) => x.type === type)
          return (
            <div key={type}>
              <button type="button" className="sg-grid-row sg-folder" aria-expanded={Boolean(open[type])} onClick={() => setOpen({ ...open, [type]: !open[type] })}>
                <span>
                  <i aria-hidden="true">{open[type] ? '▾' : '▸'}</i>
                  <b className="sg-folder-icon" aria-hidden="true" />
                  {label}
                </span>
                <span />
              </button>
              {open[type] &&
                list.map((x) => (
                  <button key={x.name} type="button" className={`sg-grid-row sg-leaf${x.name === sel ? ' on' : ''}`} onClick={() => show(x.name)}>
                    <span>{x.name}</span>
                    <span>{x.text}</span>
                  </button>
                ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}
