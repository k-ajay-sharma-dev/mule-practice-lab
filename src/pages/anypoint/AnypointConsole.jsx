import { lazy, Suspense, useContext, useEffect, useRef, useState } from 'react'
import { useKeepClear } from '../../lib/keepClear.js'
import { advance, dayText, ENVS, finishDeploys, HOUR, MINUTE, nextJob } from '../../lab/platform.js'
import { hasSide, sideView } from '../../lab/platform-sides.js'
import { Btn } from './parts.jsx'
import PageGuard from './PageGuard.jsx'
import { LabNav } from '../lab/lab-nav.js'
import { decodePlace, encodePlace } from './console-route.js'
import { DEPLOY_MS, DeployToast } from './deploy-progress.jsx'
import '../lab/lab-toolbar.css'
import './anypoint.css'
import '../lab/platform-skin.css'
import './skins/anypoint-home.css'

// Each product page is downloaded the first time it is opened, so the console itself opens faster.
const page = (load, name = 'default') => lazy(() => load().then((m) => ({ default: m[name] })))
const ApiManager = page(() => import('./ApiManager.jsx'))
const DesignCenter = page(() => import('./DesignCenter.jsx'))
const Exchange = page(() => import('./Exchange.jsx'))
const Monitoring = page(() => import('./Monitoring.jsx'))
const RuntimeManager = page(() => import('./RuntimeManager.jsx'))
const ApiClient = page(() => import('./Tools.jsx'), 'ApiClient')
const Backends = page(() => import('./Tools.jsx'), 'Backends')
const Inbox = page(() => import('./Tools.jsx'), 'Inbox')
const Studio = page(() => import('./StudioInConsole.jsx'))
const AnypointMQ = page(() => import('./AnypointMQ.jsx'))
const DataCenter = page(() => import('./Servers.jsx'), 'DataCenter')
const KafkaUI = page(() => import('./KafkaUI.jsx'))
const SftpClient = page(() => import('./SftpClient.jsx'))
const BlobStorage = page(() => import('./AzurePortal.jsx'), 'BlobStorage')
const FileShares = page(() => import('./AzurePortal.jsx'), 'FileShares')
const KeyVault = page(() => import('./AzurePortal.jsx'), 'KeyVault')
const DbConsole = page(() => import('./DbConsole.jsx'))
const MailServer = page(() => import('./MailServer.jsx'))
const ServiceBus = page(() => import('./ServiceBus.jsx'))
const JmsBroker = page(() => import('./JmsBroker.jsx'))
const PrivateSpaces = page(() => import('./PrivateSpaces.jsx'))
const FlowEditor = page(() => import('./FlowEditor.jsx'))
const BatchMonitor = page(() => import('./BatchMonitor.jsx'))
const Visualizer = page(() => import('./Visualizer.jsx'))
const Salesforce = page(() => import('./Salesforce.jsx'))
const SapGui = page(() => import('./SapGui.jsx'))
const Splunk = page(() => import('./Splunk.jsx'))
const RuntimeFabric = page(() => import('./RuntimeFabric.jsx'))
const FlexGateway = page(() => import('./FlexGateway.jsx'))
const PartnerManager = page(() => import('./PartnerManager.jsx'))
const Governance = page(() => import('./Governance.jsx'))
const AccessManagement = page(() => import('./AccessManagement.jsx'))
const ReleaseBoard = page(() => import('./ReleaseBoard.jsx'))
const SecureProps = page(() => import('./SecureProps.jsx'))
const CapacityPlanner = page(() => import('./CapacityPlanner.jsx'))
const EpicFhir = page(() => import('./EpicFhir.jsx'))
const Hl7Engine = page(() => import('./Hl7Engine.jsx'))
const Workday = page(() => import('./Workday.jsx'))
const ServiceNow = page(() => import('./ServiceNow.jsx'))
const Snowflake = page(() => import('./Snowflake.jsx'))
const AwsConsole = page(() => import('./AwsConsole.jsx'))
const Dynamics = page(() => import('./Dynamics.jsx'))
const Shopify = page(() => import('./Shopify.jsx'))
const MerchHub = page(() => import('./MerchHub.jsx'))
const Landscape = page(() => import('./Landscape.jsx'))
const Jira = page(() => import('./Jira.jsx'))
const GitHub = page(() => import('./GitHub.jsx'))
const ApiManagerScreen = page(() => import('../lab/ApiManagerScreen.jsx'))
const ExchangeScreen = page(() => import('../lab/ExchangeScreen.jsx'))
const RuntimeManagerScreen = page(() => import('../lab/RuntimeManagerScreen.jsx'))

