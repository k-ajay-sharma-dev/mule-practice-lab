// Shared icon set of the Studio replica. Original inline SVG drawings in a Studio like style.
// Exports: ComponentIcon, MuleBirdIcon, FileIcon, UiIcon.
import './icons.css'
import { useId } from 'react'
import { useIconPack } from './iconpack.js'

// ---------- Component glyphs (drawn in a 24 x 24 box, white strokes) ----------
const S = { fill: 'none', stroke: '#fff', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }
const P = (d, extra) => <path d={d} {...S} {...extra} />

const GLYPHS = {
  globe: () => (
    <>
      <circle cx="12" cy="12" r="7.500" {...S} strokeWidth="1.600" />
      <ellipse cx="12" cy="12" rx="3.200" ry="7.500" {...S} strokeWidth="1.400" />
      {P('M4.500 12h15', { strokeWidth: 1.400 })}
    </>
  ),
  globeBadge: () => (
    <>
      <g transform="translate(0 -2.500) scale(0.82 0.82) translate(2.600 0)">
        <circle cx="12" cy="12" r="7.500" {...S} strokeWidth="1.700" />
        <ellipse cx="12" cy="12" rx="3.200" ry="7.500" {...S} strokeWidth="1.500" />
        {P('M4.500 12h15', { strokeWidth: 1.500 })}
      </g>
      {P('M8 19.500h8m-2-1.600 2 1.600-2 1.600M16 21.800H8m2-1.600-2 1.600', { strokeWidth: 1.200 })}
    </>
  ),
  globeArrow: () => (
    <>
      <g transform="translate(0 -2) scale(0.82 0.82) translate(2.600 0)">
        <circle cx="12" cy="12" r="7.500" {...S} strokeWidth="1.700" />
        <ellipse cx="12" cy="12" rx="3.200" ry="7.500" {...S} strokeWidth="1.500" />
        {P('M4.500 12h15', { strokeWidth: 1.500 })}
      </g>
      {P('M17 19.500H7m3-2.500-3 2.500 3 2.500', { strokeWidth: 1.400 })}
    </>
  ),
  arrowRight: () => P('M5 12h13m-5-5 5 5-5 5'),
  arrowsBoth: () => P('M5 8h13m-4-4 4 4-4 4M19 16H6m4-4-4 4 4 4'),
  down: () => P('M12 4v12m-5-5 5 5 5-5M5 20h14'),
  up: () => P('M12 17V5m-5 5 5-5 5 5M5 20h14'),
  list: () => P('M9 7h10M9 12h10M9 17h10M5 7h.01M5 12h.01M5 17h.01'),
  trash: () => P('M6 7h12M10 7V5h4v2M8 7l1 12h6l1-12'),
  pencil: () => P('M5 19l1-4 9-9 3 3-9 9zM14 7l3 3'),
  copy: () => P('M9 9h9v10H9zM6 15V6h9'),
  cross: () => P('M7 7l10 10M17 7 7 17'),
  check: () => P('M5 12.5l4.5 4.5L19 7'),
  warn: () => P('M12 5l8 14H4zM12 10v4M12 16.5v.01'),
  cylinder: () => (
    <>
      <ellipse cx="12" cy="7" rx="6.5" ry="2.8" {...S} />
      {P('M5.5 7v10c0 1.6 3 2.8 6.5 2.8s6.5-1.2 6.5-2.8V7M5.5 12c0 1.6 3 2.8 6.5 2.8s6.5-1.2 6.5-2.8')}
    </>
  ),
  folder: () => P('M4 7.5V18h16V9.5h-8l-2-2.5H4z'),
  envelope: () => (
    <>
      <rect x="4" y="6.5" width="16" height="11" rx="1.5" {...S} />
      {P('M4.5 8l7.5 6 7.5-6')}
    </>
  ),
  cloud: () => P('M7.5 18a4 4 0 0 1-.6-7.95A5.2 5.2 0 0 1 17 9.6 4.2 4.2 0 0 1 16.5 18z'),
  braces: () => P('M9 5c-2 0-2.5 1-2.5 2.5v2c0 1.2-1 2.5-2.5 2.5 1.500 0 2.500 1.300 2.500 2.500v2C6.500 18 7 19 9 19M15 5c2 0 2.500 1 2.500 2.500v2c0 1.200 1 2.500 2.500 2.500-1.500 0-2.500 1.300-2.500 2.500v2c0 1.500-.5 2.500-2.500 2.500'),
  code: () => P('M9 7l-5 5 5 5M15 7l5 5-5 5M13.500 5l-3 14'),
  gear: () => (
    <>
      <circle cx="12" cy="12" r="3" {...S} />
      {P('M12 4v3M12 17v3M4 12h3M17 12h3M6.300 6.300l2.100 2.100M15.600 15.600l2.100 2.100M17.700 6.300l-2.100 2.100M8.400 15.600l-2.100 2.100')}
    </>
  ),
  bolt: () => P('M13 4l-6 9h4.500L10.500 20l6.500-9.500H12.500z'),
  hex: () => P('M12 4l6.500 3.500v9L12 20l-6.500-3.500v-9z'),
  mark: ({ text }) => (
    <text x="12" y={text.length > 2 ? 15 : 16.5} textAnchor="middle" fontSize={text.length > 2 ? 8.5 : 12} fontWeight="700" fontStyle={text === 'SAP' ? 'italic' : 'normal'} fontFamily="Segoe UI, Arial, sans-serif" fill="#fff" stroke="none">
      {text}
    </text>
  ),
  // the cloud of Salesforce, filled
  sfCloud: () => (
    <>
      <path d="M7.200 17.500a3.700 3.700 0 0 1-.5-7.300 4.700 4.700 0 0 1 8.300-.9 3.600 3.600 0 0 1 2.800 1.300 3.500 3.500 0 0 1-.9 6.900z" fill="#fff" stroke="none" />
      <text x="12" y="15.200" textAnchor="middle" fontSize="3.600" fontWeight="700" fontStyle="italic" fontFamily="Segoe UI, Arial, sans-serif" fill="#1798c1" stroke="none">salesforce</text>
    </>
  ),
  // Kafka: one node linked to three
  kafka: () => (
    <>
      {P('M8.500 12h3.500M12 12l4-5M12 12h4.500M12 12l4 5', { strokeWidth: 1.300 })}
      <circle cx="7" cy="12" r="2.200" fill="#fff" stroke="none" />
      <circle cx="17" cy="6.500" r="1.900" fill="#fff" stroke="none" />
      <circle cx="18" cy="12" r="1.900" fill="#fff" stroke="none" />
      <circle cx="17" cy="17.500" r="1.900" fill="#fff" stroke="none" />
    </>
  ),
  // a storage bucket (Amazon S3)
  bucket: () => (
    <>
      <ellipse cx="12" cy="7.500" rx="6" ry="2" fill="#fff" stroke="none" />
      <path d="M6 8.500l1.200 9.500c.2 1 2.300 1.800 4.800 1.800s4.600-.8 4.800-1.800L18 8.500c-.5 1.100-3 1.900-6 1.900s-5.500-.8-6-1.900z" fill="#fff" stroke="none" />
    </>
  ),
  // Azure: the angular A
  azure: () => <path d="M10.500 5h3.200l5 14h-3.500l-1.200-3.400H9.800L8.200 19H4.500zM11.200 12.900h3.200l-1.600-4.700z" fill="#fff" stroke="none" />,
  // a queue of messages
  queue: () => (
    <>
      <rect x="4.500" y="9" width="4" height="6" rx="1" fill="#fff" stroke="none" />
      <rect x="10" y="9" width="4" height="6" rx="1" fill="#fff" stroke="none" />
      {P('M15.500 12h4m-1.500-1.800 1.800 1.800-1.800 1.800', { strokeWidth: 1.500 })}
    </>
  ),
}

