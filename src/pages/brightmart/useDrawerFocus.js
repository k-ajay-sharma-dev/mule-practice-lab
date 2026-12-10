// The focus of a drawer or a sheet that opens over an app (the folders of the webmail, the modules of Operations on a
// narrow screen, the departments of the shop, a sheet of the phone app). While it is open:
// - the focus moves into it, on its first control (or on the panel itself with focusPanel);
// - Tab and Shift+Tab go round its controls and the button that opened it (toggle), not into the page behind;
// - Esc closes it (onClose), when the focus is in it;
// and when it closes, the focus goes back to the toggle (or to what had the focus before it opened).
// A focus the user put elsewhere with the mouse (the live trace, say) is left alone.
// useDrawerFocus(open, panelRef, { toggle: buttonRef, onClose, focusPanel })
import { useEffect, useRef } from 'react'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
const controlsIn = (el) => (el ? [...el.querySelectorAll(FOCUSABLE)].filter(shown) : [])

export default function useDrawerFocus(open, panel, { toggle = null, onClose = null, focusPanel = false } = {}) {
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined
    const before = document.activeElement
    const opener = toggle?.current ?? null
    const ring = () => [...(opener && shown(opener) ? [opener] : []), ...controlsIn(panel.current)]
    const ours = (el) => !el || el === document.body || el === opener || Boolean(panel.current?.contains(el))
    const first = focusPanel ? panel.current : (controlsIn(panel.current)[0] ?? panel.current)
    first?.focus({ preventScroll: true })

    const onKey = (e) => {
      if (!ours(document.activeElement)) return
      if (e.key === 'Escape' && close.current) {
        e.preventDefault()
        close.current()
        return
      }
      if (e.key !== 'Tab') return
      const items = ring()
      if (!items.length) return
      e.preventDefault()
      const at = items.indexOf(document.activeElement)
      const n = items.length
      const next = at === -1 ? (e.shiftKey ? n - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + n) % n
      items[next].focus()
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      const active = document.activeElement
      if (!ours(active) && active?.isConnected) return
      const back = opener && shown(opener) ? opener : before
      if (back?.isConnected) back.focus({ preventScroll: true })
    }
  }, [open, panel, toggle, focusPanel])
}
