// The start-to-end route through the Platform Lab: one project from its first day to production support, then the
// systems you may meet. `labs` is the core route of a step, in order; `more` names the Platform Lab groups with further
// practice. scripts/check-start-path.js fails when an id or a group name here no longer exists.

export const PATH = [
  {
    id: 'understand',
    title: 'Understand',
    goal: 'See one API go through its whole life.',
    labs: ['p-raml-to-monitoring', 'p-led-design', 'p-promote'],
    more: ['Full life cycle'],
  },
  {
    id: 'build',
    title: 'Build',
    goal: 'Write the three API layers and their error handling.',
    labs: ['p-led-system', 'p-led-process', 'p-led-experience', 'p-xml-error-handler', 'p-xml-transaction'],
    more: ['Mule XML', 'API-led project', 'Anypoint Studio'],
  },
  {
    id: 'connect',
    title: 'Connect',
    goal: 'Queues, files, SFTP, databases, email and batch.',
    labs: [
      'p-setup-anypoint-mq',
      'p-setup-sftp',
      'p-setup-azure-blob',
      'p-setup-azure-files',
      'p-setup-sqlserver',
      'p-setup-oracle',
      'p-setup-mail',
      'p-e2e-batch',
      'p-files-large-oom',
    ],
    more: ['Files, SFTP and batch', 'Databases and queues', 'ActiveMQ', 'Kafka', 'Azure Service Bus', 'Email'],
  },
  {
    id: 'release',
    title: 'Test and release',
    goal: 'MUnit and the pipeline that deploys.',
    labs: ['cicd-first-release', 'cicd-munit-gate', 'cicd-munit-mock', 'cicd-properties', 'cicd-rebuild-production'],
    more: ['CI/CD with GitHub Actions', 'Scaling and release', 'Versioning without breaking consumers'],
  },
  {
    id: 'secure',
    title: 'Secure and deploy',
    goal: 'Policies, secrets and a healthy deployment.',
    labs: ['p-api-client-credentials', 'rate-limit-order', 'p-led-secure', 'p-sec-secrets', 'rm-missing-property'],
    more: ['Security', 'Policies and quotas', 'Deployments', 'Governance and access', 'Runtime Fabric and gateways', 'Your own servers', 'Networking'],
  },
  {
    id: 'golive',
    title: 'Go live',
    goal: 'Take the project to Production.',
    labs: ['p-led-promote', 'p-golive-1', 'p-golive-10', 'p-golive-11', 'p-golive-12'],
    more: ['Brightmart go-live'],
  },
  {
    id: 'support',
    title: 'Support',
    goal: 'Find and fix what breaks after go-live.',
    labs: ['p-job-db', 'p-job-dlq', 'p-api-500', 'p-mq-poison', 'p-fail-db-pool', 'p-led-trace', 'p-chain-file-to-queue'],
    more: ['Failed jobs', 'API operations', 'More production failures', 'API-led failures', 'Observability', 'Chained incidents'],
  },
]

// optional, after step 3
export const BRANCHES = ['End to end by system', 'Salesforce and SAP', 'B2B and EDI', 'Epic and healthcare', 'HR, ITSM and CRM', 'Data and cloud']

export const PATH_IDS = PATH.flatMap((s) => s.labs)

// the first lab of the route not solved yet, looking after `after` first
export function nextOnPath(solved, after) {
  const at = PATH_IDS.indexOf(after)
  return [...PATH_IDS.slice(at + 1), ...PATH_IDS.slice(0, at + 1)].find((id) => id !== after && !solved[id]) ?? null
}
