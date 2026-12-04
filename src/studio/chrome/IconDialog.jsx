import { useEffect, useState } from 'react'
import { importIcons, resetIconPack, useIconPack } from '../icons/iconpack.js'
import './chrome.css'

// Window > Preferences > Component icons: use the pictures of your own Studio install instead of the built-in drawings.
export default function IconDialog() {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState(null)
  const pack = useIconPack()
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener('st-open-icons', show)
    return () => window.removeEventListener('st-open-icons', show)
  }, [])
  if (!open) return null
  const count = Object.keys(pack).length
  const pick = async (e) => {
    const files = e.target.files
    if (!files?.length) return
    setResult(await importIcons(files))
    e.target.value = ''
  }
  return (
    <div className="st-dialog-back" onMouseDown={() => setOpen(false)}>
      <div className="st-dialog" role="dialog" aria-label="Component icons" onMouseDown={(e) => e.stopPropagation()} style={{ minWidth: 420, maxWidth: 520 }}>
        <div className="st-dialog-title">Component icons</div>
        <div className="st-dialog-body">
          <p>Use the pictures of your own Anypoint Studio install for the components. The files stay in this browser. They are not uploaded and they are not part of the site.</p>
          <p>
            Choose the image files (png, svg, gif or jpg). A file is matched by its name: <code>logger.png</code>, <code>HTTP Listener.png</code> or <code>set-variable.svg</code>. The name is compared with the component type and with its label, ignoring case, spaces and dashes.
          </p>
          <p>
            <input type="file" accept="image/*" multiple onChange={pick} />
          </p>
          <p>{count ? `${count} component ${count === 1 ? 'icon is' : 'icons are'} using your pictures.` : 'No pictures imported. The built-in icons are shown.'}</p>
          {result && (
            <>
              <p>
                {result.matched.length} matched{result.unmatched.length ? `, ${result.unmatched.length} not matched` : ''}.{result.failed ? ' The browser storage is full, so nothing was saved.' : ''}
              </p>
              {result.unmatched.length > 0 && <p style={{ opacity: 0.8 }}>Not matched: {result.unmatched.slice(0, 12).join(', ')}{result.unmatched.length > 12 ? ' ...' : ''}</p>}
            </>
          )}
        </div>
        <div className="st-dialog-foot">
          <button type="button" onClick={() => { resetIconPack(); setResult(null) }} disabled={!count}>
            Restore built-in icons
          </button>
          <button type="button" onClick={() => setOpen(false)}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
