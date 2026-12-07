// Anypoint Studio inside the troubleshooting labs. The lab has a Studio project that holds the flow with the fault: the
// learner opens it in Studio, finds the cause in the XML and fixes it. The Task tab says what the symptom is and lists what the
// fixed files must look like; each line ticks when the project meets it. The lab's own steps (the properties, the redeploy,
// the proof) stay as they are: this step is the part of the diagnosis that happens in the code.
//
// One entry for each lab, in a file of src/lab/studio-fix/ (one file for each group of labs):
//   'p-lab-id': {
//     after:  the title of the step of the lab after which the Studio step goes,
//     app:    the name of the Studio project (the Mule application of the lab, for example 'order-history-sync'),
//     title:  the title of the new step (default: 'Find the cause in Studio and fix the flow'),
//     how:    what the learner does in this step, in the style of the lab (no code of the fix),
//     brief:  the text of the Task tab: the symptom and what the flow must do after the fix, but not the fix itself,
//     xml:    the Mule XML of the flow with the fault (the elements of the file, without <mule>); none when the fault is in a file
//             of the project that is not a flow,
//     files:  { path: text } the other files of the project with the fault (config.yaml, log4j2.xml, pom.xml), optional,
//     fixedFiles: { path: text } the same files, fixed (shown by "Show the model answer"), optional,
//     fixed:  the same flow, fixed (shown by "Show the model answer"),
//     checks: [{ label, has?, not?, in? }]: the fixed files must match every `has` regular expression and no `not`; `in` names
//             the file (a part of its path, for example 'config.yaml') the check reads, the Mule files when it is not given,
//   }
import { markStudioTask } from './platform.js'
import { insertStep } from './studio-infuse.js'
import { wrapMule } from '../studio/lab-task.js'
import { runnable } from './studio-project.js'
import { FIX as jobsApi } from './studio-fix/jobs-api.js'
import { FIX as failures } from './studio-fix/failures.js'
import { FIX as filesDb } from './studio-fix/files-db.js'
import { FIX as messaging } from './studio-fix/messaging.js'
import { FIX as systems } from './studio-fix/systems.js'
import { FIX as cloud } from './studio-fix/cloud.js'
import { FIX as setupFiles } from './studio-fix/setup-files.js'
import { FIX as setupMessaging } from './studio-fix/setup-messaging.js'
import { FIX as setupSystems } from './studio-fix/setup-systems.js'
import { FIX as led } from './studio-fix/led.js'
import { FIX as ledMore } from './studio-fix/led-more.js'
import { FIX as moreJobs } from './studio-fix/more-jobs.js'
import { FIX as moreMessaging } from './studio-fix/more-messaging.js'
import { FIX as moreSystems } from './studio-fix/more-systems.js'
import { FIX as configOps } from './studio-fix/config-ops.js'
import { FIX as configSecurity } from './studio-fix/config-security.js'
import { FIX as configConnectors } from './studio-fix/config-connectors.js'

const WRITTEN = { ...jobsApi, ...failures, ...filesDb, ...messaging, ...systems, ...cloud, ...setupFiles, ...setupMessaging, ...setupSystems, ...led, ...ledMore, ...moreJobs, ...moreMessaging, ...moreSystems, ...configOps, ...configSecurity, ...configConnectors }

// The checks are written the way the model answer is written. Valid XML can differ from it: attributes in another order,
// single quotes, a doc:name or doc:id on an element, <x></x> for <x/>. loosen() rewrites a pattern so that all of these pass.
const ATTR_AT = /^( |\\s\+|\\s\*|\[\^>\]\*\??)?([A-Za-z][\w:-]*)(=|\\s\*=\\s\*)/

// the rest of a tag up to its ">": quoted values are read whole, so there is one way to match and a failing line stays
// fast (\x22 and \x27 are the two quotes)
const REST = String.raw`(?:\x22[^\x22<]*\x22|\x27[^\x27<]*\x27|[^<>\x22\x27])*`

// the quoted value at the start of s, up to its closing quote: [value, length with the quotes], or null when it stays open
function valueAt(s) {
  if (s[0] !== '"') return null
  let depth = 0
  let inClass = false
  for (let i = 1; i < s.length && depth >= 0; i++) {
    const c = s[i]
    if (c === '\\') i++
    else if (inClass) inClass = c !== ']'
    else if (c === '[') inClass = true
    else if (c === '(') depth++
    else if (c === ')') depth--
    else if (c === '"' && !depth) return [s.slice(1, i), i + 1]
  }
  return null
}

// the attributes written one after the other at the start of s, as lookaheads: [pattern, how many, length read]
function attributesAt(s) {
  let out = ''
  let n = 0
  let at = 0
  for (let m; (m = ATTR_AT.exec(s.slice(at))) && (n || m[1] !== undefined);) {
    n++
    at += m[0].length
    const v = valueAt(s.slice(at))
    const named = `[^<]*?\\s${m[2]}\\s*=\\s*`
    // a value the pattern does not close is read from its place in the tag
    if (!v) {
      out += named
      break
    }
    out += `(?=${named}"${v[0]}")`
    at += v[1]
  }
  return [out, n, at]
}

