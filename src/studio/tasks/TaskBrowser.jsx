import { useEffect, useMemo, useRef, useState } from 'react'
import { loadProblem, problemsFor } from '../../data/problems.js'
import { statusOf, useProgress } from '../../store/progress.js'
import { useStudio } from '../store.js'
import '../chrome/chrome.css'
import './browser.css'

// The Open Build Task dialog: pick one of the flow problems and build the answer in Studio.

// Focus topics first. Each chip matches a problem when it has any of the tags of the chip.
const FOCUS = [
  { label: 'Queues', tags: ['queues', 'jms', 'anypoint-mq', 'activemq', 'vm', 'vm-queue', 'sqs', 'dlq', 'dead-letter', 'dead-letter-topic'] },
  { label: 'Kafka', tags: ['kafka'] },
  { label: 'Anypoint MQ', tags: ['anypoint-mq'] },
  { label: 'Azure', tags: ['azure', 'azure-blob', 'azure-file-share'] },
  { label: 'Blob', tags: ['azure-blob'] },
  { label: 'File', tags: ['file', 'file-listener', 'file-polling'] },
  { label: 'SFTP', tags: ['sftp', 'sftp-listener'] },
  { label: 'FTP', tags: ['ftp', 'ftp-listener', 'ftp-list'] },
  { label: 'SQL Server', tags: ['sql-server', 'sqlserver'] },
  { label: 'Oracle', tags: ['oracle'] },
  { label: 'Database', tags: ['database', 'db-listener'] },
  { label: 'Email', tags: ['email', 'smtp', 'imap', 'pop3'] },
  { label: 'Batch', tags: ['batch', 'batch-aggregator', 'batch-file'] },
  { label: 'Large files', tags: ['large-files', 'large-payload'] },
]
const MORE_TOPICS = 12
const LEVEL_ORDER = ['BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT']

const titleCase = (s) => s.charAt(0) + s.slice(1).toLowerCase()

function Mark({ status }) {
  if (status === 'solved') return <span className="st-tk-mark is-solved" title="Solved" aria-label="Solved">&#10003;</span>
  if (status && status !== 'not-started') return <span className="st-tk-mark is-started" title="Started" aria-label="Started">&#9679;</span>
  return <span className="st-tk-mark" title="Not solved" aria-label="Not solved">&#9675;</span>
}

// `curated`: ids of the tasks the workspace picks out; they show first, under the chip "Curated"
export default function TaskBrowser({ curated = null }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener('st-open-tasks', show)
    return () => window.removeEventListener('st-open-tasks', show)
  }, [])
  if (!open) return null
  return <Dialog onClose={() => setOpen(false)} curated={curated} />
}

