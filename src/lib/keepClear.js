// The steps of a lab and the task panel of Studio stay usable while a dialog or a side panel is open: each of them says
// how wide it is from the right edge of the window, and the dialogs stop there (--keep-right, see keep-clear.css).
import { useCallback, useRef } from 'react'
import './keep-clear.css'

const panels = new Map()

function publish() {
  // only a panel that stands at the right of a wide window: below the page, on a phone, it keeps nothing clear
  const widths = [...panels.keys()].map((el) => {
    const r = el.getBoundingClientRect()
    return window.innerWidth >= 900 && r.width > 0 && r.height > 0 && r.left > window.innerWidth / 2 ? Math.ceil(window.innerWidth - r.left) : 0
  })
  const widest = Math.max(0, ...widths)
  if (widest) document.documentElement.style.setProperty('--keep-right', `${widest}px`)
  else document.documentElement.style.removeProperty('--keep-right')
}

// a ref for the panel
export function useKeepClear() {
  const stop = useRef(null)
  return useCallback((el) => {
    stop.current?.()
    stop.current = null
    if (!el) return
    const observer = new ResizeObserver(publish)
    observer.observe(el)
    window.addEventListener('resize', publish)
    panels.set(el, true)
    publish()
    stop.current = () => {
      observer.disconnect()
      window.removeEventListener('resize', publish)
      panels.delete(el)
      publish()
    }
  }, [])
}