// ---------- Mule Core glyphs: flat white line art, as on the Studio canvas and palette ----------
// `small` is the palette size, where a reduced version of the detailed glyphs is drawn.
const C = (d, extra) => P(d, { strokeWidth: 1.6, ...extra })
const dot = (cx, cy, r = 1.7) => <circle cx={cx} cy={cy} r={r} fill="#fff" stroke="none" />
const word = (text, y, fontSize) => (
  <text x="12" y={y} textAnchor="middle" fontSize={fontSize} fontWeight="600" fontFamily="Segoe UI, Arial, sans-serif" fill="#fff" stroke="none">
    {text}
  </text>
)
const frame = <rect x="5.500" y="6" width="13" height="12" rx="0.8" {...S} strokeWidth="1.600" />
const dwMark = C('M4.500 9l4.500 7 5.500-8H11l-2 3-1.500-2zM12.500 14.500l2 1.500 5-7h-3z', { strokeWidth: 1.3 })
const clockHands = C('M12 8.500v4h3.500', { strokeWidth: 1.8 })
const dottedRing = <circle cx="12" cy="12" r="7.500" {...S} strokeWidth="1.500" strokeDasharray="0.1 3.1" />
const tray = C('M5 12.500V19h14v-6.500')
const outFrame = C('M12 6H6v12h12v-5')
const outArrow = C('M11 12.500h6.500V5M15 7.500L17.500 5 20 7.500')
const varBlock = (mark) => (
  <>
    {mark}
    {word('var', 18.500, 8.500)}
  </>
)

