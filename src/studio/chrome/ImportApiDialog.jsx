import { useEffect, useState } from 'react'
import { useHost } from '../host.js'
import './chrome.css'

// File > Import > Anypoint Platform > API specification from Exchange. Opens on the st-import-api event.
export default function ImportApiDialog() {
  const host = useHost()
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState('')
  useEffect(() => {
    const on = () => {
      setPick(host?.assets?.[0]?.assetId ?? '')
      setOpen(true)
    }
    window.addEventListener('st-import-api', on)
    return () => window.removeEventListener('st-import-api', on)
  }, [host])
  if (!open || !host) return null
  const assets = host.assets ?? []
  const done = () => setOpen(false)
  return (
    <div className="st-dialog-back" onMouseDown={done}>
      <div className="st-dialog" role="dialog" aria-label="Import API from Exchange" onMouseDown={(e) => e.stopPropagation()} style={{ minWidth: 420, maxWidth: 520 }}>
        <div className="st-dialog-title">Import an API specification from Anypoint Exchange</div>
        <div className="st-dialog-body" style={{ maxHeight: 320, overflow: 'auto' }}>
          {assets.length === 0 ? (
            <p style={{ margin: 0 }}>Exchange holds no API yet. Publish the specification from Design Center first, then import it here.</p>
          ) : (
            <>
              <p style={{ margin: '0 0 6px' }}>Choose the published API. Studio makes a Mule project from it with APIkit: a main flow and one flow for each method.</p>
              {assets.map((a) => (
                <label key={a.assetId} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '2px 0' }}>
                  <input type="radio" name="st-asset" checked={pick === a.assetId} onChange={() => setPick(a.assetId)} />
                  <span>{a.name}</span>
                  <span style={{ opacity: 0.6 }}>{a.assetId} {a.version}</span>
                </label>
              ))}
            </>
          )}
        </div>
        <div className="st-dialog-foot" style={{ gap: 8 }}>
          <button type="button" disabled={!pick} onClick={() => { host.importApi(pick); done() }}>Finish</button>
          <button type="button" onClick={done}>Cancel</button>
        </div>
      </div>
    </div>
  )
}
