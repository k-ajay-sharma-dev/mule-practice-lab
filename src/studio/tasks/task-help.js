// "How to do it" for one line of a build task: which file and flow, which palette components, and the model XML of that part.
// Everything is read from the model answer of the task (fixedFiles), so it always agrees with what the check accepts.

import { checkFix } from '../lab-task.js'

// XML element -> the name in the Mule Palette
const PALETTE = {
  'flow-ref': 'Flow Reference', 'set-variable': 'Set Variable', 'set-payload': 'Set Payload', logger: 'Logger',
  choice: 'Choice', 'scatter-gather': 'Scatter-Gather', foreach: 'For Each', 'parallel-foreach': 'Parallel For Each',
  'until-successful': 'Until Successful', try: 'Try', async: 'Async', 'raise-error': 'Raise Error',
  'on-error-continue': 'On Error Continue', 'on-error-propagate': 'On Error Propagate', 'error-handler': 'Error Handler',
  'ee:transform': 'Transform Message', 'http:request': 'HTTP Request', 'http:listener': 'HTTP Listener', scheduler: 'Scheduler',
  'db:select': 'Database Select', 'db:insert': 'Database Insert', 'db:update': 'Database Update', 'db:bulk-insert': 'Database Bulk insert',
  'anypoint-mq:publish': 'Anypoint MQ Publish', 'anypoint-mq:ack': 'Anypoint MQ Ack', 'anypoint-mq:nack': 'Anypoint MQ Nack',
  'batch:job': 'Batch Job', 'batch:step': 'Batch Step', 'batch:aggregator': 'Batch Aggregator',
}

const short = (path) => path.split('/').pop()
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// takes the common indent off a block cut out of a file
function tidy(block) {
  const lines = block.replace(/\r/g, '').split('\n')
  const indents = lines.slice(1).filter((l) => l.trim()).map((l) => l.length - l.trimStart().length)
  const cut = indents.length ? Math.min(...indents) : 0
  return [lines[0].trimStart(), ...lines.slice(1).map((l) => l.slice(cut))].join('\n')
}

const flowBlock = (text, name) => new RegExp(`[ \\t]*<(sub-flow|flow)\\s+name="${esc(name)}"[\\s\\S]*?</\\1>`).exec(text)?.[0]
const componentsIn = (xml) => [...new Set([...xml.matchAll(/<([\w-]+(?::[\w-]+)?)[\s/>]/g)].map((m) => PALETTE[m[1]]).filter(Boolean))]

// check: { label, in?, flow? } of the task; files: the model answer. -> [{ file, flow?, xml, components }]
export function helpFor(check, files) {
  if (!check || !files) return []
  const all = Object.entries(files)
  const out = []
  const add = (path, xml, flow) => out.push({ file: short(path), flow, xml: tidy(xml), components: componentsIn(xml) })

  if (check.flow) {
    for (const [path, text] of all) {
      const block = flowBlock(text, check.flow)
      if (block) add(path, block, check.flow)
    }
    return out
  }
  if (check.in) {
    for (const [path, text] of all) if (path.includes(check.in)) add(path, text.trim())
    return out
  }
  // a failure case names its error type: show where it is raised and where it is handled
  const type = /\b[A-Z][A-Z-]*:[A-Z_]+/.exec(check.label)?.[0]
  if (type) {
    for (const [path, text] of all) {
      for (const m of text.matchAll(/[ \t]*<(sub-flow|flow)\s+name="([^"]+)"[\s\S]*?<\/\1>/g)) {
        if (new RegExp(`<raise-error[^>]*"${esc(type)}"`).test(m[0])) add(path, m[0], m[2])
      }
      for (const m of text.matchAll(/[ \t]*<(on-error-continue|on-error-propagate)\b[^>]*>[\s\S]*?<\/\1>/g)) {
        if (m[0].slice(0, m[0].indexOf('>')).includes(type)) add(path, m[0])
      }
    }
  }
  // otherwise the model file that satisfies the line on its own
  if (!out.length) {
    const found = all.find(([path, text]) => checkFix([check], { [path]: text })[0].pass)
    if (found) add(found[0], found[1].trim())
  }
  return out
}
