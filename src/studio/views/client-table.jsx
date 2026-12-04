// a key/value table with an enabled checkbox, add and remove. A row is { key, value, on } (on is true when missing)
export default function KeyValues({ label, rows, onChange, suggestions }) {
  const set = (i, patch) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const list = suggestions ? `st-cl-dl-${label.replace(/\W/g, '')}` : undefined
  return (
    <div className="st-cl-kv">
      <div className="st-cl-label">{label}{rows.length ? ` (${rows.filter((r) => r.on !== false && r.key.trim()).length})` : ''}</div>
      {list && <datalist id={list}>{suggestions.map((s) => <option key={s} value={s} />)}</datalist>}
      {rows.map((r, i) => (
        <div key={i} className={`st-cl-kvrow${r.on === false ? ' is-off' : ''}`}>
          <input type="checkbox" aria-label={`${label} enabled`} title="Send this row" checked={r.on !== false} onChange={(e) => set(i, { on: e.target.checked })} />
          <input aria-label={`${label} name`} placeholder="name" list={list} value={r.key} onChange={(e) => set(i, { key: e.target.value })} />
          <input aria-label={`${label} value`} placeholder="value" value={r.value} onChange={(e) => set(i, { value: e.target.value })} />
          <button type="button" title="Remove" aria-label="Remove" onClick={() => onChange(rows.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <button type="button" className="st-cl-add" onClick={() => onChange([...rows, { key: '', value: '', on: true }])}>+ Add</button>
    </div>
  )
}
