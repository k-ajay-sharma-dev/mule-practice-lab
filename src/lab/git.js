// The git side of the release repository brightmart-foods/orders-papi: commits on main, branches and pull requests.
// A commit or a merge on main changes the project files the pipeline reads, and the screen then starts release.yml, as a
// push to main does. Pure: every function returns a new config. The history lives in config.git, so it is saved.

export const OWNER = 'brightmart-foods'
export const REPO = 'orders-papi'
// the history the repository already has, written by the team before you
const SEED = [
  { sha: '9f2c41a', message: 'Add MUnit suites for orders and returns', author: 'Mei Tanaka', t: -3 * 86400000, branch: 'main', files: [] },
  { sha: '4be07d3', message: 'Initial Mule project: orders process API', author: 'Sam Okafor', t: -9 * 86400000, branch: 'main', files: [] },
]

export const gitOf = (config) => config.git ?? { commits: SEED, prs: [], serial: 0 }

// a short commit id made from the text, so the same commit keeps the same id
export function shaOf(text, n) {
  let h = 2166136261 ^ n
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return (h >>> 0).toString(16).padStart(8, '0').slice(0, 7)
}

const withFiles = (config, files) => ({ ...config, munit: { ...config.munit, files: { ...config.munit.files, ...files } } })

// a commit on main: the files change and the commit tops the history. `run` is the workflow run it started, if any.
export function commitToMain(config, { files, message, description = '', t, run = null }) {
  const g = gitOf(config)
  const serial = g.serial + 1
  const commit = { sha: shaOf(`${message}${JSON.stringify(files)}`, serial), message, description, author: 'You', t, branch: 'main', files: Object.keys(files), run }
  return { config: { ...withFiles(config, files), git: { ...g, serial, commits: [commit, ...g.commits] } }, commit }
}

// a commit on a new branch with a pull request into main. main does not change until the pull request is merged.
export function openPullRequest(config, { files, title, description = '', branch, t }) {
  const g = gitOf(config)
  const serial = g.serial + 1
  const pr = { id: g.prs.length + 1, title, description, branch, files, base: Object.fromEntries(Object.keys(files).map((p) => [p, config.munit.files[p] ?? ''])), sha: shaOf(`${title}${branch}`, serial), status: 'open', t }
  return { ...config, git: { ...g, serial, prs: [...g.prs, pr] } }
}

// merging writes the branch's files to main with a merge commit, which starts the release workflow
export function mergePullRequest(config, id, t) {
  const pr = gitOf(config).prs.find((p) => p.id === id)
  const merged = commitToMain(config, { files: pr.files, message: `Merge pull request #${pr.id} from ${OWNER}/${pr.branch}`, description: pr.title, t })
  const g = gitOf(merged.config)
  return { config: { ...merged.config, git: { ...g, prs: g.prs.map((p) => (p.id === id ? { ...p, status: 'merged', merged: t, mergeSha: merged.commit.sha } : p)) } }, commit: merged.commit }
}
export function closePullRequest(config, id, t) {
  const g = gitOf(config)
  return { ...config, git: { ...g, prs: g.prs.map((p) => (p.id === id ? { ...p, status: 'closed', closed: t } : p)) } }
}
// the run a commit started, once the screen knows its number
export function linkRun(config, sha, run) {
  const g = gitOf(config)
  return { ...config, git: { ...g, commits: g.commits.map((c) => (c.sha === sha ? { ...c, run } : c)) } }
}

export const branchName = (config) => `you-patch-${gitOf(config).prs.length + 1}`

// A line diff of one file: the lines kept, removed and added, in order (longest common subsequence).
export function lineDiff(before, after) {
  const a = before.split('\n')
  const b = after.split('\n')
  const n = a.length
  const m = b.length
  const lcs = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
  const out = []
  let i = 0
  let j = 0
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) out.push({ type: ' ', text: a[i++], old: i, now: ++j })
    // a removed line comes before the line that replaces it, as GitHub shows a change
    else if (i < n && (j >= m || lcs[i + 1][j] >= lcs[i][j + 1])) out.push({ type: '-', text: a[i++], old: i })
    else out.push({ type: '+', text: b[j++], now: j })
  }
  return out
}
export const diffCounts = (lines) => ({ added: lines.filter((l) => l.type === '+').length, removed: lines.filter((l) => l.type === '-').length })

// "3 minutes ago", as GitHub writes a time
export function since(t, now) {
  const s = Math.max(0, Math.round((now - t) / 1000))
  const say = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'} ago`
  if (s < 60) return 'now'
  if (s < 3600) return say(Math.floor(s / 60), 'minute')
  if (s < 86400) return say(Math.floor(s / 3600), 'hour')
  return say(Math.floor(s / 86400), 'day')
}