// Focused drills that go deeper into one product. Each keeps its own practice data, apart from the console's.
const drill = (Screen, text) =>
  function Drill({ go }) {
    return (
      <main className="pc-main pc-drill">
        <p className="pc-drill-note">
          {text} This drill has its own practice data, so nothing here changes the console's apps and APIs.{' '}
          <button type="button" className="pc-link" onClick={() => go({ product: 'Home' })}>
            Back to home
          </button>
        </p>
        <div className="lab-skin-light pc-drill-body">
          <Screen />
        </div>
      </main>
    )
  }

const PRODUCTS = {
  'Design Center': DesignCenter,
  Exchange,
  'API Manager': ApiManager,
  'Runtime Manager': RuntimeManager,
  MQ: AnypointMQ,
  Monitoring,
  Visualizer,
  'Anypoint Studio': Studio,
  'API client': ApiClient,
  Backends,
  Inbox,
  'Data center': DataCenter,
  Kafka: KafkaUI,
  'SFTP and FTP': SftpClient,
  'Azure Blob Storage': BlobStorage,
  'Azure Files': FileShares,
  'Azure Key Vault': KeyVault,
  'Databases': DbConsole,
  'Mail server': MailServer,
  'Azure Service Bus': ServiceBus,
  ActiveMQ: JmsBroker,
  'Private spaces': PrivateSpaces,
  'Flow editor': FlowEditor,
  'Batch jobs': BatchMonitor,
  Salesforce: Salesforce,
  SAP: SapGui,
  Splunk: Splunk,
  'Runtime Fabric': RuntimeFabric,
  'Flex Gateway': FlexGateway,
  'Partner Manager': PartnerManager,
  'API Governance': Governance,
  'Access Management': AccessManagement,
  'Change and release': ReleaseBoard,
  'Secure properties tool': SecureProps,
  'Capacity planner': CapacityPlanner,
  'Epic (FHIR)': EpicFhir,
  'HL7 interfaces': Hl7Engine,
  Workday: Workday,
  ServiceNow: ServiceNow,
  Snowflake: Snowflake,
  AWS: AwsConsole,
  'Dynamics and SharePoint': Dynamics,
  Shopify: Shopify,
  'Merchandise Hub': MerchHub,
  Landscape,
  Jira,
  GitHub,
  'Policy test bench': drill(ApiManagerScreen, 'Apply policies in order, then send requests and see which policy decides.'),
  'Deployment drill': drill(RuntimeManagerScreen, 'Deploy with properties, scale, read the logs and roll back.'),
  'Exchange versioning': drill(ExchangeScreen, 'Publish versions, change their lifecycle and see which numbers stay reserved.'),
}
const MENU = [
  ['APIs', [['Design Center', 'Design, mock and publish API specifications.'], ['Exchange', 'Discover and share assets.'], ['API Manager', 'Manage, secure and watch API instances.'], ['Partner Manager', 'B2B partners, AS2 and EDI message tracking.'], ['API Governance', 'Rulesets, profiles and API conformance.']]],
  ['Runtimes and release', [['Runtime Manager', 'Deploy and manage applications.'], ['Runtime Fabric', 'Runtime Fabric clusters: nodes, pods and events.'], ['Flex Gateway', 'Self-managed gateways in front of APIs.'], ['Private spaces', 'CloudHub 2.0 networking: static IPs, VPN, DNS and firewall.'], ['Batch jobs', 'Batch job instances, steps and failed records.'], ['Change and release', 'Change tickets, approvals and release plans.']]],
  ['Monitoring', [['Landscape', 'Send a business event through every layer and system, and see what depends on what.'], ['Visualizer', 'The map of your applications.'], ['Monitoring', 'Dashboards, alerts and logs.'], ['Splunk', 'Search the logs that apps forward.']]],
  ['Messaging', [['MQ', 'Anypoint MQ: queues, exchanges and client apps.'], ['ActiveMQ', 'Apache ActiveMQ Classic and Artemis brokers for JMS: queues, topics, durable subscribers.'], ['Kafka', 'Apache Kafka: brokers, topics, consumer groups and schemas.'], ['Azure Service Bus', 'Queues, topics, subscriptions and sessions.'], ['Mail server', 'SMTP and IMAP mailboxes.']]],
  ['Files and data', [['SFTP and FTP', 'A file transfer client on the SFTP and FTP servers.'], ['Azure Blob Storage', 'Containers, blobs, SAS tokens and access keys.'], ['Azure Files', 'File shares of the storage account.'], ['Databases', 'SQL Server and Oracle: query, sessions, locks, plans.'], ['Snowflake', 'Warehouses, stages, loads and queries.']]],
  ['Business systems', [['Salesforce', 'Salesforce Setup, objects, API usage, Bulk jobs and events.'], ['SAP', 'SAP GUI: IDocs, BAPIs and RFC destinations.'], ['Workday', 'Workers, business processes, reports and integration users.'], ['ServiceNow', 'Incidents, the Table API, users and ACLs.'], ['Dynamics and SharePoint', 'Dataverse tables, SharePoint sites and Entra app registrations.'], ['Shopify', 'Store admin, webhooks, apps and API limits.'], ['Merchandise Hub', 'Merchandise planning: items, plan against actual, order proposals, allocations and interfaces.']]],
  ['Healthcare', [['Epic (FHIR)', 'Bayview Health Epic: FHIR R4 resources and backend apps.'], ['HL7 interfaces', 'HL7 v2 over MLLP: connections, messages, ACKs.']]],
  ['Cloud and security', [['AWS', 'S3, SQS, SNS and IAM.'], ['Azure Key Vault', 'Secrets, versions and access policies.'], ['Access Management', 'Business groups, users, roles and connected apps.'], ['Secure properties tool', 'Encrypt and decrypt property values with a key.']]],
  ['Lab tools', [['Jira', 'The team board: tickets, sub-tasks, comments and the sprint.'], ['GitHub', 'The repositories of the apps: branches, pull requests, Actions and secrets.'], ['API client', 'Send requests.'], ['Inbox', 'Mail that alerts send.'], ['Anypoint Studio', 'Build and fix Mule apps: import an API, edit flows, commit and push.'], ['Flow editor', 'The Mule configuration XML of an app.'], ['Backends', 'Stop or slow a system.'], ['Data center', 'Your Windows servers: files, PowerShell and the link to Anypoint.'], ['Capacity planner', 'Pick vCores and replicas for a load and a budget.']]],
  ['Practice drills', [['Policy test bench', 'Policy order, quotas and the headers a request gets.'], ['Deployment drill', 'Properties, replicas, logs and rollback.'], ['Exchange versioning', 'Versions, lifecycle and reserved numbers.']]],
]
// What the product menu shows for a search: each group with the products whose name, group or text has every word
function menuMatches(find) {
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return MENU
  return MENU.map(([group, list]) => [group, list.filter(([p, text]) => words.every((w) => `${p} ${group} ${text}`.toLowerCase().includes(w)))]).filter(([, list]) => list.length)
}

