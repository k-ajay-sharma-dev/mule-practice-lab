// The Inbox over the page as a window: moved by its title bar, resized at its lower right corner. It opens beside the
// lab's steps, and opens again where it was left.
import { useRef, useState } from 'react'

let left = null // where it was dragged to, kept while the app is open

const inside = (value, most) => Math.min(Math.max(0, value), Math.max(0, most))

export default function InboxWindow({ onClose, children }) {
  const box = useRef(null)
  const [place, setPlace] = useState(() => left && { x: inside(left.x, window.innerWidth - 120), y: inside(left.y, window.innerHeight - 60) })

  function drag(e) {
    if (e.button !== 0 || e.target.closest('button')) return
    e.preventDefault()
    const r = box.current.getBoundingClientRect()
    const from = { x: e.clientX - r.left, y: e.clientY - r.top }
    const move = (m) => {
      // part of the title bar always stays on the screen, so the window can be taken back
      left = { x: inside(m.clientX - from.x, window.innerWidth - 120), y: inside(m.clientY - from.y, window.innerHeight - 60) }
      setPlace(left)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  return (
    <aside ref={box} className="pc-inbox" aria-label="Inbox" style={place ? { left: place.x, top: place.y, right: 'auto' } : undefined}>
      <div className="pc-inbox-bar" onPointerDown={drag} title="Drag to move">
        <b>✥ Inbox</b>
        <button type="button" className="lab-btn" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="pc-inbox-body">{children}</div>
    </aside>
  )
}
