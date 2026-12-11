// GitHub of the lab team: the organization brightmart-foods with one repository per Mule application of the console.
// The repositories hold what a real one holds around the code: the README, the POM with the deploy settings, the
// property files, the release workflow, the secrets and the branch rule. The flows themselves are not written out.
// The history comes from the console: every configuration Runtime Manager applied is a commit and a workflow run.
// Merging a pull request deploys the app to Sandbox again, as the deploy-sandbox job of the release workflow does.
// Your own branches and pull requests live in state.github, so they are saved with the lab.
import { builtPackage } from './studio-build.js'
import { appNamed, DAY, deployApp, MINUTE, packageJar } from './platform.js'

export const ORG = 'brightmart-foods'
export const REVIEWER = 'Daniel Ortiz'
const GROUP = 'com.brightmart'

// the version in a jar name: orders-sapi-2.1.0-mule-application.jar gives 2.1.0
export const versionOf = (jar) => jar?.match(/-(\d+\.\d+\.\d+(?:-SNAPSHOT)?)-mule-application\.jar$/)?.[1] ?? '1.0.0'

// one repository per application name; the apps of every environment add their history to it
export function reposOf(state) {
  const by = new Map()
  for (const a of state.apps) {
    const name = a.pkg && a.pkg !== 'api' ? a.pkg : a.name
    const r = by.get(name) ?? { name, apps: [] }
    r.apps.push(a)
    by.set(name, r)
  }
  for (const [name, own] of Object.entries(state.github?.repos ?? {})) if (!by.has(name) && own.created) by.set(name, { name, apps: [] })
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name))
}
export const repoOf = (state, name) => reposOf(state).find((r) => r.name === name)
const own = (state, name) => state.github?.repos?.[name] ?? { branches: [], prs: [], commits: [] }

// a short id made from the text, so a commit keeps its id between visits
export function shaOf(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return (h >>> 0).toString(16).padStart(8, '0').slice(0, 7)
}

const sandbox = (repo) => repo.apps.find((a) => a.env === 'Sandbox') ?? repo.apps[0]
const latestJar = (repo) => repo.apps.map((a) => a.jar).filter(Boolean).sort((a, b) => versionOf(a).localeCompare(versionOf(b), undefined, { numeric: true })).at(-1)

// ---------- the files ----------

const yamlOf = (app) => {
  if (!app) return '# no properties yet\n'
  const keys = Object.keys(app.props ?? {}).sort()
  const secret = Object.keys(app.secrets ?? {}).sort()
  const lines = [`# ${app.env} values. Secure values are encrypted with the key in the MULE_KEY secret.`]
  for (const k of keys) lines.push(`${k}: "${app.props[k]}"`)
  for (const k of secret) lines.push(`${k}: "![encrypted value]"`)
  return `${lines.join('\n')}\n`
}

const pomOf = (repo) => `<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>${GROUP}</groupId>
  <artifactId>${repo.name}</artifactId>
  <version>${versionOf(latestJar(repo))}</version>
  <packaging>mule-application</packaging>
  <name>${repo.name}</name>

  <properties>
    <app.runtime>${sandbox(repo)?.version ?? '4.9'}.0</app.runtime>
    <mule.maven.plugin.version>4.3.0</mule.maven.plugin.version>
  </properties>

  <build>
    <plugins>
      <plugin>
        <groupId>org.mule.tools.maven</groupId>
        <artifactId>mule-maven-plugin</artifactId>
        <version>\${mule.maven.plugin.version}</version>
        <extensions>true</extensions>
        <configuration>
          <cloudhub2Deployment>
            <uri>https://anypoint.mulesoft.com</uri>
            <provider>MC</provider>
            <environment>\${env}</environment>
            <target>${sandbox(repo)?.target ?? 'Shared Space'}</target>
            <muleVersion>\${app.runtime}</muleVersion>
            <applicationName>${repo.name}-\${env}</applicationName>
            <replicas>${sandbox(repo)?.replicas ?? 1}</replicas>
            <vCores>${sandbox(repo)?.vCores ?? 0.1}</vCores>
            <connectedAppClientId>\${anypoint.client.id}</connectedAppClientId>
            <connectedAppClientSecret>\${anypoint.client.secret}</connectedAppClientSecret>
            <connectedAppGrantType>client_credentials</connectedAppGrantType>
            <properties>
              <env>\${env}</env>
            </properties>
            <secureProperties>
              <mule.key>\${mule.key}</mule.key>
            </secureProperties>
          </cloudhub2Deployment>
        </configuration>
      </plugin>
    </plugins>
  </build>
</project>
`

