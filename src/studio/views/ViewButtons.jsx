// The small Minimize, Maximize and Restore buttons at the right of a view's tab strip, as Eclipse draws them.
const SHAPES = {
  min: <rect x="3" y="3.500" width="10" height="3" />,
  max: <path d="M2.500 2.500h11v11h-11zM2.500 5h11" />,
  restore: <path d="M5.500 5.500v-3h8v7h-3M2.500 6.500h8v7h-8zM2.500 8.500h8" />,
}

export default function ViewButton({ shape, ...props }) {
  return (
    <button type="button" className="st-winbtn" {...props}>
      <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.300">
        {SHAPES[shape]}
      </svg>
    </button>
  )
}
