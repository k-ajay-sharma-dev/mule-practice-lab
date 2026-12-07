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

// ---------- Mule Core glyphs: flat white art, as Studio draws it on the canvas and in the palette ----------
// Drawn in the 24 x 24 box of the circle. `small` is the palette size, where Studio draws a simpler picture of some.
const C = (d, extra) => P(d, { strokeWidth: 1.2, strokeLinecap: 'butt', strokeLinejoin: 'miter', ...extra })
const PALE = { opacity: 0.55 }
const dot = (cx, cy, r = 1.4) => <circle key={`${cx} ${cy}`} cx={cx} cy={cy} r={r} fill="#fff" stroke="none" />
const solid = (d, extra) => <path d={d} fill="#fff" stroke="none" {...extra} />
const word = (text, y, fontSize) => (
  <text x="12" y={y} textAnchor="middle" fontSize={fontSize} fontWeight="600" fontFamily="Segoe UI, Arial, sans-serif" fill="#fff" stroke="none">
    {text}
  </text>
)
// drawings for which no picture of Studio was found keep their earlier, slightly smaller form
const kept = (children) => <g transform="translate(1.2 1.2) scale(0.9)">{children}</g>

// the three batch components share a frame with dotted sides
const batchFrame = (
  <>
    {C('M7.5 6.6h10v2.2M17.5 15.2v2.2h-10')}
    {[
      [6, 8.9],
      [6, 11.4],
      [6, 13.9],
      [16.9, 10.2],
      [16.9, 12.8],
    ].map(([x, y]) => (
      <rect key={`${x} ${y}`} x={x} y={y} width="1.2" height="1.2" fill="#fff" />
    ))}
  </>
)
const dottedRing = <circle cx="12" cy="12" r="6.4" fill="none" stroke="#fff" strokeWidth="1.1" strokeLinecap="round" strokeDasharray="0.1 2.5" />
const ringArc = C('M12 5.6a6.4 6.4 0 0 1 6.4 6.4', { strokeWidth: 1.1 })
// the picture of a module that has none of its own: a ring open on the right, with a plug in the middle
const plug = (
  <>
    {C('M15.4 8.4A5 5 0 1 0 15.4 15.6', { strokeWidth: 1.4 })}
    {C('M5 12h2', { strokeWidth: 1.5 })}
    {C('M12 12h6', { strokeWidth: 1.6 })}
    {dot(12, 12, 2)}
  </>
)
const letterV = solid('M6.8 8.2h2.9l2.3 5 2.3-5h2.9L13.2 16.8h-2.4z')
const openSquare = (d) => C(d, PALE)
const outUp = (
  <>
    {openSquare('M12.5 7H7v10h10v-2.5')}
    {C('M11 12.5h5V8')}
    {solid('M16 5.2l2.8 3.4h-5.6z')}
  </>
)