function Dialog({ onClose, curated }) {
  const { startTask } = useStudio()
  const progress = useProgress()
  const all = useMemo(() => problemsFor('flows'), [])
  const [query, setQuery] = useState('')
  const [topic, setTopic] = useState(curated ? 'Curated' : null)
  const [level, setLevel] = useState('')
  const [unsolved, setUnsolved] = useState(false)
  const [sel, setSel] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const listRef = useRef(null)
  const inputRef = useRef(null)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    inputRef.current?.focus()
    return () => {
      alive.current = false
    }
  }, [])

  const levels = useMemo(() => {
    const seen = new Set(all.map((p) => p.level).filter(Boolean))
    const known = LEVEL_ORDER.filter((l) => seen.has(l))
    return [...known, ...[...seen].filter((l) => !LEVEL_ORDER.includes(l)).sort()]
  }, [all])

  const topics = useMemo(() => {
    const count = new Map()
    for (const p of all) for (const t of p.tags || []) count.set(t, (count.get(t) || 0) + 1)
    const focus = FOCUS.map((f) => ({ label: f.label, tags: f.tags.filter((t) => count.has(t)) })).filter((f) => f.tags.length)
    const used = new Set(focus.flatMap((f) => f.tags))
    const rest = [...count.entries()]
      .filter(([t]) => !used.has(t) && t !== 'myproject')
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, MORE_TOPICS)
      .map(([t]) => ({ label: t, tags: [t] }))
    const first = curated ? [{ label: 'Curated', ids: curated }] : []
    return [...first, ...focus, ...rest]
  }, [all, curated])

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const chip = topics.find((t) => t.label === topic)
    const list = all.filter((p) => {
      if (level && p.level !== level) return false
      if (unsolved && statusOf(progress[p.id]) === 'solved') return false
      if (chip?.ids) {
        if (!chip.ids.includes(p.id)) return false
      } else if (chip && !(p.tags || []).some((t) => chip.tags.includes(t))) return false
      if (q && !`${p.id} ${p.title} ${(p.tags || []).join(' ')}`.toLowerCase().includes(q)) return false
      return true
    })
    // the curated list keeps its own order: easy first
    return chip?.ids ? list.sort((a, b) => chip.ids.indexOf(a.id) - chip.ids.indexOf(b.id)) : list
  }, [all, topics, topic, level, unsolved, query, progress])

  const selId = rows.some((p) => p.id === sel) ? sel : rows[0]?.id ?? null
  const solvedCount = useMemo(() => all.filter((p) => statusOf(progress[p.id]) === 'solved').length, [all, progress])

  useEffect(() => {
    if (!selId) return
    listRef.current?.querySelector('.st-tk-row.is-sel')?.scrollIntoView({ block: 'nearest' })
  }, [selId])

  const start = async (id) => {
    if (!id || loading) return
    setLoading(true)
    setError('')
    try {
      const problem = await loadProblem(id)
      if (!alive.current) return
      if (!problem) throw new Error('This task was not found.')
      startTask(problem)
      onClose()
    } catch (e) {
      if (!alive.current) return
      setError(`The task could not be loaded. ${e?.message || ''}`.trim())
      setLoading(false)
    }
  }

  const move = (delta) => {
    if (!rows.length) return
    const at = rows.findIndex((p) => p.id === selId)
    const next = Math.min(rows.length - 1, Math.max(0, at + delta))
    setSel(rows[next].id)
  }

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      move(1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      move(-1)
    } else if (e.key === 'PageDown') {
      e.preventDefault()
      move(8)
    } else if (e.key === 'PageUp') {
      e.preventDefault()
      move(-8)
    } else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') {
      e.preventDefault()
      start(selId)
    }
  }

  const selected = rows.find((p) => p.id === selId)

  return (
    <div className="st-dialog-back" onMouseDown={onClose}>
      <div className="st-dialog st-tk" role="dialog" aria-label="Open Build Task" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <div className="st-dialog-title">Open Build Task</div>
        <div className="st-tk-head">
          <input
            ref={inputRef}
            className="st-tk-search"
            type="search"
            placeholder="Search tasks by title, id or tag"
            aria-label="Search tasks"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select className="st-tk-level" aria-label="Level" value={level} onChange={(e) => setLevel(e.target.value)}>
            <option value="">All levels</option>
            {levels.map((l) => (
              <option key={l} value={l}>
                {titleCase(l)}
              </option>
            ))}
          </select>
          <label className="st-tk-check">
            <input type="checkbox" checked={unsolved} onChange={(e) => setUnsolved(e.target.checked)} /> Not solved
          </label>
        </div>
        <div className="st-tk-chips" role="group" aria-label="Topics">
          {topics.map((t) => (
            <button
              key={t.label}
              type="button"
              className={`st-tk-chip${topic === t.label ? ' is-on' : ''}`}
              aria-pressed={topic === t.label}
              onClick={() => setTopic(topic === t.label ? null : t.label)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="st-tk-list" ref={listRef} role="listbox" aria-label="Build tasks">
          {rows.map((p) => {
            const on = p.id === selId
            return (
              <div
                key={p.id}
                role="option"
                aria-selected={on}
                className={`st-tk-row${on ? ' is-sel' : ''}`}
                onClick={() => setSel(p.id)}
                onDoubleClick={() => start(p.id)}
              >
                <Mark status={statusOf(progress[p.id])} />
                <span className="st-tk-main">
                  <span className="st-tk-title">{p.title}</span>
                  <span className="st-tk-tags">{(p.tags || []).slice(0, 6).join(', ')}</span>
                </span>
                <span className="st-tk-level-tag">{p.level ? titleCase(p.level) : ''}</span>
                <span className="st-tk-min">{p.estMinutes ? `${p.estMinutes} min` : ''}</span>
              </div>
            )
          })}
          {!rows.length && <div className="st-tk-empty">No task matches. Change the search or the filters.</div>}
        </div>
        <div className="st-tk-note" aria-live="polite">
          {loading ? 'Loading the task...' : error ? <span className="st-tk-error">{error}</span> : `${rows.length} of ${all.length} tasks. ${solvedCount} solved.`}
        </div>
        <div className="st-dialog-foot st-tk-foot">
          <button type="button" className="st-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="st-btn st-btn-default" disabled={!selected || loading} onClick={() => start(selId)}>
            Start
          </button>
        </div>
      </div>
    </div>
  )
}
