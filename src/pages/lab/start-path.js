// The core route through the Platform Lab: one project from its first day to production support, in seven steps. The
// list suggests the next lab of it, and an open lab on the route offers the one after. `labs` is in order.
// scripts/check-start-path.js fails when an id here no longer exists.

export const PATH = [
  {
    id: 'understand',
    title: 'Understand',
    labs: ['p-raml-to-monitoring', 'p-led-design', 'p-promote'],
  },
  {
    id: 'build',
    title: 'Build',
    labs: ['p-led-system', 'p-led-process', 'p-led-experience', 'p-xml-error-handler', 'p-xml-transaction'],
  },
  {
    id: 'connect',
    title: 'Connect',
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
  },
  {
    id: 'release',
    title: 'Test and release',
    labs: ['cicd-first-release', 'cicd-munit-gate', 'cicd-munit-mock', 'cicd-properties', 'cicd-rebuild-production'],
  },
  {
    id: 'secure',
    title: 'Secure and deploy',
    labs: ['p-api-client-credentials', 'rate-limit-order', 'p-led-secure', 'p-sec-secrets', 'rm-missing-property'],
  },
  {
    id: 'golive',
    title: 'Go live',
    labs: ['p-led-promote', 'p-golive-1', 'p-golive-10', 'p-golive-11', 'p-golive-12'],
  },
  {
    id: 'support',
    title: 'Support',
    labs: ['p-job-db', 'p-job-dlq', 'p-api-500', 'p-mq-poison', 'p-fail-db-pool', 'p-led-trace', 'p-chain-file-to-queue'],
  },
]

export const PATH_IDS = PATH.flatMap((s) => s.labs)

// the first lab of the route not solved yet, looking after `after` first
export function nextOnPath(solved, after) {
  const at = PATH_IDS.indexOf(after)
  return [...PATH_IDS.slice(at + 1), ...PATH_IDS.slice(0, at + 1)].find((id) => id !== after && !solved[id]) ?? null
}
