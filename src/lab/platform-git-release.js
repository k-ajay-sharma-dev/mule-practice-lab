// The last step of a lab that deploys an application: the team's way to release it. Studio commits to Git, a pull request
// is reviewed and merged, and the deploy-sandbox job of the release workflow sends the app to Sandbox. Nobody deploys by
// hand after the first time. withRelease adds the step to a lab and makes the lab's solution do it, so every lab that
// deploys an app ends the same way. The pull request model is github.js, the page is the GitHub of the console.
import { approve, createBranch, merge, openPullRequest, reposOf } from './github.js'
import { finishDeploys } from './platform.js'
import { STUDIO_LAB_IDS } from './studio-task-labs.js'

// a pull request merged into main whose release run deployed the app without an error
const releasedIn = (state) => Object.values(state.github?.repos ?? {}).some((r) => (r.prs ?? []).some((p) => p.status === 'merged' && p.deploy?.app && !p.deploy.error))

export const releaseStep = {
  title: 'Release it through Git and the pipeline',
  how: 'In a real team nobody deploys by hand after the first time. Open GitHub from the console menu, then the repository of the app. Create a branch with a commit that holds your change (the property file and the project) and start the commit message with the ticket key. Open a pull request, press Approve as the reviewer, then Merge. The release workflow builds the jar and its deploy-sandbox job sends it to Sandbox with the settings the app has. Open the pull request and read the run.',
  done: releasedIn,
}

// the moves of a person who releases every Sandbox app the lab changed through a pull request
export function releaseAll(end, start) {
  const had = new Set(start.apps.filter((a) => a.env === 'Sandbox').map((a) => `${a.name}:${a.config}`))
  const changed = new Set(end.apps.filter((a) => a.env === 'Sandbox' && a.status === 'Running' && !had.has(`${a.name}:${a.config}`)).map((a) => a.name))
  let s = end
  for (const repo of reposOf(end).filter((r) => r.apps.some((a) => a.env === 'Sandbox' && changed.has(a.name)))) {
    const branch = `BM-100-release-${repo.name}`
    s = createBranch(s, repo.name, branch, `BM-100: release ${repo.name} to Sandbox`)
    s = openPullRequest(s, repo.name, { branch, title: `BM-100: release ${repo.name}`, body: 'The settings and the project, reviewed.' })
    const id = s.github.repos[repo.name].prs.at(-1).id
    s = approve(s, repo.name, id)
    s = finishDeploys(merge(s, repo.name, id))
  }
  return s
}

// Three kinds of lab. Most end with the release step above. Some have no Sandbox app of their own to release (a design,
// Production only, hybrid or governance lab): they stay as they are. In some the proof steps read what the running app did
// after the fix, and a new deployment starts that proof again: they end with a question about the same release instead.
// check-platform fails for a lab that is in none of the three, so a new lab has to be sorted.
export const NO_RELEASE = new Set([
  ...STUDIO_LAB_IDS,
  'p-api-client-credentials',
  'p-promote', 'p-led-trace', 'p-led-down', 'p-led-contract', 'p-led-promote', 'p-job-disabled', 'p-job-overlap',
  'p-job-timezone', 'p-api-429', 'p-api-attack', 'p-fail-mock-url-prod', 'p-ver-semver-bump',
  'p-hyb-cluster-scheduler', 'p-hyb-version-mismatch', 'p-sec-ip-allowlist', 'p-net-vpn-dns',
  'p-flex-gateway-policy', 'p-flex-gateway-down', 'p-b2b-edi-850', 'p-b2b-997-missing', 'p-gov-ruleset',
  'p-gov-conformance', 'p-access-roles', 'p-access-connected-app', 'p-sec-props-key', 'p-rel-blue-green',
  'p-rel-canary', 'p-b2b-setup', 'p-snowflake-warehouse', 'p-snowflake-merge', 'p-shopify-webhooks-removed',
  'p-golive-8', 'p-golive-10', 'p-golive-11', 'p-golive-12', 'p-golive-13', 'p-golive-14', 'p-golive-15',
  'p-golive-16', 'p-golive-18', 'p-golive-19', 'p-golive-20', 'p-golive-21', 'p-golive-22', 'p-golive-23', 'p-golive-24', 'p-golive-25', 'p-golive-26', 'p-golive-27', 'p-golive-28', 'p-golive-29', 'p-golive-30', 'p-golive-31', 'p-golive-32','p-golive-33',
])