function MenuSearch({ find, setFind, open, close, current }) {
  const groups = menuMatches(find)
  const first = groups[0]?.[1][0]?.[0]
  return (
    <>
      <input
        type="search"
        className="ap-drawer-find"
        placeholder="Search products"
        aria-label="Search products"
        value={find}
        autoFocus
        onChange={(e) => setFind(e.target.value)}
        onKeyDown={(e) => {
          // Enter opens the first match; Escape clears the search, then closes the menu
          if (e.key === 'Enter' && first) open(first)
          if (e.key === 'Escape') {
            e.preventDefault()
            if (find) setFind('')
            else close()
          }
        }}
      />
      {groups.map(([name, list]) => (
        <div key={name}>
          <b>{name}</b>
          {list.map(([p, text]) => (
            <button key={p} type="button" title={text} className={p === current ? 'on' : ''} onClick={() => open(p)}>
              <Badge name={p} /> {p}
            </button>
          ))}
        </div>
      ))}
      {!groups.length && <p className="pc-empty ap-drawer-none">No product matches "{find}".</p>}
    </>
  )
}

const COLOR = {
  'Policy test bench': '#0b827c',
  'Deployment drill': '#2e5bba',
  Kafka: '#231f20',
  'SFTP and FTP': '#b5332e',
  'Azure Blob Storage': '#0078d4',
  'Azure Files': '#0062ad',
  'Azure Key Vault': '#5c2d91',
  'Azure Service Bus': '#0072c6',
  ActiveMQ: '#8a3b12',
  Databases: '#a4262c',
  'Mail server': '#3a6b35',
  'Private spaces': '#1f4e79',
  'Flow editor': '#3d4f6b',
  'Batch jobs': '#6b4fa3',
  Salesforce: '#00a1e0',
  SAP: '#0a6ed1',
  Splunk: '#65a637',
  'Runtime Fabric': '#326ce5',
  'Flex Gateway': '#0b827c',
  'Partner Manager': '#7a3e9d',
  'API Governance': '#5a4fcf',
  'Access Management': '#3d4f6b',
  'Change and release': '#9b4d00',
  'Secure properties tool': '#525f7f',
  'Capacity planner': '#2e5bba',
  'Epic (FHIR)': '#c8102e',
  'HL7 interfaces': '#a4343a',
  Workday: '#f38b00',
  ServiceNow: '#62d84e',
  Snowflake: '#29b5e8',
  AWS: '#ff9900',
  'Dynamics and SharePoint': '#0078d4',
  Shopify: '#5e8e3e',
  'Merchandise Hub': '#7a4b9d',
  Jira: '#0c66e4',
  Landscape: '#0f6e84',
  GitHub: '#24292f',
  'Exchange versioning': '#0176d3', 'Design Center': '#0b5cab', Exchange: '#0176d3', 'API Manager': '#0b827c', 'Runtime Manager': '#2e5bba', MQ: '#7f56d9', Monitoring: '#1b6fd0', Visualizer: '#0f6e84', Backends: '#8a4b08', 'Data center': '#00539b', 'Anypoint Studio': '#525f7f', 'API client': '#b86e00', Inbox: '#525f7f' }