const CORE_GLYPHS = {
  batchAggregator: () => (
    <>
      {batchFrame}
      {C('M12 8.8v4.4')}
      {solid('M9.4 12.4h5.2L12 15.4z')}
    </>
  ),
  batchJob: () => (
    <>
      {batchFrame}
      {C('M10.2 9v6M13.6 9v6', { strokeWidth: 1.4 })}
    </>
  ),
  batchStep: () => (
    <>
      {batchFrame}
      {C('M10.2 9v6', { strokeWidth: 1.4 })}
      {C('M13.6 9v6', { strokeWidth: 1.4, ...PALE })}
    </>
  ),
  businessEvent: () => (
    <>
      {dottedRing}
      {ringArc}
      {C('M11 8.4v5h3.4')}
      {solid('M14 11.5l2.6 1.9-2.6 1.9z')}
    </>
  ),
  scheduler: () => (
    <>
      {dottedRing}
      {ringArc}
      {C('M11.4 8.6v4.6h3.6', { strokeWidth: 1.4 })}
    </>
  ),
  transform: () => transformGlyph,
  flowRef: ({ small }) => (
    <>
      {solid(small ? 'M4.8 11h3V8.8L11.8 12l-4 3.2V13h-3z' : 'M4.8 11.2h2.6V9.4L10.4 12l-3 2.6v-1.8H4.8z')}
      {small ? (
        C('M13.4 6.8h4.8v10.4h-4.8z', { strokeWidth: 1.3, opacity: 0.85 })
      ) : (
        <>
          {C('M11.8 6.6h7.4v10.8h-7.4z', { strokeWidth: 0.5, ...PALE })}
          {C('M13.6 12h3.8M17.4 8.8h-2v6.4h2', { strokeWidth: 0.6 })}
          {dot(13.6, 12, 0.9)}
          {dot(17.4, 8.8, 0.9)}
          {dot(17.4, 12, 0.9)}
          {dot(17.4, 15.2, 0.9)}
        </>
      )}
    </>
  ),
  logger: () => C('M7 8h10M7 12h7M7 16h10', { strokeWidth: 1.8 }),
  parseTemplate: () => plug,
  setPayload: ({ small }) =>
    small ? (
      <>
        {solid('M10.7 5.5h2.6v5.2h2.4L12 14.9l-3.7-4.2h2.4z')}
        {C('M6.5 17.3h3.6M11.4 17.3h6.1', { strokeWidth: 1.4 })}
      </>
    ) : (
      <>
        {C('M10 8.4H6.8v9.4h10.4V8.4H14')}
        {C('M12 4.8v4.4')}
        {solid('M9.8 8.4h4.4L12 11z')}
        {C('M8.6 12.6h2.2m.9 0h3.7M8.6 14.4h4.2m.9 0h1.7M8.6 16.2h1.6m.9 0h4.3', { strokeWidth: 0.9 })}
      </>
    ),
  setVariable: ({ small }) =>
    small ? (
      letterV
    ) : (
      <>
        {C('M12 5v4.4', { strokeWidth: 1.4 })}
        {solid('M9.4 8.6h5.2L12 11.6z')}
        {word('var', 18, 7.6)}
      </>
    ),
  // the palette of Studio shows the same V as for Set Variable; the large drawing is our own
  removeVariable: ({ small }) =>
    small ? (
      letterV
    ) : (
      <>
        {C('M9.8 5.4l4.4 4.4M14.2 5.4L9.8 9.8', { strokeWidth: 1.4 })}
        {word('var', 18, 7.6)}
      </>
    ),
  errorHandler: () => (
    <>
      {openSquare('M7 8.4V6.6h10v1.8M7 15.6v1.8h10v-1.8')}
      {solid('M10.9 8.4h2.2l-.3 5.2h-1.6zM10.9 14.6h2.2v1.6h-2.2z')}
    </>
  ),
  onErrorContinue: () => (
    <>
      {openSquare('M14.5 9V7H7v10h7.5v-2')}
      {C('M11 12h5')}
      {solid('M15.2 9.2L18.8 12l-3.6 2.8z')}
    </>
  ),
  onErrorPropagate: () => outUp,
  raiseError: () => outUp,
  choice: () => (
    <>
      {C('M7.4 12l3.4-4.6h6M7.4 12l3.4 4.6h6', { strokeWidth: 0.9 })}
      {C('M9.6 12h5', { strokeWidth: 0.9, strokeDasharray: '1.6 1' })}
      {dot(7, 12, 1.7)}
      {dot(17, 7.4)}
      {dot(15.8, 12)}
      {dot(17, 16.6)}
    </>
  ),
  scatterGather: () => (
    <>
      {C('M7.6 6v12', { strokeWidth: 0.9, strokeDasharray: '1.2 1.2' })}
      {C('M7.6 12h9M10 7.4l7 4.6-7 4.6', { strokeWidth: 0.9 })}
      {dot(7.6, 6, 1.3)}
      {dot(7.6, 12, 1.9)}
      {dot(7.6, 18, 1.3)}
      {dot(17.2, 12, 1.9)}
    </>
  ),
  firstSuccessful: () => (
    <>
      {C('M7 12l3-4.8h5M7 12l3 4.8h6', { strokeWidth: 1 })}
      {C('M9.4 12h5', { strokeWidth: 1, strokeDasharray: '2 1', ...PALE })}
      {C('M16 5.8l2.6 2.6m0-2.6L16 8.4M15.2 10.7l2.6 2.6m0-2.6l-2.6 2.6', { strokeWidth: 0.8, ...PALE })}
      {dot(7, 12, 1.8)}
      {dot(17, 16.8, 1.6)}
    </>
  ),
  roundRobin: () => (
    <>
      {C('M7.6 12.4a3.4 3.4 0 1 0 1-2.6', { strokeWidth: 1 })}
      {solid('M5.4 13.4l2.1-3 2.2 3z')}
      {C('M11.6 6h4M15 12.4h4M11.6 18h4', { strokeWidth: 1.3 })}
      {dot(11.8, 6, 1.5)}
      {dot(15.4, 12.4, 1.5)}
      {dot(11.8, 18, 1.5)}
    </>
  ),
  async: () => (
    <>
      <path d="M4.8 16.6h1.4m1.6 0H16M11.4 16.6V8H16" fill="none" stroke="#fff" strokeWidth="1.3" />
      {solid('M15.4 5.4L18.8 8l-3.4 2.6zM15.4 14l3.4 2.6-3.4 2.6z')}
    </>
  ),
  cache: () => (
    <>
      {C('M6.4 6.4h11.2v11.2H6.4z')}
      {C('M8.6 9.4h6.8M8.6 14.6h6.8')}
      {C('M8.6 12h6.8', PALE)}
    </>
  ),
  forEach: () => (
    <>
      {C('M12 6.6h5.4v10.8H6.6v-2.6')}
      {C('M6.6 6v1.4M6.6 9v1.4M8.4 6.6h1.4', { strokeWidth: 1.3 })}
      {C('M6.6 14.8V12h4')}
      {solid('M10 9.4l3.4 2.6-3.4 2.6z')}
    </>
  ),
  // no picture of Studio found for this one
  parallelForEach: () =>
    kept(
      <>
        {C('M6 5.500v13', { strokeWidth: 1.6 })}
        {C('M9 7h9M15.800 4.800L18 7l-2.200 2.200M9 12h9M15.800 9.800L18 12l-2.200 2.200M9 17h9M15.800 14.800L18 17l-2.200 2.200', { strokeWidth: 1.6 })}
      </>,
    ),
  try: () => (
    <>
      <path d="M9.4 6.6h8v10.8h-8" fill="none" stroke="#fff" strokeWidth="1.3" strokeDasharray="1.3 1.5" />
      {C('M5 12h6')}
      {solid('M10.4 9.4l3.4 2.6-3.4 2.6z')}
    </>
  ),
  untilSuccessful: () => (
    <>
      {C('M10.4 6.6h7v10.8h-10v-3')}
      {C('M7 6v1.6M7 9.4V11M8.2 6.6h1.2', { strokeWidth: 1.3 })}
      {solid('M5 15.4l2.4-3 2.4 3z')}
      {C('M9.6 11.8l2 2 3.4-4')}
    </>
  ),
  flow: () => (
    <>
      {C('M7 12h4.6M16.6 7.4h-5v9.2h5', { strokeWidth: 1.4 })}
      {dot(6.8, 12, 1.8)}
      {dot(16.8, 7.4, 1.8)}
      {dot(16.8, 16.6, 1.8)}
    </>
  ),
  subFlow: () => (
    <>
      {C('M14.4 9.4V6.6H7v10.8h7.4v-2.8', { strokeWidth: 1.3, ...PALE })}
      {C('M10.8 9.8h7v4.4h-7z', { strokeWidth: 1.6 })}
    </>
  ),
  apikitRouter: () => plug,
  idempotent: () => solid('M5.6 6.8h12.8L13.4 13v5h-2.8v-5zM9.4 8.6 12 11.8l2.6-3.2z', { fillRule: 'evenodd' }),
  osStore: () =>
    kept(
      <>
        {tray}
        {C('M12 4.500v10M9 11.500l3 3 3-3', { strokeWidth: 1.8 })}
      </>,
    ),
  osRetrieve: () =>
    kept(
      <>
        {tray}
        {C('M12 15V5M9 8l3-3 3 3', { strokeWidth: 1.8 })}
      </>,
    ),
  osRemove: () =>
    kept(
      <>
        {tray}
        {C('M9 6l6 7M15 6l-6 7', { strokeWidth: 1.8 })}
      </>,
    ),
  osContains: () =>
    kept(
      <>
        {tray}
        <circle cx="11.200" cy="9.200" r="3.600" {...S} strokeWidth="1.600" />
        {C('M13.800 11.800l2.700 2.700', { strokeWidth: 1.8 })}
      </>,
    ),
}
const tray = P('M5 12.500V19h14v-6.500', { strokeWidth: 1.6 })

