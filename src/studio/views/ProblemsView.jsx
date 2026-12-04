import { useMemo } from 'react'
import { COMPONENTS } from '../../flow/catalog.js'
import { walk } from '../../flow/model.js'
import { isMuleFile, useStudio } from '../store.js'
import { UiIcon } from '../icons/StudioIcons.jsx'

// A field is required when the catalog says so, or when it has a default and is not marked optional.
export function isRequired(field) {
  if (field.required !== undefined) return !!field.required
  if (field.type !== 'text' && field.type !== 'expression') return false
  return field.default !== undefined && field.default !== '' && !/optional/i.test(field.label)
}

const empty = (v) => v === undefined || v === null || String(v).trim() === ''

// Computes the problems of the whole project from the text of its Mule files.
export function useProblems() {
  const { state, designOf } = useStudio()
  const files = state.project.files
  return useMemo(() => {
    const out = []
    for (const path of Object.keys(files).sort()) {
      if (!isMuleFile(path)) continue
      const resource = path.split('/').pop()
      const dir = path.slice(0, path.length - resource.length - 1)
      const { design, error } = designOf(path)
      if (!design) {
        out.push({ type: 'error', text: `The file is not valid XML: ${error}`, resource, dir, path, location: 'Line 1' })
        continue
      }
      const seen = new Set()
      const dupes = new Set()
      for (const f of design.flows) (seen.has(f.name) ? dupes : seen).add(f.name)
      walk(design, (item, ctx) => {
        if (ctx.isFlow) {
          const where = `${item.kind === 'sub-flow' ? 'Sub Flow' : 'Flow'}: ${item.name}`
          const base = { resource, dir, path, location: where, flowId: item.id, id: item.id }
          if (dupes.has(item.name)) out.push({ ...base, type: 'error', text: `Duplicate flow name "${item.name}"` })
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
    }
    return out
  }, [files, designOf])
}

export default function ProblemsView() {
  const { openFile, select } = useStudio()
  const problems = useProblems()
  const errors = problems.filter((p) => p.type === 'error').length
  const warnings = problems.length - errors
  const open = (p) => {
    openFile(p.path)
    if (p.id) select(p.id, p.flowId)
  }
  return (
    <div className="st-pv">
      <div className="st-pv-head">
        {errors} errors, {warnings} warnings, 0 others
      </div>
      <div className="st-pv-scroll">
        <table className="st-pv-table">
          <thead>
            <tr>
              <th style={{ width: '40%' }}>Description</th>
              <th>Resource</th>
              <th>Path</th>
              <th>Location</th>
              <th style={{ width: 80 }}>Type</th>
            </tr>
          </thead>
          <tbody>
            {problems.map((p, i) => (
              <tr key={i} onDoubleClick={() => open(p)} title="Double click to open">
                <td>
                  <span className="st-pv-desc">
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
          </tbody>
        </table>
        {problems.length === 0 && <div className="st-pv-empty">No problems to show.</div>}
      </div>
    </div>
  )
}