export const Badge = ({ name }) => (
  <span className="pc-badge" style={{ background: COLOR[name] ?? '#0176d3' }} aria-hidden="true">
    {name.split(' ').map((w) => w[0].toUpperCase()).join('').slice(0, 2)}
  </span>
)

// the systems that keep a Production side of their own in a lab state (platform-sides.js), by product
const SIDED = { SAP: 'sap', Workday: 'workday', ServiceNow: 'servicenow', Shopify: 'shopify', 'Partner Manager': 'b2b', 'Merchandise Hub': 'merch' }
const PRD = 'Production'

// `onChange` takes an updater. `guide` is drawn beside the pages, for a lab.
// start opens a product instead of the home page; bare leaves out the Anypoint header and menu (the Systems tab)
// `ticket` is the Jira ticket of a lab ({ issue, steps, done }), shown on the Jira board
// `onBack` shows a button back to the list of labs in full screen, where the page around the console is hidden
// `route` ({ at, popped, go }) keeps the page in the address; only the console the learner looks at gets one
export default function AnypointConsole({ state, onChange: update, guide, title, start, bare, onBack, ticket, route, onPipeline }) {
  const [place, setPlaceNow] = useState(() => decodePlace(route?.at) ?? { product: start ?? 'Home' })
  // the pages seen before, for the Back button: each move to another page adds the page it leaves
  const [trail, setTrail] = useState([])
  const placeNow = useRef(place)
  placeNow.current = place
  const setPlace = (next) => {
    const from = placeNow.current
    const to = typeof next === 'function' ? next(from) : next
    if (JSON.stringify(to) === JSON.stringify(from)) return
    setTrail((t) => [...t.slice(-49), from])
    placeNow.current = to
    setPlaceNow(to)
    route?.go(encodePlace(to))
  }
  // the browser's Back and Forward, or a link, change the address: show that page
  useEffect(() => {
    if (!route) return
    const next = decodePlace(route.at) ?? (route.popped ? { product: start ?? 'Home' } : null)
    if (!next || encodePlace(next) === encodePlace(placeNow.current)) return
    placeNow.current = next
    setPlaceNow(next)
  }, [route?.at, route?.popped])
  function back() {
    const to = trail.at(-1)
    if (!to) return
    setMenu(false)
    setEnvs(false)
    setTrail((t) => t.slice(0, -1))
    placeNow.current = to
    setPlaceNow(to)
    route?.go(encodePlace(to))
  }
  const backTitle = trail.length ? 'Back to the page before' : 'No page before this one'
  const [menu, setMenu] = useState(false)
  // the Inbox opened beside the page, over a dialog too
  const [mailOpen, setMailOpen] = useState(false)
  const guideRef = useKeepClear()
  useEffect(() => {
    const toggle = () => setMailOpen((v) => !v)
    window.addEventListener('pc-toggle-inbox', toggle)
    return () => window.removeEventListener('pc-toggle-inbox', toggle)
  }, [])
  // the search at the top of the product menu: a name, a group or a word of what the product does
  const [find, setFind] = useState('')
  useEffect(() => {
    if (!menu) setFind('')
  }, [menu])
  const [full, setFull] = useState(false)
  const [showGuide, setShowGuide] = useState(() => place.product !== 'Anypoint Studio')
  useEffect(() => {
    setShowGuide(place.product !== 'Anypoint Studio')
  }, [place.product])
  const [envs, setEnvs] = useState(false)
  // in Studio the lab bar and the platform header are folded away until asked for, so the editor gets their height
  const inStudio = place.product === 'Anypoint Studio'
  const [bars, setBars] = useState(false)
  useEffect(() => {
    setBars(false)
    const toggle = () => setBars((v) => !v)
    window.addEventListener('pc-toggle-bars', toggle)
    return () => window.removeEventListener('pc-toggle-bars', toggle)
  }, [inStudio])
  // per product, the side of the system on screen: Sandbox, or Production when the lab has one
  const [sides, setSides] = useState({})
  const root = useRef(null)
  const labNav = useContext(LabNav)
  const starting = state.apps.some((a) => a.status === 'Starting')

  useEffect(() => {
    if (!starting) return undefined
    const timer = setTimeout(() => update(finishDeploys), DEPLOY_MS)
    return () => clearTimeout(timer)
  }, [starting, update])

  useEffect(() => {
    if (!full) return undefined
    const key = (e) => e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.pc-modal, .jr-modal') && setFull(false)
    document.addEventListener('keydown', key)
    document.documentElement.classList.add('pc-locked')
    return () => {
      document.removeEventListener('keydown', key)
      document.documentElement.classList.remove('pc-locked')
    }
  }, [full])

  useEffect(() => {
    root.current?.querySelector('.pc-main')?.scrollTo(0, 0)
  }, [place])

  function go(next) {
    setMenu(false)
    setEnvs(false)
    if (next.env && next.env !== state.env) update((s) => ({ ...s, env: next.env }))
    // the ID of a new API instance is known only after the state has changed
    setPlace((p) => ({ product: p.product, ...next }))
  }
  const setEnv = (env) => {
    update((s) => ({ ...s, env }))
    setEnvs(false)
    setPlace((p) => ({ product: p.product }))
  }
  const Page = PRODUCTS[place.product]
  const sideKey = SIDED[place.product]
  const sided = Boolean(sideKey) && hasSide(state, sideKey)
  const onPrd = sided && sides[place.product] === PRD
  const pageState = onPrd ? sideView(state, PRD) : state
  const pageUpdate = onPrd ? (fn) => update((s) => sideView(fn(sideView(s, PRD)), PRD)) : update
  const shown = place.lastApi ? { product: place.product, api: state.lastApi } : place
  const job = nextJob(state)
  const move = (ms) => update((s) => advance(s, ms))
  const unread = state.mail.filter((m) => m.t > (state.seen.inbox ?? -1)).length

  return (
    <div ref={root} className={`pc-skin pc-shell${full ? ' pc-full' : ''}`}>
      {(!inStudio || bars) && (
      <div className="lab-bar">
        <div className="lab-bar-in">
          {labNav ??
            (full && onBack && (
              <div className="lab-bar-group">
                <button type="button" className="lab-btn" onClick={() => (setFull(false), onBack())}>
                  ← All labs
                </button>
              </div>
            ))}
          {/* the lab's own controls, kept out of the product's header */}
          <div className="lab-bar-group">
            <button type="button" className="lab-btn pc-back" disabled={!trail.length} onClick={back} title={backTitle}>
              ← Back
            </button>
            {!bare && (
              <button type="button" className="lab-btn" aria-expanded={mailOpen} onClick={() => setMailOpen(!mailOpen)}>
                Inbox{unread > 0 ? ` (${unread})` : ''}
              </button>
            )}
          </div>
          <div className="lab-bar-group" role="group" aria-label="Lab clock">
            <span className="lab-bar-label">Lab clock</span>
            <b className="lab-bar-time">{dayText(state.clock)}</b>
            <span className="lab-seg" role="group" aria-label="Move the lab clock" title="Move the lab clock">
              {[['+1 min', MINUTE], ['+5 min', 5 * MINUTE], ['+15 min', 15 * MINUTE], ['+1 hour', HOUR]].map(([label, ms]) => (
                <button key={label} type="button" className="lab-btn" onClick={() => move(ms)}>
                  {label}
                </button>
              ))}
              <button type="button" className="lab-btn" disabled={job === null} title={job === null ? 'No schedule is enabled' : `Move to the next job: ${dayText(job)}`} onClick={() => move(job - state.clock)}>
                Next job
              </button>
            </span>
          </div>
          <div className="lab-bar-group lab-bar-view" role="group" aria-label="View">
            {guide && (
              <button type="button" className="lab-btn" onClick={() => setShowGuide(!showGuide)}>
                {showGuide ? (inStudio ? 'Hide task' : 'Hide steps') : inStudio ? 'Show task' : 'Show steps'}
              </button>
            )}
            <button type="button" className="lab-btn" title={full ? 'Exit full screen (Esc)' : undefined} onClick={() => setFull(!full)}>
              {full ? 'Exit full screen' : 'Full screen'}
            </button>
            {inStudio && (
              <button type="button" className="lab-btn" onClick={() => setBars(false)}>
                ▲ Hide lab bar
              </button>
            )}
          </div>
        </div>
      </div>
      )}
      {/* Studio folds the bar away, but moving between labs stays in reach */}
      {inStudio && !bars && !full && labNav && (
        <div className="lab-bar">
          <div className="lab-bar-in">{labNav}</div>
        </div>
      )}
      {!bare && (!inStudio || bars) && (
      <header className="pc-top ap-top">
        <button type="button" className="pc-burger" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          ☰
        </button>
        {place.product !== 'Home' && <Badge name={place.product} />}
        <b className="pc-grow">{place.product === 'Home' ? 'Anypoint Platform' : place.product}</b>
        <span className="pc-org ap-top-org" title="Business group">Brightmart Lab</span>
        <span className="pc-avatar ap-top-me" title="Your profile" aria-hidden="true">
          YO
        </span>
      </header>
      )}
      <DeployToast state={state} />
      <div className={`pc-body${guide && showGuide ? ' with-guide' : ''}`}>
        <div className="pc-page">
          {menu && (
            <nav className="pc-drawer ap-drawer" aria-label="Products">
              <button type="button" className={`ap-drawer-home${place.product === 'Home' ? ' on' : ''}`} onClick={() => { setMenu(false); setPlace({ product: 'Home' }) }}>
                Anypoint Platform
              </button>
              <MenuSearch
                find={find}
                setFind={setFind}
                open={(p) => {
                  setMenu(false)
                  setPlace({ product: p })
                }}
                close={() => setMenu(false)}
                current={place.product}
              />
              {onPipeline && !find && (
                <div>
                  <b>Deployments</b>
                  <button type="button" onClick={() => { setMenu(false); onPipeline() }}>
                    <Badge name="CI/CD" /> CI/CD pipeline
                  </button>
                </div>
              )}
            </nav>
          )}
          {envs && (
            <div className="pc-envs" role="dialog" aria-label="Environments">
              <b>Select an environment</b>
              {ENVS.map((e) => (
                <button key={e} type="button" className={e === state.env ? 'on' : ''} onClick={() => setEnv(e)}>
                  {e}
                </button>
              ))}
              <Btn onClick={() => setEnvs(false)}>Cancel</Btn>
            </div>
          )}
          {Page ? (
            <PageGuard key={place.product} name={place.product}>
            <Suspense fallback={<main className="pc-main"><p className="pc-empty">Opening {place.product}.</p></main>}>
              {sided && (
                <div className="pc-sidesw" role="group" aria-label={`Side of ${place.product}`}>
                  <span>System of</span>
                  {['Sandbox', PRD].map((e) => (
                    <button key={e} type="button" className={(onPrd ? PRD : 'Sandbox') === e ? 'on' : ''} aria-pressed={(onPrd ? PRD : 'Sandbox') === e} onClick={() => setSides((x) => ({ ...x, [place.product]: e }))}>
                      {e}
                    </button>
                  ))}
                </div>
              )}
              <Page key={onPrd ? 'prd' : 'sbx'} state={pageState} update={pageUpdate} place={shown} go={go} openEnv={() => setEnvs(!envs)} ticket={ticket} />
            </Suspense>
            </PageGuard>
          ) : (
            <Home go={setPlace} title={title} />
          )}
        </div>
        {guide && showGuide && (
          <aside ref={guideRef} className="pc-guide">
            {!bare && (
              <div className="pc-guide-mail">
                <button type="button" className="lab-btn" aria-expanded={mailOpen} onClick={() => setMailOpen(!mailOpen)}>
                  {mailOpen ? 'Close Inbox' : unread > 0 ? `Inbox (${unread})` : 'Inbox'}
                </button>
              </div>
            )}
            {guide}
          </aside>
        )}
        {mailOpen && (
          <aside className="pc-inbox" aria-label="Inbox">
            <div className="pc-inbox-bar">
              <b>Inbox</b>
              <button type="button" className="lab-btn" onClick={() => setMailOpen(false)}>
                Close
              </button>
            </div>
            <div className="pc-inbox-body">
              <Suspense fallback={<p className="pc-empty">Opening the Inbox.</p>}>
                <Inbox state={state} update={update} go={go} />
              </Suspense>
            </div>
          </aside>
        )}
      </div>
    </div>
  )
}

