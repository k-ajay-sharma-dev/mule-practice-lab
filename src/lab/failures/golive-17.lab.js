// Go-live part 17: the playground. The whole Brightmart landscape runs in Production (the solved state of part 16) and the
// learner sends business events through it, reads the trace of each hop, finds the record in each system, breaks one piece
// and sees which channels and scenarios stop. The screen is Landscape in the console (src/pages/anypoint/Landscape.jsx).
import { LABS as GOLIVE } from './golive.lab.js'
import { mark } from '../platform.js'
import { ask } from '../platform-kit.js'
import { runScenario } from '../landscape-run.js'
import { changeRecord } from '../landscape-lineage.js'
import { breakSteps, breakSolve } from './golive-17/break.js'
import { closingSolve, closingSteps, compareSteps, layerSteps } from './golive-17/closing.js'
import { objectSolve, objectSteps } from './golive-17/objects.js'

const LEAD = 'Lena Dorsey, integration lead'
const saved = (s) => JSON.parse(JSON.stringify(s))

// the solved state of part 16, played once and kept; taken from the registered labs when the lab starts, so no import cycle
let SOLVED = null
const solved16 = () => {
  if (!SOLVED) {
    const l = GOLIVE.find((x) => x.id === 'p-golive-16')
    SOLVED = saved(l.solve(saved(l.start())))
  }
  return structuredClone(SOLVED)
}

const okRun = (s, id) => Boolean(s.seen[`landscape:ok:${id}`]) || (s.landscape?.runs ?? []).some((r) => r.id === id && r.ok)
const run = (s, id) => runScenario(s, id).state

const intro = [
  { title: 'Read the handover', how: 'Open the Inbox from the menu under Lab tools.', done: (s) => Boolean(s.seen.inbox) },
  { title: 'Open the Landscape screen', how: 'Menu, Monitoring, Landscape. Tabs: Trace, Change data, Map, What depends on this. The environment is Production.', done: (s) => Boolean(s.seen['landscape:screen']) },
  { title: 'Send the web shop checkout', how: 'Landscape, pick Web shop checkout, Send. Read the trace from the top: every hop has its answer, its time and the correlation ID, and the records that landed show where the data went.', done: (s) => okRun(s, 'web-checkout') },
  ask(
    'Where is the reservation of the order?',
    'The checkout reserved the stock for the order. In which system, and under what, do you find it?',
    ['In the order management system, as a reservation row', 'In SAP, as a sales order of the web shop (VA03), created by inventory-sys-api', 'In Salesforce, as an Opportunity of the customer', 'In Kafka, as the first order event'],
    1,
    'The reservation is a sales order that inventory-sys-api creates in SAP with BAPI_SALESORDER_CREATEFROMDAT2. SAP counts its quantity as no longer available.',
  ),
]
const steps = [...intro, ...objectSteps(), ...breakSteps(), ...compareSteps(), ...layerSteps(), ...closingSteps()]

const lab = {
  id: 'p-golive-17',
  group: 'Brightmart go-live',
  title: 'Go-live part 17: the playground, an order through every layer and every system',
  minutes: 150,
  scenario: 'The go-live is done and the whole landscape runs in Production. Today you play with it. The Landscape screen sends a business event, a checkout, a return, an EDI order, an ADT message, through the real apps of Brightmart and shows every hop: Experience API, Process API, System API, system, with the answer, the time, the correlation ID and the record that landed in SAP, Salesforce, Kafka, the queues, the files and the mail. The API-led story: the 24 integration apps of parts 1 to 7 are the System APIs of the landscape (loyalty-crm-sys-api, sap-orders-sys-api, order-events-sys-api, stock-files-sys-api, hl7-adt-sys-api and the others) next to the 13 System APIs of the estate, and the Process and Experience APIs of parts 8 and up sit on top of them. Stop one app, rotate a secret, change a property, then send the same event again and read where it breaks and which channels you lose. The second half is data lineage: you change one piece of data at its source, a customer name, a stock count, a worker, a patient, an order, and the screen shows which app carried it, how (call, schedule, listener, event, file), what each system holds now, and which copies are stale and why.',
  start: () => {
    const s = solved16()
    return { ...s, env: 'Production', seen: {}, landscape: undefined, mail: [...s.mail.slice(-1), { t: s.clock, to: 'you@brightmart.example', subject: 'Go-live part 17: the playground', body: 'The landscape is live. Open Landscape in the menu under Monitoring. Send the checkout of the web shop and follow it through every layer. Then change data at its source on the Change data tab and read where every copy is. Then break one thing and change it again: the table shows which copies went stale.\n\nLena', source: LEAD }] }
  },
  steps,
  why: 'An integration landscape is a graph. A business event enters at a channel, goes down the Experience, Process and System layers and ends in records in several systems. Reading one trace tells you which app owns which connector and credential, where the time goes, and which record to look for in which system. Breaking a piece and sending the same event again tells you its blast radius: the scenarios that call it stop, the others do not, and a partial success leaves records behind that a retry must tolerate.',
  docs: 'https://docs.mulesoft.com/general/api-led-connectivity',
  solve(start) {
    let s = mark(mark(start, 'inbox'), 'landscape:screen')
    s = run(s, 'web-checkout')
    s = objectSolve(s, changeRecord, mark)
    s = breakSolve(s)
    return closingSolve(s)
  },
  answers: Object.fromEntries(steps.map((st, i) => [i, st.right]).filter(([, r]) => r !== undefined)),
}

export const LABS = [lab]