export function loosen(pattern) {
  let s = pattern
    .replace(/(^|\?:)cron expression=/g, '$1<cron expression=')
    // the opening tag of a flow as flowHas() writes it
    .replace(/<\(\?:sub-\)\?flow\\s\+name="((?:\\.|[^"\\])*)"/g, (_, name) => `<(?:sub-)?flow(?![\\w.-])(?=[^<]*?\\sname\\s*=\\s*"${name}")${REST}>`)
  let out = ''
  while (s) {
    const tag = /^<([A-Za-z][\w:.-]*)/.exec(s)
    // two or more attributes written without their element
    const bare = !tag && /^[A-Za-z][\w-]*="/.test(s) && !/[\w:<-]$/.test(out)
    const [looks, n, len] = tag ? attributesAt(s.slice(tag[0].length)) : bare ? attributesAt(` ${s}`) : ['', 0, 0]
    if (tag ? n : n > 1) {
      s = s.slice(tag ? tag[0].length + len : len - 1)
      out += (tag ? `${tag[0]}(?![\\w.-])` : '<[\\w:.-]+') + looks
      // what follows is the end of the tag: read over its attributes to reach it
      if (/^( ?\/?>| <|\\s\*\/?>)/.test(s)) out += REST
    } else {
      out += s[0]
      s = s.slice(1)
    }
  }
  // escapes and character classes are read whole, so nothing is changed inside them
  return out.replace(/(<[A-Za-z][\w:.-]*)\[\^>\]\*>/g, (_, tagName) => `${tagName}${REST}>`).replace(/\\.|\[(?:\\.|[^\]\\])*\]|<[A-Za-z][\w:.-]*>|\/>|["']/g, (m) => {
    // an element the pattern writes without attributes may have a doc:name
    if (m.length > 2 && m[0] === '<') return `${m.slice(0, -1)}(?![\\w.-])${REST}>`
    if (m === '"' || m === "'") return `["']` // either quote, in XML and in DataWeave
    if (m === '/>') return '(?:/>|>\\s*</[\\w:.-]+>)' // a self-closed element may be written with a closing tag
    if (m === '[^>]') return '[^<]' // another attribute may hold a ">"
    return m === '[^"]' ? '[^"<]' : m
  })
}

// the canvas rewrites a file with the settings it has fields for, so a setting typed in the XML can be lost there
const WHERE = 'Make your change in the Configuration XML tab under the editor. The canvas has fields for only some settings, and a change made there rewrites the file without the others.'

const readyToCheck = (cfg) => cfg.checks
  ? { ...cfg, brief: `${cfg.brief}\n\n${WHERE}`, checks: cfg.checks.map((c) => ({ ...c, ...(c.has && { has: loosen(c.has) }), ...(c.not && { not: loosen(c.not) }) })) }
  : cfg

export const STUDIO_FIX = Object.fromEntries(Object.entries(WRITTEN).map(([id, cfg]) => [id, readyToCheck(cfg)]))

const POM = (name) => `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${name}</artifactId>\n  <version>1.0.0</version>\n  <packaging>mule-application</packaging>\n</project>\n`

const EMPTY = '<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core"\n      xmlns:doc="http://www.mulesoft.org/schema/mule/documentation">\n\n</mule>\n'

// An entry with `checks` is a fix task (the project holds the fault). An entry without `checks` is a build task (a setup lab):
// the project is empty and `xml` is the model answer, the flow the team writes. Studio lists its components and ticks each one.
export const isBuild = (cfg) => !cfg.checks

const projectOf = (cfg) => ({
  name: cfg.app,
  assetId: cfg.app,
  version: '1.0.0',
  raml: '',
  autodiscovery: null,
  jar: null,
  files: {
    [`src/main/mule/${cfg.app}.xml`]: isBuild(cfg) || !cfg.xml ? EMPTY : wrapMule(cfg.xml),
    'src/main/resources/config.yaml': 'http:\n  port: "8081"\n',
    'pom.xml': POM(cfg.app),
    'mule-artifact.json': '{\n  "minMuleVersion": "4.6.0"\n}\n',
    ...cfg.files,
  },
})

const stepOf = (cfg) => ({
  title: cfg.title ?? (isBuild(cfg) ? 'Build the flow in Studio' : 'Find the cause in Studio and fix the flow'),
  how: cfg.how,
  done: (s) => Boolean(s.studio?.find((p) => p.name === cfg.app)?.taskDone),
})

export function infuseStudioFix(lab) {
  const cfg = STUDIO_FIX[lab.id]
  if (!cfg) return lab
  const { steps, answers } = insertStep(lab, cfg.after, stepOf(cfg))
  return {
    ...lab,
    steps,
    ...(answers && { answers }),
    start() {
      const s = lab.start()
      s.studio = [...(s.studio ?? []).filter((p) => p.name !== cfg.app), projectOf(cfg)]
      s.studioTasks = { ...s.studioTasks, [cfg.app]: isBuild(cfg) ? { brief: cfg.brief, xml: cfg.xml } : { brief: cfg.brief, checks: cfg.checks, fixed: cfg.fixed ?? '', fixedFiles: cfg.fixedFiles, ...(cfg.build && { build: true }), ...runnable(cfg) } }
      return s
    },
    solve: (start) => markStudioTask(lab.solve(start), cfg.app),
  }
}