const WORKFLOW = (repo) => `name: Release
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
  workflow_dispatch:

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'
          cache: maven
      - name: Build and MUnit
        run: mvn -B clean verify

  deploy-sandbox:
    if: github.ref == 'refs/heads/main'
    needs: build
    runs-on: ubuntu-latest
    environment: Sandbox
    steps:
      - uses: actions/checkout@v4
      - name: Deploy ${repo.name} to Sandbox
        run: >
          mvn -B clean deploy -DmuleDeploy -Denv=sandbox
          -Danypoint.client.id=\${{ secrets.ANYPOINT_CLIENT_ID }}
          -Danypoint.client.secret=\${{ secrets.ANYPOINT_CLIENT_SECRET }}
          -Dmule.key=\${{ secrets.MULE_KEY }}

  deploy-production:
    needs: deploy-sandbox
    runs-on: ubuntu-latest
    environment: Production # waits for the approval of a reviewer
    steps:
      - uses: actions/checkout@v4
      - name: Deploy ${repo.name} to Production
        run: >
          mvn -B clean deploy -DmuleDeploy -Denv=production
          -Danypoint.client.id=\${{ secrets.ANYPOINT_CLIENT_ID }}
          -Danypoint.client.secret=\${{ secrets.ANYPOINT_CLIENT_SECRET }}
          -Dmule.key=\${{ secrets.MULE_KEY }}
`

// The secrets are not in the repository and not in GitHub: the job signs in to Azure without a password (OpenID
// Connect), reads them from Key Vault, masks them in the log and passes them to the deployment as protected properties
const SECRETS_WORKFLOW = (repo) => `name: Deploy secrets from Key Vault
on:
  workflow_dispatch:

permissions:
  id-token: write # lets the job ask GitHub for the token that Entra ID trusts
  contents: read

jobs:
  deploy-secrets:
    runs-on: ubuntu-latest
    environment: Sandbox
    steps:
      - uses: actions/checkout@v4
      - uses: azure/login@v2
        with:
          client-id: \${{ vars.AZURE_CLIENT_ID }} # brightmart-cicd, an ID and not a secret
          tenant-id: \${{ vars.AZURE_TENANT_ID }}
          subscription-id: \${{ vars.AZURE_SUBSCRIPTION_ID }}
      - name: Read the secrets of ${repo.name} and deploy them as protected properties
        run: ./scripts/deploy-secrets.sh ${repo.name} brightmart-kv
`

const readmeOf = (repo) => {
  const envs = repo.apps.map((a) => `- ${a.env}: ${a.status}, ${a.jar}, ${a.target}`).join('\n') || '- Not deployed yet'
  return `# ${repo.name}

Mule 4 application of the Brightmart integration team.

## Where it runs
${envs}

## How a change reaches Production
1. Create a branch named after the Jira ticket, for example BM-142-short-name.
2. Open a pull request into main. The Release workflow builds the app and runs MUnit on it.
3. One approval from the team and a green build are needed to merge.
4. The merge deploys to Sandbox. Production waits for a reviewer to approve the Production environment.

## Properties
Each environment has its own file in src/main/resources. Secure values are encrypted, and the key is the MULE_KEY
secret of the repository. Never commit a plain password.
`
}

export function filesOf(state, repo) {
  const app = (env) => repo.apps.find((a) => a.env === env)
  return {
    'README.md': readmeOf(repo),
    'pom.xml': pomOf(repo),
    'mule-artifact.json': `{\n  "minMuleVersion": "${sandbox(repo)?.version ?? '4.9'}.0",\n  "secureProperties": [${Object.keys(sandbox(repo)?.secrets ?? {}).map((k) => `"${k}"`).join(', ')}]\n}\n`,
    '.github/workflows/release.yml': WORKFLOW(repo),
    '.github/workflows/deploy-secrets.yml': SECRETS_WORKFLOW(repo),
    'src/main/mule/': null,
    'src/main/resources/config-sandbox.yaml': yamlOf(app('Sandbox')),
    'src/main/resources/config-production.yaml': yamlOf(app('Production')),
    'src/test/munit/': null,
    '.gitignore': 'target/\n.mule/\n*.log\n.settings/\n.classpath\n.project\n',
  }
}