export const ASK_RELEASE = new Set([
  'p-fail-duplicate-orders', 'p-fail-retry-storm', 'p-fail-led-breaking-change', 'p-fail-led-stale-cache',
  'p-fail-led-pii-exposure', 'p-fail-mq-ack-timeout', 'p-fail-jwt-key-rotation', 'p-ver-side-by-side',
  'p-ver-minor-in-place', 'p-ver-deprecate-retire', 'p-ver-app-rollback', 'p-ver-dependency-impact',
  'p-hyb-register', 'p-hyb-server-group', 'p-files-sftp-double-pickup', 'p-files-sftp-partial-file',
  'p-files-sftp-archive', 'p-mq-fifo-order', 'p-mq-dlq-redrive', 'p-mq-poison', 'p-sec-oauth-external', 'p-sec-mtls',
  'p-kafka-consumer-lag', 'p-kafka-rebalance', 'p-kafka-min-isr', 'p-db-console-blocking', 'p-db-console-plan',
  'p-net-static-ip', 'p-mail-imap-listener', 'p-mail-attachments', 'p-sb-sessions', 'p-sb-dead-letter',
  'p-jms-transaction', 'p-jms-durable', 'p-xml-error-handler', 'p-xml-transaction', 'p-chain-db-to-api',
  'p-chain-mail-to-kafka', 'p-amq-prefetch', 'p-amq-store-full', 'p-amq-failover', 'p-sf-api-limits',
  'p-sf-upsert-extid', 'p-sf-cdc', 'p-sap-idoc-stuck', 'p-sap-bapi-commit', 'p-rtf-oomkilled', 'p-ch2-replica-state',
  'p-ch2-capacity', 'p-logs-forwarding', 'p-obs-tracing', 'p-sf-login', 'p-sf-jwt-bearer', 'p-sf-lock-row',
  'p-sf-platform-events', 'p-sf-soql-paging', 'p-sf-composite', 'p-setup-key-vault', 'p-sf-setup', 'p-splunk-setup',
  'p-epic-jwt', 'p-epic-paging', 'p-hl7-duplicates', 'p-hl7-sequence', 'p-wd-raas-paging', 'p-wd-isu-password',
  'p-wd-effective-date', 'p-snow-dedupe', 'p-snow-paging', 'p-snow-rate-limit', 'p-snowflake-load-history',
  'p-aws-sqs-visibility', 'p-aws-sns-filter', 'p-graph-throttle', 'p-graph-dataverse-upsert', 'p-graph-setup',
  'p-shopify-hmac', 'p-shopify-cost', 'p-shopify-oversell', 'p-shopify-setup', 'p-golive-6',
])

const releaseAsk = {
  title: 'Where the fix belongs',
  ask: 'The fix works in Sandbox because you changed the app in Runtime Manager. What does the team do next?',
  options: [
    'Nothing. Runtime Manager is now the source of truth for the settings',
    'Commit the change, the project and the property files, on a branch, open a pull request for review, and let the pipeline deploy it, so Git and Sandbox say the same thing',
    'Export the jar from Studio and upload it to each environment by hand',
    'Ask the platform team to copy the settings into the next environment',
  ],
  right: 1,
  reason: 'Git is the record of what runs. A change made only in Runtime Manager is lost the next time the pipeline deploys, and nobody reviewed it. A branch, a pull request with a review and the pipeline give one history, the same jar in every environment and a way back.',
}

export function withRelease(lab) {
  if (NO_RELEASE.has(lab.id)) return lab
  if (ASK_RELEASE.has(lab.id)) return { ...lab, steps: [...lab.steps, releaseAsk], answers: { ...lab.answers, [lab.steps.length]: releaseAsk.right } }
  // the pull request step is not added any more: it was the same busywork at the end of almost every lab and taught nothing
  // that the lab itself was about. releaseStep and releaseAll stay for a lab that wants to ask for it on purpose.
  return lab
}
