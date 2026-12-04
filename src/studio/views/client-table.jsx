// a small key/value table with add and remove
export default function KeyValues({ label, rows, onChange }) {
  const set = (i, patch) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  return (
    <div className="st-cl-kv">
      <div className="st-cl-label">{label}</div>
      {rows.map((r, i) => (
        <div key={i} className="st-cl-kvrow">
          <input aria-label={`${label} name`} placeholder="name" value={r.key} onChange={(e) => set(i, { key: e.target.value })} />
          <input aria-label={`${label} value`} placeholder="value" value={r.value} onChange={(e) => set(i, { value: e.target.value })} />
          <button type="button" title="Remove" aria-label="Remove" onClick={() => onChange(rows.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <button type="button" className="st-cl-add" onClick={() => onChange([...rows, { key: '', value: '' }])}>+ Add</button>
    </div>
  )
}