// ---------- history ----------

// a commit for each configuration Runtime Manager applied, oldest first, after the first commit of the project
export function commitsOf(state, repo) {
  const entries = repo.apps.flatMap((a) => (a.history?.length ? a.history : [{ config: a.config, jar: a.jar, t: a.updated, result: a.status === 'Running' ? 'Applied' : undefined }]).map((h) => ({ ...h, env: a.env })))
  const sbx = entries.filter((h) => h.env === 'Sandbox').sort((a, b) => a.t - b.t)
  const start = Math.min(...entries.map((h) => h.t), state.clock) - 3 * DAY
  const list = [{ sha: shaOf(`${repo.name}:init`), message: 'Initial Mule project', author: 'Sam Okafor', t: start }]
  let jar = null
  for (const h of sbx) {
    const message = h.jar !== jar ? `Release ${versionOf(h.jar)}` : `Update the Sandbox properties (configuration ${h.config})`
    jar = h.jar
    list.push({ sha: shaOf(`${repo.name}:${h.config}:${h.t}`), message, author: 'Mei Tanaka', t: h.t - 20 * MINUTE })
  }
  const mine = own(state, repo.name).commits ?? []
  return [...list, ...mine].sort((a, b) => b.t - a.t)
}

// The run a merge started: build, then deploy-sandbox, whose result is the one Runtime Manager gives the configuration
function mergeRun(state, repo, p) {
  const d = p.deploy ?? {}
  const app = d.app && state.apps.find((a) => a.env === 'Sandbox' && a.name === d.app)
  const h = app?.history?.find((x) => x.config === d.config)
  const job = d.error ? 'failed' : h?.result === 'Failed' ? 'failed' : h?.result === 'Applied' ? 'passed' : app?.status === 'Failed' && app.config === d.config ? 'failed' : 'running'
  const note = d.error
    ? `deploy-sandbox: ${d.error}`
    : job === 'failed'
      ? `${d.app} configuration ${d.config} did not start in Sandbox. Open its logs in Runtime Manager.`
      : job === 'passed'
        ? `${d.app} configuration ${d.config} runs in Sandbox. Production waits for a reviewer.`
        : `${d.app} configuration ${d.config} is starting in Sandbox.`
  return { id: shaOf(`${repo.name}:merge:${p.id}`), title: `Merge pull request #${p.id} from ${ORG}/${p.branch}`, event: 'push', env: 'Sandbox', t: p.merged + 2 * MINUTE, status: job, jobs: [['build', 'passed'], ['deploy-sandbox', job]], note }
}

// a run of the Release workflow for each deploy, with its result
export function runsOf(state, repo) {
  const deploys = repo.apps.flatMap((a) =>
    (a.history?.length ? a.history : [{ config: a.config, jar: a.jar, t: a.updated, result: a.status === 'Running' ? 'Applied' : a.status === 'Failed' ? 'Failed' : undefined }]).map((h) => ({
      id: shaOf(`${repo.name}:${a.env}:${h.config}`),
      title: `Deploy ${versionOf(h.jar)} to ${a.env}, configuration ${h.config}`,
      event: a.env === 'Production' ? 'workflow_dispatch' : 'push',
      env: a.env,
      t: h.t,
      status: h.result === 'Failed' ? 'failed' : h.result === 'Applied' ? 'passed' : 'running',
      jobs: [
        ['build', 'passed'],
        [`deploy-${a.env.toLowerCase()}`, h.result === 'Failed' ? 'failed' : h.result === 'Applied' ? 'passed' : 'running'],
      ],
      note: h.result === 'Failed' ? `Runtime Manager could not start configuration ${h.config}. Its logs say why.` : `Configuration ${h.config} of ${a.env}, ${h.jar}.`,
    })),
  )
  const checks = (own(state, repo.name).prs ?? []).flatMap((p) => [
    { id: shaOf(`${repo.name}:pr:${p.id}`), title: p.title, event: 'pull_request', env: null, t: p.t + MINUTE, status: 'passed', jobs: [['build', 'passed']], note: `Build and MUnit on ${p.branch}.` },
    ...(p.status === 'merged' ? [mergeRun(state, repo, p)] : []),
  ])
  // the configuration a merge deployed has its own run, so it is not listed twice
  const byMerge = new Set((own(state, repo.name).prs ?? []).map((p) => p.deploy?.config && shaOf(`${repo.name}:Sandbox:${p.deploy.config}`)).filter(Boolean))
  return [...deploys.filter((d) => !byMerge.has(d.id)), ...checks].sort((a, b) => b.t - a.t)
}