const CORE_GLYPHS = {
  batchAggregator: () => (
    <>
      {frame}
      {C('M12 8.500v6m-2.500-2.500 2.500 2.500 2.500-2.500')}
    </>
  ),
  batchJob: () => (
    <>
      {frame}
      {C('M9 9.500v5M12 9.500v5M15 9.500v5')}
    </>
  ),
  batchStep: () => (
    <>
      {frame}
      {C('M9 13v1.500M12 11.200v3.300M15 9.500v5')}
    </>
  ),
  businessEvent: () => (
    <>
      {dottedRing}
      {clockHands}
    </>
  ),
  scheduler: () => (
    <>
      {dottedRing}
      {C('M12 4.500a7.500 7.500 0 0 1 7.500 7.500')}
      {clockHands}
    </>
  ),
  transform: () => dwMark,
  dynamicEvaluate: () => (
    <>
      {dwMark}
      {C('M8 19h8')}
    </>
  ),
  flowRef: ({ small }) => (
    <>
      {C('M3.500 12H9m-2.500-2.500L9 12l-2.500 2.500')}
      <rect x="11.500" y="5.500" width="8" height="13" {...S} strokeWidth="1.400" />
      {small ? null : (
        <>
          {C('M13.500 12H17M17 8.500h-2v7h2', { strokeWidth: 0.9 })}
          {dot(13.500, 12, 1)}
          {dot(17, 8.500, 1)}
          {dot(17, 12, 1)}
          {dot(17, 15.500, 1)}
        </>
      )}
    </>
  ),
  logger: ({ small }) =>
    small ? (
      C('M7 8h10M7 12h7M7 16h10', { strokeWidth: 2 })
    ) : (
      <>
        {C('M5.500 6h6M13.500 6h5M5.500 8.500h3M10.500 8.500h8M5.500 17h8M15.500 17h3M5.500 19.500h4M11.500 19.500h7', { strokeLinecap: 'butt' })}
        {word('LOG', 15, 6.500)}
      </>
    ),
  parseTemplate: () => (
    <>
      {C('M16.500 7.200a6.800 6.800 0 1 0 0 9.600', { strokeWidth: 2.4 })}
      {C('M12 12h8', { strokeWidth: 2 })}
      {dot(12, 12, 2.400)}
    </>
  ),
  setPayload: () => (
    <>
      {C('M9 8H6v11h12V8h-3')}
      {C('M12 4v6m-2.200-2.200L12 10l2.200-2.200', { strokeWidth: 1.8 })}
      {C('M9 13h6M9 16h2M13 16h2', { strokeWidth: 1.3 })}
    </>
  ),
  setVariable: () => varBlock(C('M12 4.500v6m-2.500-2.500 2.500 2.500 2.500-2.500', { strokeWidth: 2 })),
  removeVariable: () => varBlock(C('M9.500 5l5 5M14.500 5l-5 5', { strokeWidth: 2 })),
  errorHandler: () => (
    <>
      {C('M9.500 6H6v3M14.500 6H18v3M9.500 18H6v-3M14.500 18H18v-3')}
      {C('M12 8.500V13M12 15.800v.01', { strokeWidth: 2.2 })}
    </>
  ),
  onErrorContinue: () => (
    <>
      {C('M15 8.500V6H6v12h9v-2.500')}
      {C('M10.500 12h9M17 9.500l2.500 2.500-2.500 2.500')}
    </>
  ),
  onErrorPropagate: () => (
    <>
      {outFrame}
      {outArrow}
    </>
  ),
  raiseError: () => (
    <>
      {outFrame}
      {outArrow}
      {dot(9.500, 15, 1.500)}
    </>
  ),
  choice: () => (
    <>
      {C('M7 12h9M16 6.500c-4 0-5 2.500-5 5.500s1 5.500 5 5.500', { strokeWidth: 1.4 })}
      {dot(6.500, 12, 2)}
      {dot(17, 6.500)}
      {dot(17, 12)}
      {dot(17, 17.500)}
    </>
  ),
  scatterGather: () => (
    <>
      {C('M6 12h12M6 12l6-6 6 6-6 6z', { strokeWidth: 1.4 })}
      {dot(5.500, 12, 2)}
      {dot(18.500, 12, 2)}
      {dot(12, 6)}
      {dot(12, 18)}
    </>
  ),
  firstSuccessful: () => (
    <>
      {C('M5 12h8M8 12l3-5.500h2M8 12l3 5.500h2', { strokeWidth: 1.4 })}
      {C('M14.500 6.500l1.800 1.800 3.200-3.600', { strokeWidth: 1.8 })}
      {dot(15, 12)}
      {dot(15, 17.500)}
    </>
  ),
  roundRobin: () => (
    <>
      {C('M5.500 10a7 7 0 0 1 12-2.500M18 4v4h-4M18.500 14a7 7 0 0 1-12 2.500M6 20v-4h4')}
      {dot(12, 12, 2.400)}
    </>
  ),
  async: () => (
    <>
      {C('M4.500 8h14M15.500 5l3 3-3 3')}
      {C('M4.500 16h10', { strokeDasharray: '2 2.500' })}
      {C('M15.500 13l3 3-3 3')}
    </>
  ),
  cache: () => (
    <>
      <ellipse cx="12" cy="7" rx="6" ry="2.200" {...S} strokeWidth="1.500" />
      {C('M6 7v10c0 1.200 2.700 2.200 6 2.200s6-1 6-2.200V7')}
      {C('M13 10.500L10 14h4l-3 3.500', { strokeWidth: 1.4 })}
    </>
  ),
  forEach: () => (
    <>
      {C('M17.500 9a6.500 6.500 0 1 0 1 3M18.500 5v4.500H14')}
      {C('M9 10h6M9 12.500h6M9 15h4', { strokeWidth: 1.2 })}
    </>
  ),
  parallelForEach: () => (
    <>
      {C('M6 5.500v13')}
      {C('M9 7h9M15.800 4.800L18 7l-2.200 2.200M9 12h9M15.800 9.800L18 12l-2.200 2.200M9 17h9M15.800 14.800L18 17l-2.200 2.200')}
    </>
  ),
  try: () => (
    <>
      {C('M12 4.500l6.500 2.300v4.700c0 3.700-2.800 6.500-6.500 8-3.700-1.500-6.500-4.300-6.500-8V6.800z')}
      {C('M9 12l2.200 2.200 4-4.200')}
    </>
  ),
  untilSuccessful: () => (
    <>
      {C('M6.500 9a6.500 6.500 0 1 1-1 3M5.500 5v4.500H10')}
      {C('M9.200 12.500l2 2 3.800-4.200', { strokeWidth: 1.8 })}
    </>
  ),
  flow: () => (
    <>
      {C('M7 12h9M13 9l3 3-3 3M19.500 7.500v9')}
      {dot(5.500, 12, 2.200)}
    </>
  ),
  subFlow: () => (
    <>
      <rect x="5" y="5.500" width="14" height="13" rx="1" {...S} strokeWidth="1.400" strokeDasharray="3 2" />
      {C('M8 12h8M13.500 9.500L16 12l-2.500 2.500')}
    </>
  ),
  apikitRouter: () => C('M4 12h15M11 12l3-5.500h5M11 12l3 5.500h5M16.800 4.300L19 6.500l-2.200 2.200M16.800 9.800L19 12l-2.200 2.200M16.800 15.300l2.200 2.200-2.200 2.200', { strokeWidth: 1.4 }),
  validate: () => (
    <>
      {frame}
      {C('M8.500 12l2.500 2.500 4.500-5', { strokeWidth: 1.9 })}
    </>
  ),
  idempotent: () => (
    <>
      {C('M9 8V5h10v11h-3')}
      <rect x="5" y="8" width="11" height="11" {...S} strokeWidth="1.500" />
      {C('M7.500 13.500l2 2 4-4.200')}
    </>
  ),
  osStore: () => (
    <>
      {tray}
      {C('M12 4.500v10M9 11.500l3 3 3-3', { strokeWidth: 1.8 })}
    </>
  ),
  osRetrieve: () => (
    <>
      {tray}
      {C('M12 15V5M9 8l3-3 3 3', { strokeWidth: 1.8 })}
    </>
  ),
  osRemove: () => (
    <>
      {tray}
      {C('M9 6l6 7M15 6l-6 7', { strokeWidth: 1.8 })}
    </>
  ),
  osContains: () => (
    <>
      {tray}
      <circle cx="11.200" cy="9.200" r="3.600" {...S} strokeWidth="1.600" />
      {C('M13.800 11.800l2.700 2.700', { strokeWidth: 1.8 })}
    </>
  ),
}

