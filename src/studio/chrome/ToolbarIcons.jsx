// Hand-drawn 16x16 icons of the main toolbar and the perspective switcher. The white ones of the dark theme use
// currentColor, so they stay visible in the light theme.
const arrow = { fill: 'currentColor', stroke: 'none' }
const page = { fill: '#eef2f6', stroke: '#7d8f9f', strokeWidth: 0.8 }
const bird = (fill) => <path d="M3.500 3.500L6.500 8h3l3-4.500v6L10 13H6L3.500 9.500z" fill={fill} />
const square = <rect x="0.500" y="0.500" width="15" height="15" rx="1" fill="#0b6e99" />

const ICONS = {
  new: (
    <>
      <rect x="1.500" y="3.500" width="11" height="10" {...page} />
      <path d="M1.500 3.500h11V6h-11z" fill="#4d8fd1" />
      <path d="M12.500 1v6M9.500 4h6" stroke="#f2c230" strokeWidth="2" />
    </>
  ),
  exchange: <path d="M3 3l10 10M13 3L9.500 6.500M6.500 9.500L3 13" stroke="#1e9bea" strokeWidth="2.400" fill="none" />,
  save: (
    <>
      <path d="M2.500 2.500h9.500l1.500 1.500v9.500h-11z" {...page} />
      <path d="M5 2.500h6v4H5zM4.500 9h7v4.500h-7z" fill="#aab6c2" />
    </>
  ),
  saveAll: (
    <>
      <path d="M1.500 1.500h8l1 1v8h-9z" {...page} />
      <path d="M5 5h8l1.500 1.500v8H5z" {...page} />
      <path d="M7 5h5v3H7zM7 10.500h5.500v4H7z" fill="#aab6c2" />
    </>
  ),
  undo: <path d="M1.500 7.500L7 2.500v3c5 0 7.500 2.500 7.500 7.500-1.800-2.800-3.800-3.500-7.500-3.500v3z" {...arrow} />,
  redo: <path d="M14.500 7.500L9 2.500v3c-5 0-7.500 2.500-7.500 7.500C3.300 10.200 5.300 9.500 9 9.500v3z" {...arrow} />,
  publish: (
    <>
      <path d="M3 13.500V6.500L8 2l5 4.500v7" fill="none" stroke="#1e9bea" strokeWidth="1.800" />
      <path d="M8 14V8M5.800 10L8 7.600l2.200 2.400" fill="none" stroke="#1e9bea" strokeWidth="1.500" />
    </>
  ),
  tree: (
    <>
      <path d="M1 8h4m0 0V3.500h4M5 8v4.500h4M5 8h4" fill="none" stroke="#4d8fd1" strokeWidth="1.300" />
      <path d="M9 2h6v3H9zM9 6.500h6v3H9zM9 11h6v3H9z" fill="#e8b53a" />
    </>
  ),
  munit: <g opacity="0.8">{bird('#8b9298')}</g>,
  server: (
    <>
      <rect x="5" y="1.500" width="8" height="12" {...page} />
      <path d="M7 4h4M7 6.500h4" stroke="#7d8f9f" />
      <path d="M1 11.500L5 8v2h4v3H5v2z" fill="#4caf50" />
    </>
  ),
  camera: (
    <>
      <path d="M1.500 5h3l1.500-2h4l1.500 2h3v8.500h-13z" fill="#1e88d0" />
      <circle cx="8" cy="9" r="2.600" fill="none" stroke="#fff" strokeWidth="1.300" />
    </>
  ),
  report: (
    <>
      <path d="M5 1.500h6l3 3v10H5z" {...page} />
      <path d="M1 7l2 2.800h2L7 7v4.500L5.200 14H2.800L1 11.500z" fill="#1e9bea" />
    </>
  ),
  gear: (
    <>
      <circle cx="8" cy="8" r="3.600" fill="none" stroke="#1e88d0" strokeWidth="2" />
      <path d="M8 1v3M8 12v3M1 8h3M12 8h3M3 3l2 2M11 11l2 2M13 3l-2 2M5 11l-2 2" stroke="#1e88d0" strokeWidth="1.600" />
    </>
  ),
  debug: (
    <>
      <ellipse cx="8" cy="9" rx="3" ry="3.800" fill="#7fc4a8" stroke="#3b8f78" />
      <path d="M8 5.500V3M2 5.500L5 7.500M14 5.500L11 7.500M1.500 9.500H5M14.500 9.500H11M2.500 14L5.500 11.500M13.500 14l-3-2.500M5.500 2L7 4M10.500 2L9 4" stroke="#5aa994" strokeWidth="1.100" fill="none" />
    </>
  ),
  run: (
    <>
      <circle cx="8" cy="8" r="6.800" fill="#2f9e44" stroke="#1d7a38" />
      <path d="M6 4.300L11.800 8 6 11.700z" fill="#fff" />
    </>
  ),
  stop: <rect x="3" y="3" width="10" height="10" fill="#d9453d" stroke="#a82e28" />,
  resume: <path d="M3 3h2.500v10H3zM7 3l7 5-7 5z" fill="#3fa34d" />,
  step: (
    <>
      <path d="M2 9a6 6 0 0 1 12 0" fill="none" stroke="#e2b93b" strokeWidth="1.600" />
      <path d="M11 7.500l3 3 1-4z" fill="#e2b93b" />
      <circle cx="8" cy="12.500" r="1.800" fill="#4d8fd1" />
    </>
  ),
  lastEdit: (
    <>
      <path d="M1 6.500h6v-3L13 8l-6 4.500v-3H1z" {...arrow} />
      <path d="M13 1v5M10.800 2.200l4.400 2.600M15.200 2.200l-4.400 2.600" stroke="currentColor" />
    </>
  ),
  back: <path d="M1.500 8L7.500 3v3h7v4h-7v3z" {...arrow} />,
  forward: <path d="M14.500 8L8.500 3v3h-7v4h7v3z" {...arrow} />,
  pin: (
    <>
      <rect x="1.500" y="4.500" width="11" height="9.500" {...page} />
      <path d="M1.500 4.500h11V7h-11z" fill="#4d8fd1" />
      <path d="M8 8l3-3-1-1 3-3 2.500 2.500-3 3-1-1z" fill="#3fa34d" />
    </>
  ),
  prevNote: <path d="M2 10l5-4.500v3h3.500V2H14v10H7v2.500z" {...arrow} />,
  nextNote: <path d="M14 10L9 5.500v3H5.500V2H2v10h7v2.500z" {...arrow} />,
  remove: <path d="M3.500 3.500l9 9M12.500 3.500l-9 9" stroke="#e0433a" strokeWidth="3" fill="none" />,
  expandAll: (
    <>
      <path d="M5 2.500h8.500V11" fill="none" stroke="#7d8f9f" />
      <rect x="2.500" y="4.500" width="9" height="9" {...page} />
      <path d="M4.500 9h5M7 6.500v5" stroke="#1f5f9e" strokeWidth="1.300" />
    </>
  ),
  collapseAll: (
    <>
      <path d="M5 2.500h8.500V11" fill="none" stroke="#7d8f9f" />
      <rect x="2.500" y="4.500" width="9" height="9" {...page} />
      <path d="M4.500 9h5" stroke="#1f5f9e" strokeWidth="1.300" />
    </>
  ),
  tasks: (
    <>
      <rect x="2.500" y="2.500" width="11" height="12" {...page} />
      <path d="M5.500 1.500h5v2.500h-5z" fill="#c9a24a" />
      <path d="M4.500 7h1M7 7h4.500M4.500 9.500h1M7 9.500h4.500M4.500 12h1M7 12h4.500" stroke="#1f5f9e" />
    </>
  ),
  search: (
    <>
      <circle cx="6.500" cy="6.500" r="4.200" fill="none" stroke="currentColor" strokeWidth="1.600" />
      <path d="M9.500 9.500L14 14" stroke="currentColor" strokeWidth="2.200" />
    </>
  ),
  openPerspective: (
    <>
      <rect x="1.500" y="3.500" width="11" height="10.500" {...page} />
      <path d="M1.500 7h11M5.500 7v7" stroke="#4d8fd1" />
      <path d="M12.500 1v6M9.500 4h6" stroke="#f2c230" strokeWidth="1.800" />
    </>
  ),
  perspDebug: (
    <>
      {square}
      {bird('#43d1a0')}
      <circle cx="11.500" cy="11.500" r="3" fill="#33414d" stroke="#c9d4dc" />
    </>
  ),
  perspDesign: (
    <>
      {square}
      {bird('#6fd3ff')}
    </>
  ),
  perspApi: (
    <>
      {square}
      <path d="M3.500 13V7L8 3l4.500 4v6M8 8v5" fill="none" stroke="#cfeaff" strokeWidth="1.500" />
    </>
  ),
}

export default function ToolIcon({ name }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {ICONS[name]}
    </svg>
  )
}