// ---------- your branches and pull requests ----------

const editRepo = (s, name, fn) => {
  const gh = s.github ?? { repos: {} }
  const r = gh.repos[name] ?? { branches: [], prs: [], commits: [] }
  return { ...s, github: { ...gh, repos: { ...gh.repos, [name]: fn(r) } } }
}
// a ticket key in a branch or a title: BM-142-vendor-password gives BM-142
export const ticketIn = (text) => text?.match(/\b([A-Z][A-Z0-9]+-\d+)\b/)?.[1] ?? null

export function branchError(state, repo, name) {
  const n = name.trim()
  if (!/^[A-Za-z0-9._/-]+$/.test(n)) return 'A branch name has letters, digits, dots, slashes and hyphens only.'
  if (n === 'main' || (own(state, repo).branches ?? []).some((b) => b.name === n)) return `The branch ${n} already exists.`
  return null
}
// a branch starts with the commit you push on it; its message names the Jira ticket so Jira links it
export function createBranch(s, repo, name, message = '') {
  const n = name.trim()
  const m = message.trim()
  const commits = m ? [{ sha: shaOf(`${repo}:${n}:${m}:${s.clock}`), message: m, author: 'You', t: s.clock }] : []
  return editRepo(s, repo, (r) => ({ ...r, branches: [...r.branches, { name: n, from: 'main', t: s.clock, commits }] }))
}
// Commit and push in Studio: the project goes to the repository of the app and the release pipeline builds the jar
export function commitStudio(s, name) {
  let p = s.studio.find((x) => x.name === name)
  // a project whose jar depends on its code (lab/studio-build.js) gets the next version and the package its files build
  const built = builtPackage(p)
  if (built) {
    const builds = (p.builds ?? 0) + 1
    p = { ...p, pkg: built, builds, version: `1.0.${builds}` }
    s = { ...s, studio: s.studio.map((x) => (x.name === name ? p : x)) }
  }
  const repo = built || !p.pkg || p.pkg === 'api' ? p.name : p.pkg
  const next = packageJar(s, name)
  const jar = next.studio.find((x) => x.name === name).jar
  return editRepo(next, repo, (r) => ({ ...r, created: true, commits: [...(r.commits ?? []), { sha: shaOf(`${repo}:studio:${jar}:${s.clock}`), message: `Commit the project ${name}`, author: 'You', t: s.clock }] }))
}
export const commitError = (message) => (message.trim() ? null : 'Write a commit message. Start it with the Jira ticket key, as in BM-142: ...')