// Core component types: [colour, glyph]. They are drawn as flat circles.
const CORE_COLORS = {
  component: '#5c65f7',
  batch: '#1a82e6',
  error: '#bd1b38',
  router: '#f0bd27',
  transformer: '#17b365',
}

const CORE = {
  'batch-aggregator': ['batch', 'batchAggregator'],
  'batch-job': ['batch', 'batchJob'],
  'batch-step': ['batch', 'batchStep'],
  'custom-business-event': ['component', 'businessEvent'],
  'dynamic-evaluate': ['component', 'dynamicEvaluate'],
  'flow-ref': ['component', 'flowRef'],
  idempotent: ['component', 'idempotent'],
  logger: ['component', 'logger'],
  'os-store': ['component', 'osStore'],
  'os-retrieve': ['component', 'osRetrieve'],
  'os-remove': ['component', 'osRemove'],
  'os-contains': ['component', 'osContains'],
  'parse-template': ['component', 'parseTemplate'],
  'raise-error': ['error', 'raiseError'],
  validation: ['transformer', 'validate'],
  'apikit-router': ['component', 'apikitRouter'],
  scheduler: ['component', 'scheduler'],
  'error-handler': ['error', 'errorHandler'],
  'on-error-continue': ['error', 'onErrorContinue'],
  'on-error-propagate': ['error', 'onErrorPropagate'],
  choice: ['router', 'choice'],
  'first-successful': ['router', 'firstSuccessful'],
  'round-robin': ['router', 'roundRobin'],
  'scatter-gather': ['router', 'scatterGather'],
  async: ['component', 'async'],
  cache: ['component', 'cache'],
  flow: ['component', 'flow'],
  foreach: ['component', 'forEach'],
  'parallel-foreach': ['component', 'parallelForEach'],
  'sub-flow': ['component', 'subFlow'],
  try: ['component', 'try'],
  'until-successful': ['component', 'untilSuccessful'],
  'remove-variable': ['transformer', 'removeVariable'],
  'set-payload': ['transformer', 'setPayload'],
  'set-variable': ['transformer', 'setVariable'],
  transform: ['component', 'transform'],
}

// ---------- Which circle a component type gets ----------
const COLORS = {
  indigo: '#5b61f0',
  crimson: '#c62828',
  green: '#1fb05c',
  grey: '#8a8a8a',
  dbblue: '#1d6b8e',
  yellowgreen: '#a3b82a',
  slate: '#5f7a8f',
  msg: '#2f86d6',
  cloud: '#4aaee6',
  sap: '#0a6ed1',
  wd: '#f0832a',
  sf: '#00a1e0',
  kafka: '#2b2b2b',
  aws: '#e8912d',
  azure: '#0078d4',
  mq: '#2c9f8f',
}

function spec(type) {
  const direct = {
    response: ['grey', 'globeArrow'],
    'http-listener': ['indigo', 'globeBadge'],
    'http-request': ['indigo', 'globe'],
    'json-validate': ['green', 'check'],
    'xml-validate': ['green', 'check'],
    'xml-xpath': ['slate', 'code'],
    'xml-xslt': ['slate', 'code'],
    'wsc-consume': ['indigo', 'arrowsBoth'],
  }
  if (direct[type]) return direct[type]
  if (type.startsWith('sockets-') || type.startsWith('socket-')) return ['indigo', 'arrowsBoth']
  if (type.startsWith('db-')) return ['dbblue', 'cylinder']
  if (type.startsWith('email-')) return ['slate', 'envelope']
  if (type.startsWith('sf-')) return ['sf', 'sfCloud']
  if (type.startsWith('sap-')) return ['sap', 'mark', { text: 'SAP' }]
  if (type.startsWith('wd-')) return ['wd', 'mark', { text: 'W' }]
  if (type.startsWith('kafka-')) return /-(ack|commit)$/.test(type) ? ['kafka', 'check'] : ['kafka', 'kafka']
  if (type.startsWith('s3-')) return ['aws', 'bucket']
  if (type.startsWith('sqs-')) return ['aws', 'queue']
  if (type.startsWith('azure-')) return ['azure', 'azure']
  if (/^(anypoint-mq|mq)-/.test(type)) return /-ack$/.test(type) ? ['mq', 'check'] : /-nack$/.test(type) ? ['mq', 'cross'] : ['mq', 'queue']
  if (/^(file|ftp|sftp)-/.test(type)) {
    const op = type.split('-').slice(1).join('-')
    return ['yellowgreen', 'folder', { op }]
  }
  if (/^vm-/.test(type)) return ['indigo', 'arrowsBoth']
  if (/^(jms|mq|kafka|sqs|anypoint-mq)-/.test(type)) {
    if (/-(ack|commit)$/.test(type)) return ['msg', 'check']
    if (/-nack$/.test(type)) return ['msg', 'cross']
    return ['msg', 'arrowsBoth']
  }
  return null
}

