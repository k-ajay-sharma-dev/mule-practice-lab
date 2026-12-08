// Builds the tree of the Mule Palette from the catalog: Core categories and one node per module.
import { COMPONENTS } from '../../flow/catalog.js'

// module name by component type prefix, named like the Studio modules
const MODULES = [
  ['http-', 'HTTP'],
  ['db-', 'Database'],
  ['file-', 'File'],
  ['ftp-', 'FTP'],
  ['sftp-', 'SFTP'],
  ['email-', 'Email'],
  ['jms-', 'JMS'],
  ['vm-', 'VM'],
  ['kafka-', 'Kafka'],
  ['mq-', 'Anypoint MQ'],
  ['sqs-', 'Amazon SQS'],
  ['sns-', 'Amazon SNS'],
  ['sb-', 'Azure Service Bus'],
  ['s3-', 'Amazon S3'],
  ['azure-', 'Azure Blob Storage'],
  ['wsc-', 'Web Service Consumer'],
  ['sf-', 'Salesforce'],
  ['sap-', 'SAP'],
  ['wd-', 'Workday'],
  ['json-', 'JSON'],
  ['xml-', 'XML'],
  ['apikit-', 'APIkit'],
  ['os-', 'Object Store'],
  ['validation', 'Validation'],
  ['idempotent', 'Validation'],
]

const CORE_ORDER = ['Batch', 'Components', 'Endpoints', 'Error handling', 'Flow control', 'Scopes', 'Transformers']

function moduleOf(type) {
  const hit = MODULES.find(([p]) => type.startsWith(p))
  return hit ? hit[1] : null
}

function coreCategory(type, def) {
  if (def.group === 'errors') return 'Error handling'
  if (def.group === 'routers') return 'Flow control'
  if (type === 'batch-job' || type === 'batch-aggregator') return 'Batch'
  if (def.group === 'scopes') return 'Scopes'
  if (type === 'scheduler') return 'Endpoints'
  if (['transform', 'set-payload', 'set-variable', 'remove-variable'].includes(type)) return 'Transformers'
  if (def.group === 'core') return 'Components'
  return null
}

// Flow, Sub Flow and Error Handler are blocks of the canvas: they are dragged from the palette, as in Anypoint Studio
export const BLOCKS = ['flow', 'sub-flow', 'error-handler']

const item = (type) => ({ type, label: COMPONENTS[type].label, kind: COMPONENTS[type].kind })

export function buildTree() {
  const core = Object.fromEntries(CORE_ORDER.map((c) => [c, []]))
  core['Error handling'].push({ type: 'error-handler', label: 'Error Handler', kind: 'block' })
  // a Batch Step is a part of a Batch Job: dropped on one, it adds a step to it
  core.Batch.push({ type: 'batch-step', label: 'Batch Step', kind: 'step' })
  core.Scopes.push({ type: 'flow', label: 'Flow', kind: 'block' }, { type: 'sub-flow', label: 'Sub Flow', kind: 'block' })
  const modules = {}
  for (const [type, def] of Object.entries(COMPONENTS)) {
    const cat = coreCategory(type, def)
    const mod = cat ? null : moduleOf(type)
    if (cat) core[cat].push(item(type))
    else if (mod) (modules[mod] ??= []).push(item(type))
    else if (def.group === 'core') core.Components.push(item(type))
    else (modules[def.group] ??= []).push(item(type))
  }
  const rank = (i) => (i.kind === 'source' ? 0 : 1)
  const sortItems = (l) => l.sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label))
  return {
    core: CORE_ORDER.map((name) => ({ name, items: sortItems(core[name]) })).filter((c) => c.items.length),
    modules: Object.keys(modules)
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ name, items: sortItems(modules[name]) })),
  }
}