export function openPullRequest(s, repo, { branch, title, body }) {
  return editRepo(s, repo, (r) => ({ ...r, prs: [...r.prs, { id: r.prs.length + 1, branch, title: title.trim(), body: body.trim(), t: s.clock, status: 'open', reviews: [] }] }))
}
// a pull request into main needs one approval from someone else and a green build, as the branch rule says
export function approve(s, repo, id) {
  return editRepo(s, repo, (r) => ({ ...r, prs: r.prs.map((p) => (p.id === id && !p.reviews.length ? { ...p, reviews: [{ by: REVIEWER, state: 'approved', t: s.clock + 5 * MINUTE }] } : p)) }))
}
export const mergeError = (pr) => (pr.reviews.some((x) => x.state === 'approved') ? null : 'Merging is blocked: the main branch needs 1 approving review.')
// The deploy-sandbox job of the Release workflow: mvn deploy -DmuleDeploy sends the app again with the settings it has
// in Sandbox, the way Apply Changes does in Runtime Manager. The app gets a new configuration number and restarts.
// It gives back the new state and what the job did: the configuration it deployed, or why it could not deploy.
export function deploySandbox(s, repo) {
  const app = s.apps.find((a) => a.env === 'Sandbox' && (a.pkg && a.pkg !== 'api' ? a.pkg : a.name) === repo)
  if (!app) return { state: s, deploy: { error: `No application of ${repo} runs in Sandbox, so the job had nothing to deploy.` } }
  const form = {
    name: app.name, pkg: app.pkg, jar: app.jar, editing: true,
    channel: app.channel, version: app.version, java: app.java, replicas: app.replicas, vCores: app.vCores, model: app.model, cluster: app.cluster, objectStore: app.objectStore, publicEndpoint: app.publicEndpoint !== false,
    props: { ...app.props }, secrets: { ...app.secrets },
    ...(app.project && { project: app.project }), ...(app.raml && { raml: app.raml }), ...(app.autodiscovery && { autodiscovery: app.autodiscovery }), ...(app.xml && { xml: app.xml }),
    ...(app.targetType ? { target: app.target, targetType: app.targetType } : { target: app.target }), ...(app.rtf && { rtf: app.rtf }),
  }
  // deployApp works on the environment on screen, so the job switches to Sandbox and back
  const result = deployApp({ ...s, env: 'Sandbox' }, form)
  if (result.errors.length) return { state: s, deploy: { app: app.name, error: result.errors.join(' ') } }
  const next = { ...result.state, env: s.env }
  return { state: next, deploy: { app: app.name, config: appNamed({ ...next, env: 'Sandbox' }, app.name)?.config } }
}

// merging adds the merge commit to main, deletes the branch and runs the release: build, then the Sandbox deploy
export function merge(s, repo, id) {
  const { state, deploy } = deploySandbox(s, repo)
  return editRepo(state, repo, (r) => {
    const pr = r.prs.find((p) => p.id === id)
    const branch = r.branches.find((b) => b.name === pr.branch)
    const carried = branch?.commits ?? []
    const commit = { sha: shaOf(`${repo}:merge:${id}:${s.clock}`), message: `Merge pull request #${id} from ${ORG}/${pr.branch}`, description: pr.title, author: 'You', t: s.clock + 1, pr: id }
    return { ...r, commits: [...(r.commits ?? []), ...carried, commit], branches: r.branches.filter((b) => b.name !== pr.branch), prs: r.prs.map((p) => (p.id === id ? { ...p, status: 'merged', merged: s.clock, deploy, commits: carried } : p)) }
  })
}
export const closePr = (s, repo, id) => editRepo(s, repo, (r) => ({ ...r, prs: r.prs.map((p) => (p.id === id ? { ...p, status: 'closed', closed: s.clock } : p)) }))

// every branch and pull request that names a Jira ticket, for the Development panel of the ticket
export function developmentOf(state, key) {
  const out = { branches: [], prs: [], commits: [] }
  for (const [repo, r] of Object.entries(state.github?.repos ?? {})) {
    for (const b of r.branches ?? []) if (ticketIn(b.name) === key) out.branches.push({ repo, ...b })
    const all = [...(r.commits ?? []), ...(r.branches ?? []).flatMap((b) => (b.commits ?? []).map((c) => ({ ...c, branch: b.name })))]
    for (const c of all) if (ticketIn(c.message) === key || ticketIn(c.description ?? '') === key) out.commits.push({ repo, ...c })
    for (const p of r.prs ?? []) if (ticketIn(p.branch) === key || ticketIn(p.title) === key) out.prs.push({ repo, ...p })
  }
  return out
}

export const SECRETS = [
  ['ANYPOINT_CLIENT_ID', 'Client ID of the connected app brightmart-cicd'],
  ['ANYPOINT_CLIENT_SECRET', 'Client secret of the connected app brightmart-cicd'],
  ['MULE_KEY', 'The key that decrypts the secure properties'],
]