// A small operation badge on file components (bottom right)
function opGlyph(op) {
  if (/read|get|download|retrieve/.test(op)) return 'down'
  if (/write|put|upload/.test(op)) return 'up'
  if (/list/.test(op)) return 'list'
  if (/delete/.test(op)) return 'trash'
  if (/rename/.test(op)) return 'pencil'
  if (/copy|move/.test(op)) return 'copy'
  return null
}

function shade(hex, amount) {
  const n = parseInt(hex.slice(1), 16)
  const f = (v) => Math.max(0, Math.min(255, Math.round(v + amount)))
  const r = f(n >> 16)
  const g = f((n >> 8) & 255)
  const b = f(n & 255)
  return `rgb(${r},${g},${b})`
}

function initials(type) {
  const parts = String(type).split(/[-_\s]+/).filter(Boolean)
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : String(type).slice(0, 2)).toUpperCase()
}

// The HTTP Listener as Studio draws it: a thin globe, open on the right where an arrow leaves it. On the canvas a
// small white badge sits on the lower edge, which marks the source of a flow; it is left out at palette size.
function HttpListenerIcon({ size }) {
  return (
    <svg className="st-icon" width={size} height={size} viewBox="0 0 24 24" role="img" aria-label="http-listener" style={{ overflow: 'visible' }}>
      <circle cx="12" cy="12" r="12" fill="#5c66f8" />
      <g fill="none" stroke="#fff" strokeWidth="0.85" strokeLinecap="round">
        <path d="M16.6 9.4A5.3 5.3 0 1 0 16.6 14.6" />
        <ellipse cx="12" cy="12" rx="2.35" ry="5.3" />
        <path d="M7.5 9.3Q12 10.3 15.6 9.3M7.5 14.7Q12 13.7 15.6 14.7M6.7 12H14" />
      </g>
      <path d="M14.6 11.45h1.5v-1.3L18.4 12l-2.3 1.85v-1.3h-1.5z" fill="#fff" />
      {size >= 40 && (
        <>
          <circle cx="12" cy="23.6" r="3" fill="#fff" />
          <path d="M10.5 22.9h2.7m-.9-.9.9.9-.9.9M13.5 24.4h-2.7m.9-.9-.9.9.9.9" fill="none" stroke="#7a7a7a" strokeWidth="0.5" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
    </svg>
  )
}

// HTTP Request, Logger, Database and Transform Message, drawn to the proportions Studio uses on its canvas.
const STUDIO_BLUE = '#5c66f8'
const WHITE_LINE = { fill: 'none', stroke: '#fff', strokeLinecap: 'round', strokeLinejoin: 'round' }

// the listener's globe turned round: open on the left, where the arrow goes in
const requestGlyph = (
  <>
    <g {...WHITE_LINE} strokeWidth="0.85">
      <path d="M7.4 9.4a5.3 5.3 0 1 1 0 5.2" />
      <ellipse cx="12" cy="12" rx="2.35" ry="5.3" />
      <path d="M8.4 9.3Q12 10.3 16.5 9.3M8.4 14.7Q12 13.7 16.5 14.7M10 12h7.3" />
    </g>
    <path d="M5.2 11.45h1.8v-1.3L9.4 12 7 13.85v-1.3H5.2z" fill="#fff" />
  </>
)
const loggerGlyph = (
  <>
    <path d="M6.2 6.8h4m1.5 0h6.1M6.2 9h2m1.5 0h2.5m1.5 0h4.1M6.2 15.2h8.2m1.4 0h2M6.2 17.2h5.2m1.2 0h5.2" stroke="#fff" strokeWidth="1.2" />
    <text x="12" y="13.7" textAnchor="middle" textLength="9.2" lengthAdjust="spacingAndGlyphs" fill="#fff" fontSize="4.6" fontFamily="'Segoe UI', Arial, sans-serif">LOG</text>
  </>
)
// a stack: a pale lid and three white bands
const databaseGlyph = (
  <>
    <ellipse cx="12" cy="7.8" rx="4.5" ry="1.5" fill="#fff" opacity="0.65" />
    {[9, 11.7, 14.4].map((y) => (
      <path key={y} d={`M7.5 ${y}q4.5 2.2 9 0v1.7q-4.5 2.2-9 0z`} fill="#fff" />
    ))}
  </>
)
const transformGlyph = <path d="M11.6 10.7 10.5 10.9 8.6 7.8 6.5 10.7 10.4 15.9 15.5 7.8 17.6 10.7 13.9 15.9 13 14.9" {...WHITE_LINE} strokeWidth="1" strokeLinecap="butt" strokeLinejoin="miter" />

const studioGlyph = (type, size) => {
  if (type === 'http-request') return requestGlyph
  if (type === 'transform') return transformGlyph
  // at palette size the LOG lettering cannot be read, so the small drawing of the Core set is used
  if (type === 'logger') return size > 20 ? loggerGlyph : null
  return type.startsWith('db-') ? databaseGlyph : null
}

export function ComponentIcon({ type, size = 32 }) {
  const pack = useIconPack()
  const gid = `g${useId().replace(/\W/g, '')}`
  if (pack[type]) return <img className="st-icon" src={pack[type]} width={size} height={size} alt={String(type)} style={{ objectFit: 'contain' }} />
  if (type === 'http-listener') return <HttpListenerIcon size={size} />
  const studio = studioGlyph(String(type), size)
  if (studio) {
    return (
      <svg className="st-icon" width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={String(type)}>
        <circle cx="12" cy="12" r="12" fill={STUDIO_BLUE} />
        {studio}
      </svg>
    )
  }
  if (Object.hasOwn(CORE, type)) {
    const [tone, name] = CORE[type]
    const Core = CORE_GLYPHS[name]
    return (
      <svg className="st-icon" width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={String(type)}>
        <circle cx="12" cy="12" r="12" fill={CORE_COLORS[tone]} />
        <g transform="translate(1.200 1.200) scale(0.9)">
          <Core small={size <= 20} />
        </g>
      </svg>
    )
  }
  const found = spec(type)
  const [colorKey, glyphKey, extra] = found || ['grey', 'mark', { text: initials(type) }]
  const color = COLORS[colorKey]
  const Glyph = GLYPHS[glyphKey] || GLYPHS.mark
  const badge = extra && extra.op ? opGlyph(extra.op) : null
  return (
    <svg className="st-icon" width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={String(type)}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={shade(color, 38)} />
          <stop offset="0.55" stopColor={color} />
          <stop offset="1" stopColor={shade(color, -28)} />
        </linearGradient>
      </defs>
      <circle cx="12" cy="12.400" r="11.200" fill="rgba(0,0,0,0.18)" />
      <circle cx="12" cy="12" r="11.500" fill={`url(#${gid})`} stroke={shade(color, -45)} strokeWidth="0.6" />
      <ellipse cx="12" cy="6" rx="8" ry="4.200" fill="#fff" opacity="0.14" />
      <g transform={badge ? 'translate(-2 -2) scale(0.9)' : undefined}>
        <Glyph {...(extra || {})} />
      </g>
      {badge ? (
        <g transform="translate(12.500 12.500) scale(0.45)">
          <circle cx="12" cy="12" r="12" fill={shade(color, -55)} />
          {GLYPHS[badge]()}
        </g>
      ) : null}
    </svg>
  )
}

// Small original bird drawing for editor tabs and the palette Core row.
export function MuleBirdIcon({ size = 16 }) {
  return (
    <svg className="st-icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7.500" fill="#e6f3fb" stroke="#1b8fd6" strokeWidth="0.8" />
      <path d="M2.800 9.500c1.600-.2 2.600-1.400 3.200-3.200C6.600 4.600 8 3.600 9.700 3.800c-.6.600-.8 1.200-.7 1.800 1.300.2 2.600.9 3.500 2.100-1 .1-1.700.4-2.200.9.300 1.500-.6 3-2.300 3.600-1.800.6-3.700-.1-4.700-1.700z" fill="#1b8fd6" />
      <path d="M5.600 10.300c1.300.6 2.900.3 3.900-.7" fill="none" stroke="#17b5b0" strokeWidth="1.100" strokeLinecap="round" />
      <path d="M2.800 9.500l-1.100 2.200 2.200-.6z" fill="#17b5b0" />
      <circle cx="9.600" cy="5.300" r="0.6" fill="#fff" />
    </svg>
  )
}

// ---------- File icons (16 x 16 box) ----------
const PAGE = 'M3 1.500h6.500L13 5v9.500H3z'

function Page({ fill = '#fff', stroke = '#8a98a6', children }) {
  return (
    <>
      <path d={PAGE} fill={fill} stroke={stroke} strokeWidth="1" strokeLinejoin="round" />
      <path d="M9.500 1.500V5H13" fill="none" stroke={stroke} strokeWidth="1" strokeLinejoin="round" />
      {children}
    </>
  )
}

function fileKind(path = '') {
  const name = String(path).split('/').pop().toLowerCase()
  const p = String(path).toLowerCase()
  if (name === 'pom.xml') return 'pom'
  if (name === 'mule-artifact.json') return 'artifact'
  if (name.endsWith('.xml') && (p.includes('src/main/mule') || p.includes('src/test/munit'))) return 'mule'
  if (name.endsWith('.xml')) return 'xml'
  if (name.endsWith('.json')) return 'json'
  if (name.endsWith('.yaml') || name.endsWith('.yml')) return 'yaml'
  if (name.endsWith('.properties')) return 'props'
  if (name.endsWith('.dwl')) return 'dwl'
  if (name.endsWith('.java')) return 'java'
  return 'plain'
}

function Label({ text, color, y = 11.500, size = 4.500 }) {
  return (
    <text x="8" y={y} textAnchor="middle" fontSize={size} fontWeight="700" fontFamily="Segoe UI, Arial, sans-serif" fill={color}>
      {text}
    </text>
  )
}

export function FileIcon({ path = '', kind = 'file', open = false, size = 16 }) {
  const wrap = (children) => (
    <svg className="st-icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      {children}
    </svg>
  )
  if (kind === 'project') {
    return wrap(
      <>
        <path d="M8 1.500l5.800 3.200v6.600L8 14.500l-5.800-3.200V4.700z" fill="#5d7b97" stroke="#3f5a74" strokeWidth="1" strokeLinejoin="round" />
        <path d="M2.400 4.800L8 8l5.600-3.200M8 8v6.200" fill="none" stroke="#a9c0d4" strokeWidth="0.8" />
        <path d="M5.600 11V7.400l1.200 1.600 1.200-1.600V11" transform="translate(0.8 0.2)" fill="none" stroke="#fff" strokeWidth="1" strokeLinejoin="round" />
      </>,
    )
  }
  if (kind === 'folder') {
    const source = /(^|\/)src\/(main|test)\/[^/]+$/.test(String(path).replace(/\\/g, '/'))
    return wrap(
      <>
        {open ? (
          <>
            <path d="M1.500 3.500h4l1.200 1.400h6.300v1.600H4.200L1.500 12.500z" fill="#e3b341" stroke="#b98a14" strokeWidth="0.8" strokeLinejoin="round" />
            <path d="M4 6.500h11l-2.700 6H1.300z" fill="#f4cd62" stroke="#b98a14" strokeWidth="0.8" strokeLinejoin="round" />
          </>
        ) : (
          <path d="M1.500 3h4.300l1.300 1.600h7.400V13H1.500z" fill="#f1c24f" stroke="#b98a14" strokeWidth="0.8" strokeLinejoin="round" />
        )}
        {source ? (
          <g transform="translate(8.500 8.500)">
            <rect width="7" height="7" rx="1" fill="#2f78b8" stroke="#fff" strokeWidth="0.8" />
            <path d="M1.800 2.800L3.500 2l1.700.8v1.900L3.500 5.500 1.800 4.700z" fill="none" stroke="#fff" strokeWidth="0.7" />
          </g>
        ) : null}
      </>,
    )
  }
  const k = fileKind(path)
  const marks = {
    mule: (
      <Page fill="#e8f3fb" stroke="#2f78b8">
        <circle cx="5.500" cy="11" r="1" fill="#1b8fd6" />
        <circle cx="10.500" cy="9" r="1" fill="#1b8fd6" />
        <circle cx="10.500" cy="12.500" r="1" fill="#1b8fd6" />
        <path d="M6.500 11l3-2M6.500 11l3 1.500" stroke="#1b8fd6" strokeWidth="0.8" fill="none" />
        <rect x="4.500" y="3.500" width="3.500" height="1.600" rx="0.5" fill="#1b8fd6" />
      </Page>
    ),
    pom: (
      <Page fill="#fff4e8" stroke="#c9722a">
        <Label text="M" color="#d9731c" y={12} size={7} />
      </Page>
    ),
    artifact: (
      <Page>
        <Label text="{ }" color="#5d7b97" y={11.500} size={5.500} />
      </Page>
    ),
    json: (
      <Page>
        <Label text="{}" color="#c9921a" y={11.500} size={6} />
      </Page>
    ),
    yaml: (
      <Page>
        <Label text="YML" color="#8e44ad" size={4.200} />
      </Page>
    ),
    props: (
      <Page>
        <path d="M5 8h6M5 10.500h6M5 13h4" stroke="#6d879c" strokeWidth="0.9" />
      </Page>
    ),
    dwl: (
      <Page fill="#eaf6ee" stroke="#3a9b5c">
        <Label text="DW" color="#2b8a4b" y={11.800} size={5.200} />
      </Page>
    ),
    java: (
      <Page>
        <Label text="J" color="#c0392b" y={12} size={7} />
      </Page>
    ),
    xml: (
      <Page>
        <path d="M6.500 8.200L4.700 10l1.800 1.800M9.500 8.200L11.300 10l-1.800 1.800" stroke="#6d879c" strokeWidth="1" fill="none" strokeLinecap="round" />
      </Page>
    ),
    plain: (
      <Page>
        <path d="M5 8h6M5 10h6M5 12h4" stroke="#aab4bd" strokeWidth="0.8" />
      </Page>
    ),
  }
  return wrap(marks[k] || marks.plain)
}

// ---------- UI icons (16 x 16 box) ----------
const L = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }

const UI = {
  new: () => (
    <>
      <path d="M3.500 1.500h5.500l3.500 3.500v9.500h-9z" fill="#fff" stroke="#6d879c" />
      <path d="M12 9.500v5M9.500 12h5" stroke="#2e9e4f" strokeWidth="1.800" fill="none" />
    </>
  ),
  save: () => (
    <>
      <path d="M2.500 2.500h9l2 2v9h-11z" fill="#4a79a8" stroke="#2f4f73" strokeWidth="0.9" strokeLinejoin="round" />
      <rect x="4.500" y="2.500" width="6" height="3.500" fill="#e8eef4" />
      <rect x="4.500" y="9" width="7" height="4.500" rx="0.5" fill="#fff" />
    </>
  ),
  saveAll: () => (
    <>
      <path d="M1.500 4.500h8l1.500 1.500v6.500h-9.500z" fill="#7d9bba" stroke="#2f4f73" strokeWidth="0.8" strokeLinejoin="round" />
      <path d="M4.500 2.500h8l1.500 1.500v7.500h-9.500z" fill="#4a79a8" stroke="#2f4f73" strokeWidth="0.9" strokeLinejoin="round" />
      <rect x="6.500" y="2.500" width="5" height="3" fill="#e8eef4" />
      <rect x="6.500" y="8" width="5.500" height="3.500" rx="0.5" fill="#fff" />
    </>
  ),
  run: () => <path d="M4.500 2.500l9 5.500-9 5.500z" fill="#2e9e4f" stroke="#1d7a38" strokeWidth="0.9" strokeLinejoin="round" />,
  debug: () => (
    <>
      <ellipse cx="8" cy="9.500" rx="3.200" ry="4" fill="#2e9e4f" stroke="#1d7a38" strokeWidth="0.8" />
      <path d="M8 5.500V14M2.500 8l2.500.8M13.500 8L11 8.800M2.500 12l2.500-1M13.500 12L11 11M6 4.500L4.500 2.500M10 4.500l1.500-2" stroke="#1d7a38" strokeWidth="1.100" fill="none" strokeLinecap="round" />
    </>
  ),
  stop: () => <rect x="3" y="3" width="10" height="10" rx="1" fill="#d9453d" stroke="#a82e28" strokeWidth="0.9" />,
  palette: () => <path d="M3 4h10M3 8h10M3 12h10" {...L} />,
  undo: () => <path d="M5.500 4L2.500 7l3 3M3 7h6.500a3.500 3.500 0 0 1 0 7H7" {...L} />,
  redo: () => <path d="M10.500 4l3 3-3 3M13 7H6.500a3.500 3.500 0 0 0 0 7H9" {...L} />,
  search: () => (
    <>
      <circle cx="6.800" cy="6.800" r="4" {...L} />
      <path d="M9.800 9.800L14 14" {...L} strokeWidth="1.800" />
    </>
  ),
  close: () => <path d="M4 4l8 8M12 4l-8 8" {...L} />,
  chevronRight: () => <path d="M6 3.500L10.500 8 6 12.500" {...L} />,
  chevronDown: () => <path d="M3.500 6L8 10.500 12.500 6" {...L} />,
  problems: () => (
    <>
      <path d="M8 2l6.500 12h-13z" fill="#fff" stroke="#d9453d" strokeWidth="1.200" strokeLinejoin="round" />
      <path d="M8 6.500v3.500M8 11.800v.01" stroke="#d9453d" strokeWidth="1.400" strokeLinecap="round" />
    </>
  ),
  console: () => (
    <>
      <rect x="1.500" y="2.500" width="13" height="11" rx="1" fill="#2b3640" stroke="#16202a" />
      <path d="M4 6l2.500 2L4 10M8 10.500h3.500" stroke="#9fe0b0" strokeWidth="1.200" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  properties: () => (
    <>
      <rect x="2" y="2.500" width="12" height="11" rx="1" fill="#fff" stroke="#6d879c" />
      <path d="M2 5.500h12M6 5.500v8M4 8h.01M4 10.500h.01M8 8h4M8 10.500h4" stroke="#6d879c" strokeWidth="1" fill="none" />
    </>
  ),
  error: () => (
    <>
      <circle cx="8" cy="8" r="6.300" fill="#d9453d" stroke="#a82e28" strokeWidth="0.8" />
      <path d="M5.500 5.500l5 5M10.500 5.500l-5 5" stroke="#fff" strokeWidth="1.500" strokeLinecap="round" />
    </>
  ),
  warning: () => (
    <>
      <path d="M8 1.800l6.500 11.700h-13z" fill="#f2b01e" stroke="#b9800a" strokeWidth="0.9" strokeLinejoin="round" />
      <path d="M8 6v3.500M8 11.300v.01" stroke="#4a3200" strokeWidth="1.500" strokeLinecap="round" />
    </>
  ),
  info: () => (
    <>
      <circle cx="8" cy="8" r="6.300" fill="#2f86d6" stroke="#1d5f9e" strokeWidth="0.8" />
      <path d="M8 7.200v4M8 4.800v.01" stroke="#fff" strokeWidth="1.600" strokeLinecap="round" />
    </>
  ),
  add: () => <path d="M8 3v10M3 8h10" stroke="#2e9e4f" strokeWidth="2" strokeLinecap="round" fill="none" />,
  delete: () => <path d="M4 4l8 8M12 4l-8 8" stroke="#d9453d" strokeWidth="2" strokeLinecap="round" fill="none" />,
  edit: () => (
    <>
      <path d="M2.500 13.500l.8-3.200 7-7 2.400 2.400-7 7z" fill="#f4cd62" stroke="#8a6410" strokeWidth="0.9" strokeLinejoin="round" />
      <path d="M9.500 4.500l2.400 2.400" stroke="#8a6410" strokeWidth="0.9" />
    </>
  ),
  refresh: () => <path d="M13 8a5 5 0 1 1-1.600-3.700M13 2.500v3h-3" {...L} />,
  clear: () => (
    <>
      <circle cx="8" cy="8" r="5.800" fill="none" stroke="#c0392b" strokeWidth="1.300" />
      <path d="M3.900 12.100l8.200-8.200" stroke="#c0392b" strokeWidth="1.300" />
    </>
  ),
  folder: () => <path d="M1.500 3h4.300l1.300 1.600h7.400V13H1.500z" fill="#f1c24f" stroke="#b98a14" strokeWidth="0.8" strokeLinejoin="round" />,
  mule: () => <MuleBirdIcon size={16} />,
  star: () => <path d="M8 1.800l1.900 4 4.300.5-3.200 3 .9 4.300L8 11.400 4.100 13.600 5 9.300l-3.200-3 4.300-.5z" fill="#f2b01e" stroke="#b9800a" strokeWidth="0.8" strokeLinejoin="round" />,
  settings: () => (
    <>
      <circle cx="8" cy="8" r="2.200" {...L} />
      <path d="M8 1.800v2M8 12.200v2M1.800 8h2M12.200 8h2M3.600 3.600L5 5M11 11l1.400 1.400M12.400 3.600L11 5M5 11l-1.400 1.400" {...L} />
    </>
  ),
  copy: () => (
    <>
      <rect x="5.500" y="5.500" width="8" height="8.500" rx="1" fill="#fff" stroke="#6d879c" />
      <path d="M10.500 3.500v-1h-8v8.500h1" fill="none" stroke="#6d879c" />
    </>
  ),
  paste: () => (
    <>
      <rect x="2.500" y="3" width="9" height="11" rx="1" fill="#e6c98a" stroke="#8a6c2a" />
      <rect x="5" y="1.800" width="4" height="2.500" rx="0.8" fill="#fff" stroke="#8a6c2a" />
      <rect x="7.500" y="6.500" width="6" height="7.500" rx="0.8" fill="#fff" stroke="#6d879c" />
    </>
  ),
  disable: () => (
    <>
      <circle cx="8" cy="8" r="5.800" fill="none" stroke="#8a949c" strokeWidth="1.400" />
      <path d="M3.900 12.100l8.200-8.200" stroke="#8a949c" strokeWidth="1.400" />
    </>
  ),
  check: () => <path d="M3 8.500l3.300 3.300L13 4.800" fill="none" stroke="#2e9e4f" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />,
}

export function UiIcon({ name, size = 16 }) {
  const draw = UI[name]
  return (
    <svg className="st-icon st-icon-ui" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      {draw ? draw() : <rect x="3.500" y="3.500" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.5" />}
    </svg>
  )
}

export const UI_ICON_NAMES = Object.keys(UI)