// Core component types: [colour, glyph]. They are drawn as flat circles.
const CORE_COLORS = {
  component: '#5c66f8',
  scope: '#188ce8',
  error: '#bd1b38',
  router: '#f0bd24',
  transformer: '#17b865',
}

const CORE = {
  'batch-aggregator': ['scope', 'batchAggregator'],
  'batch-job': ['scope', 'batchJob'],
  'batch-step': ['scope', 'batchStep'],
  'custom-business-event': ['component', 'businessEvent'],
  'dynamic-evaluate': ['component', 'transform'],
  'flow-ref': ['component', 'flowRef'],
  idempotent: ['component', 'idempotent'],
  logger: ['component', 'logger'],
  'os-store': ['component', 'osStore'],
  'os-retrieve': ['component', 'osRetrieve'],
  'os-remove': ['component', 'osRemove'],
  'os-contains': ['component', 'osContains'],
  'parse-template': ['component', 'parseTemplate'],
  'raise-error': ['error', 'raiseError'],
  'apikit-router': ['component', 'apikitRouter'],
  scheduler: ['component', 'scheduler'],
  'error-handler': ['error', 'errorHandler'],
  'on-error-continue': ['error', 'onErrorContinue'],
  'on-error-propagate': ['error', 'onErrorPropagate'],
  choice: ['router', 'choice'],
  'first-successful': ['router', 'firstSuccessful'],
  'round-robin': ['router', 'roundRobin'],
  'scatter-gather': ['router', 'scatterGather'],
  async: ['scope', 'async'],
  cache: ['scope', 'cache'],
  flow: ['scope', 'flow'],
  foreach: ['scope', 'forEach'],
  'parallel-foreach': ['scope', 'parallelForEach'],
  'sub-flow': ['scope', 'subFlow'],
  try: ['scope', 'try'],
  'until-successful': ['scope', 'untilSuccessful'],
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

// a module without a picture of its own, such as Validation, is drawn as a blue plug with no circle behind it
function ModuleIcon({ type, size }) {
  return (
    <svg className="st-icon" width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={type}>
      <g fill="none" stroke="#1f9fda" strokeWidth="2.6">
        <path d="M18.6 6A9 9 0 1 0 18.6 18" />
        <path d="M0.8 12h3.6" strokeWidth="3.2" />
      </g>
      <g fill="none" stroke="#12759d">
        <circle cx="11.6" cy="12" r="2.7" strokeWidth="2.4" />
        <path d="M14 12h9" strokeWidth="2.6" />
      </g>
    </svg>
  )
}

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
  if (type === 'validation') return <ModuleIcon type="validation" size={size} />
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
      <svg className="st-icon" width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={String(type)} style={{ overflow: 'visible' }}>
        <circle cx="12" cy="12" r="12" fill={CORE_COLORS[tone]} />
        <Core small={size <= 20} />
        {/* on the canvas a source carries a small white badge on its lower edge */}
        {type === 'scheduler' && size >= 40 && (
          <>
            <circle cx="12" cy="23.6" r="3" fill="#fff" />
            <path d="M10.3 23.6h3.2m-1.2-1.2 1.2 1.2-1.2 1.2" fill="none" stroke="#7a7a7a" strokeWidth="0.5" strokeLinecap="round" strokeLinejoin="round" />
          </>
        )}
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
