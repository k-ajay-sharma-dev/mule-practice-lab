// The "Global Elements" tab: a table of the global configuration elements of one Mule file, with Create, Edit and Delete.
// The file text is the source of truth: every change is an edit of the text, written with setFile.
import { useMemo, useState } from 'react'
import { useStudio } from '../store.js'
import { UiIcon } from '../icons/StudioIcons.jsx'
import { ChooseTypeDialog, ConfirmDialog, FormDialog, RawDialog } from './GlobalDialogs.jsx'
import { editGlobal, prefixOf, typeOfElement } from './global-types.js'
import { deleteGlobal, globalsOf, insertGlobal, rawGlobal, replaceGlobal, sliceOf } from './xml-tools.js'
import './xml.css'

export default function GlobalElements({ path }) {
  const { state, setFile, log, designOf } = useStudio()
  const text = state.project.files[path] ?? ''
  // the flows of this file (not the sub flows): the Flow Name of API Autodiscovery is picked from them
  // designOf caches the parse by file text, so this is cheap on every render and follows each edit of the file
  const flowNames = (designOf(path).design?.flows ?? []).filter((f) => f.kind === 'flow').map((f) => f.name)
  const rows = useMemo(() => globalsOf(text), [text])
  const [sel, setSel] = useState(-1)
  const [dialog, setDialog] = useState(null) // { kind: 'choose' | 'form' | 'raw' | 'delete', ... }
  const selected = rows[sel] ?? null

  const write = (next, message) => {
    setFile(path, next)
    log('INFO', message)
  }
  const prefixes = (type) => [prefixOf(type.element)].filter(Boolean)
  const namesExcept = (index) => rows.filter((_, i) => i !== index).map((r) => r.key)

  const create = (type) => setDialog({ kind: 'form', type, initial: null, index: -1 })
  const edit = () => {
    if (!selected) return
    const type = typeOfElement(selected.el)
    if (type && selected.el) setDialog({ kind: 'form', type, initial: type.read(selected.el), index: sel })
    else setDialog({ kind: 'raw', index: sel, xml: sliceOf(text, sel) })
  }
  const remove = () => selected && setDialog({ kind: 'delete', index: sel })

  const done = () => setDialog(null)
  const submitForm = (d, values) => {
    try {
      const xml = d.index < 0 ? d.type.build(values) : editGlobal(d.type, rawGlobal(text, d.index), values)
      if (d.index < 0) {
        write(insertGlobal(text, xml, prefixes(d.type)), `Created global element ${d.type.element} "${values.name ?? values.file ?? ''}" in ${path}.`)
        setSel(rows.length)
      } else {
        write(replaceGlobal(text, d.index, xml, prefixes(d.type)), `Updated global element ${d.type.element} in ${path}.`)
      }
      done()
    } catch (e) {
      log('ERROR', e.message)
      setDialog((cur) => (cur ? { ...cur, error: e.message } : cur))
    }
  }
  const submitRaw = (d, xml) => {
    try {
      write(replaceGlobal(text, d.index, xml), `Updated global element in ${path}.`)
      done()
    } catch (e) {
      log('ERROR', e.message)
      setDialog((cur) => (cur ? { ...cur, error: e.message } : cur))
    }
  }
  const confirmDelete = (d) => {
    write(deleteGlobal(text, d.index), `Deleted global element ${rows[d.index]?.name ?? ''} from ${path}.`)
    setSel(-1)
    done()
  }

  const onKey = (e) => {
    if (e.key === 'Delete') remove()
    else if (e.key === 'Enter') edit()
    else if (e.key === 'ArrowDown') setSel((i) => Math.min(rows.length - 1, i + 1))
    else if (e.key === 'ArrowUp') setSel((i) => Math.max(0, i - 1))
    else return
    e.preventDefault()
  }

  return (
    <div className="st-xml-globals">
      <div className="st-xml-banner">
        <UiIcon name="mule" size={18} />
        <span>Global Configuration Elements</span>
      </div>
      <div className="st-xml-globals-main">
        <div className="st-xml-table" tabIndex={0} onKeyDown={onKey} role="grid" aria-label="Global elements">
          <div className="st-xml-thead" role="row">
            <div role="columnheader">Type</div>
            <div role="columnheader">Name</div>
            <div role="columnheader">Description</div>
          </div>
          <div className="st-xml-tbody">
            {rows.map((r, i) => {
              const type = typeOfElement(r.el)
              return (
                <div
                  key={`${r.start}-${r.name}`}
                  role="row"
                  className={`st-xml-tr${i === sel ? ' is-selected' : ''}`}
                  onClick={() => setSel(i)}
                  onDoubleClick={() => {
                    setSel(i)
                    setDialog({ kind: type ? 'form' : 'raw', type, initial: type && r.el ? type.read(r.el) : null, index: i, xml: sliceOf(text, i) })
                  }}
                >
                  <div className="st-xml-cell">
                    <UiIcon name="settings" size={14} />
                    <span>{type ? type.label : r.name}</span>
                    <span className="st-xml-note">(Configuration)</span>
                  </div>
                  <div className="st-xml-cell">{r.key}</div>
                  <div className="st-xml-cell">{r.description}</div>
                </div>
              )
            })}
            {!rows.length && <div className="st-xml-empty">This file has no global elements. Click Create to add one.</div>}
          </div>
        </div>
        <div className="st-xml-buttons">
          <button type="button" className="st-xml-btn st-xml-btn-create" onClick={() => setDialog({ kind: 'choose' })}>
            Create
          </button>
          <button type="button" className="st-xml-btn" onClick={edit} disabled={!selected}>
            Edit
          </button>
          <button type="button" className="st-xml-btn" onClick={remove} disabled={!selected}>
            Delete
          </button>
        </div>
      </div>

      {dialog?.kind === 'choose' && <ChooseTypeDialog onClose={done} onChoose={create} />}
      {dialog?.kind === 'form' && (
        <FormDialog type={dialog.type} initial={dialog.initial} names={namesExcept(dialog.index)} flows={flowNames} submitError={dialog.error} onClose={done} onOk={(v) => submitForm(dialog, v)} />
      )}
      {dialog?.kind === 'raw' && <RawDialog xml={dialog.xml} submitError={dialog.error} onClose={done} onOk={(xml) => submitRaw(dialog, xml)} />}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title="Delete Global Element"
          message={`Delete ${rows[dialog.index]?.key || rows[dialog.index]?.name} from ${path.split('/').pop()}?`}
          onClose={done}
          onOk={() => confirmDelete(dialog)}
        />
      )}
    </div>
  )
}
