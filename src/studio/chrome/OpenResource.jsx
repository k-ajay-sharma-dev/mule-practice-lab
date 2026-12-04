// Navigate > Open Resource (Ctrl+Shift+R): type a part of a file name, pick a file of the project, Enter opens it.
import { useMemo, useState } from 'react'
import { useStudio } from '../store.js'
import { FileIcon } from '../icons/StudioIcons.jsx'

export default function OpenResource() {
  const { state, openFile, toggle } = useStudio()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const close = () => toggle('openResource')
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return Object.keys(state.project.files)
      .filter((p) => !p.startsWith('model-answer/') && words.every((w) => p.toLowerCase().includes(w)))
      .sort((a, b) => a.split('/').pop().localeCompare(b.split('/').pop()))
      .slice(0, 80)
  }, [q, state.project.files])
  const pick = (path) => {
    openFile(path)
    close()
  }
  return (
    <div className="st-or-back" onMouseDown={close}>
      <div className="st-or" role="dialog" aria-label="Open Resource" onMouseDown={(e) => e.stopPropagation()}>
        <div className="st-or-title">Open Resource</div>
        <input
          autoFocus
          placeholder="Type the name of a file"
          value={q}
          onChange={(e) => (setQ(e.target.value), setSel(0))}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close()
            else if (e.key === 'ArrowDown') setSel((i) => Math.min(list.length - 1, i + 1))
            else if (e.key === 'ArrowUp') setSel((i) => Math.max(0, i - 1))
            else if (e.key === 'Enter' && list[sel]) pick(list[sel])
            else return
            e.preventDefault()
            e.stopPropagation()
          }}
        />
        <ul role="listbox">
          {list.map((p, i) => (
            <li key={p} role="option" aria-selected={i === sel} className={i === sel ? 'st-on' : ''} onMouseEnter={() => setSel(i)} onClick={() => pick(p)}>
              <FileIcon path={p} kind="file" size={16} />
              <span className="st-or-name">{p.split('/').pop()}</span>
              <span className="st-or-path">{p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''}</span>
            </li>
          ))}
          {!list.length && <li className="st-none">No file matches.</li>}
        </ul>
        <div className="st-or-foot">{list.length} {list.length === 1 ? 'file' : 'files'}</div>
      </div>
    </div>
  )
}