function Home({ go, title }) {
  const [find, setFind] = useState('')
  const q = find.trim().toLowerCase()
  const groups = MENU.map(([name, list]) => [name, q ? list.filter(([p, text]) => `${name} ${p} ${text}`.toLowerCase().includes(q)) : list]).filter(([, list]) => list.length)
  const first = groups[0]?.[1][0]?.[0]
  return (
    <main className="pc-main pc-home ap-home">
      <div className="pc-hello">
        <div>
          <h2>{title ?? 'Welcome'}</h2>
          <p>Choose a product to start. Every page works on the same practice environment.</p>
        </div>
        <input
          type="search"
          className="pc-home-find"
          placeholder="Find a product, for example Kafka or SAP"
          aria-label="Find a product"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && first && go({ product: first })}
        />
      </div>
      <div className="pc-home-grid">
        {groups.map(([name, list]) => (
          <section key={name}>
            <h3>{name}</h3>
            {list.map(([p, text]) => (
              <button key={p} type="button" title={text} onClick={() => go({ product: p })}>
                <Badge name={p} />
                <span>
                  <b>{p}</b>
                  <small>{text}</small>
                </span>
              </button>
            ))}
          </section>
        ))}
        {!groups.length && <p className="pc-empty">No product matches "{find}".</p>}
      </div>
    </main>
  )
}
