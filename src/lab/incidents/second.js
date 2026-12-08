// The actions of the sftp, ftp and batch incidents that the kit does not have: a second change made in Studio (a second
// file of the project, committed and deployed), a file sent or fetched with the SFTP and FTP client, a schedule run by
// hand in Runtime Manager, and a statement run in Databases. The shape of an action is in ./index.js.
import { deployApp, finishDeploys, jarsOf, saveStudioFiles, advance, runNow, MINUTE } from '../platform.js'
import { fileRec, newLocal, newServerSys, systemsOf, transfer, moveFile } from '../platform-systems.js'
import { defaultDatabases, runSql } from '../platform-db.js'
import { commitStudio } from '../github.js'
import { packages } from '../incident.js'
import { app, apply, running } from './kit.js'

// ---------- Studio ----------

// a named matcher is a global element too
const GLOBAL = /^\s*<([\w-]+:)?(config|[\w-]*-config|flow|sub-flow|context|error-handler|matcher(?=\s+name=))\b/
const uri = (p) => (p === 'ee' ? 'http://www.mulesoft.org/schema/mule/ee/core' : `http://www.mulesoft.org/schema/mule/${p}`)
function muleFile(name, body, all) {
  const prefixes = [...new Set([...all.matchAll(/<(\w[\w-]*):/g)].map((m) => m[1]))]
  const ns = ['xmlns="http://www.mulesoft.org/schema/mule/core"', ...prefixes.map((p) => `xmlns:${p}="${uri(p)}"`)].join('\n      ')
  const inner = GLOBAL.test(body) ? body : `<sub-flow name="${name}">\n${body}\n</sub-flow>`
  return `<?xml version="1.0" encoding="UTF-8"?>\n<mule ${ns}>\n\n${inner}\n\n</mule>\n`
}

// name: the file src/main/mule/<name>.xml, or a .yaml file of src/main/resources written as it is; need: what the changed
// file must hold; say: what to write, for the step
export function inStudio({ name, before, after, need, say }) {
  const yaml = name.endsWith('.yaml')
  const path = yaml ? `src/main/resources/${name}` : `src/main/mule/${name}.xml`
  const file = (body) => (yaml ? `${body}\n` : muleFile(name, body, before + after))
  const built = (files) => {
    const text = String(files[path] ?? '').replace(/<!--[\s\S]*?-->|^\s*#.*$/gm, '')
    return need.every((re) => re.test(text))
  }
  return {
    where: 'Studio',
    path,
    fixed: file(after),
    files: [{ path, before: file(before), after: file(after) }],
    how: (f) => `Studio, project ${f.app}, file ${path}: ${say} Then Commit and Push, and in Runtime Manager, ${f.app}, Settings, choose the new jar and Apply Changes.`,
    seed(s, f) {
      const p = s.studio.find((x) => x.name === f.app)
      p.files = { ...p.files, [path]: file(before) }
    },
    built,
    done: (s, f) => app(s, f)?.pkg === packages(f).second && running(s, f),
    solve(s, f) {
      const files = s.studio.find((x) => x.name === f.app).files
      const next = commitStudio(saveStudioFiles(s, f.app, { ...files, [path]: this.fixed }), f.app)
      const jar = jarsOf(next).find((j) => j.project === f.app)
      return finishDeploys(deployApp(next, { replicas: app(next, f).replicas, vCores: app(next, f).vCores, ...jar, name: f.app, editing: true }).state)
    },
  }
}

// ---------- SFTP and FTP client ----------

const HOSTS = { SFTP: 'sftp.brightmart.lab', FTP: 'ftp.brightmart.lab' }
const USER = 'svc-mule'
const login = { user: USER, password: 'lab' }
const DIRS = ['/', '/upload', '/archive', '/error', '/manual', '/results']
const seedServer = (s, protocol, files, local = {}) => {
  s.systems = systemsOf({
    servers: [newServerSys(HOSTS[protocol], { protocol, users: { [USER]: { password: 'lab', home: '/' } }, dirs: DIRS, files })],
    local: newLocal({ files: local }),
  })
}
const connect = (protocol) => `SFTP and FTP: Quickconnect to ${HOSTS[protocol]} as ${USER}, password lab.`
const onServer = (s, protocol, path) => s.systems?.servers?.[HOSTS[protocol]]?.files?.[path]

// send a file that is on this computer to the server
export const upload = (protocol, local, remote, content, why) => ({
  where: 'SFTP and FTP',
  how: () => `${why} ${connect(protocol)} Upload ${local} from this computer to ${remote.slice(0, remote.lastIndexOf('/'))}.`,
  seed: (s) => seedServer(s, protocol, {}, { [local]: fileRec(content) }),
  done: (s) => Boolean(onServer(s, protocol, remote)),
  solve: (s) => transfer(s, { direction: 'upload', host: HOSTS[protocol], auth: login, local, remote }).state,
})
// fetch a file from the server to this computer
export const download = (protocol, remote, content, why) => {
  const name = remote.slice(remote.lastIndexOf('/') + 1)
  return {
    where: 'SFTP and FTP',
    how: () => `${why} ${connect(protocol)} Set the transfer type to binary and download ${remote}.`,
    seed: (s) => seedServer(s, protocol, { [remote]: fileRec(content, { binary: true }) }),
    done: (s) => Boolean(s.systems?.local?.files?.[name]),
    solve: (s) => transfer(s, { direction: 'download', host: HOSTS[protocol], auth: login, local: name, remote }).state,
  }
}
export const move = (protocol, from, to, content, why) => ({
  where: 'SFTP and FTP',
  how: () => `${why} ${connect(protocol)} Move ${from} to ${to} (Rename or move).`,
  seed: (s) => seedServer(s, protocol, { [from]: fileRec(content) }),
  done: (s) => Boolean(onServer(s, protocol, to) && !onServer(s, protocol, from)),
  solve: (s) => moveFile(s, HOSTS[protocol], from, to),
})

// ---------- Runtime Manager ----------

// run the schedule of the flow by hand; from: the hour of the night before which it must not run (4.5 is 04:30)
export const runByHand = (why, from) => ({
  where: 'Runtime Manager',
  how: (f) => `${why} Runtime Manager, ${f.app}, Schedules: select ${f.flow.name} and press Run.`,
  done: (s, f) =>
    (app(s, f)?.schedules ?? []).some((x) => x.byHand && (from === undefined || (new Date(x.byHand).getUTCHours() + new Date(x.byHand).getUTCMinutes() / 60) >= from)),
  solve: (s, f) => {
    let next = s
    while (from !== undefined && new Date(next.clock).getUTCHours() + new Date(next.clock).getUTCMinutes() / 60 < from) next = advance(next, 30 * MINUTE)
    return runNow(next, f.app, f.flow.name)
  },
})
// set one property and apply, with the app running
export const property = (key, from, to, why) => ({
  where: 'Runtime Manager',
  how: (f) => `${why} Runtime Manager, ${f.app}, Settings, Properties: set ${key} to ${to} and Apply Changes.`,
  seed: (s, f) => void (app(s, f).props = { ...app(s, f).props, [key]: from }),
  done: (s, f) => String(app(s, f)?.props?.[key] ?? '').trim() === to && running(s, f),
  solve: (s, f) => apply(s, f, { props: { ...app(s, f).props, [key]: to } }),
})

// ---------- Databases ----------

const SERVER = 'brightmart-sql'
export const rows = (s, query) => (s.databases?.servers ? (runSql(s, SERVER, query).out.grids[0]?.rows ?? []) : [])
export const seedSql = (s, script) => {
  const base = s.databases?.servers ? s : { ...s, databases: defaultDatabases(s.clock) }
  s.databases = runSql(base, SERVER, script).state.databases
}
export const inDatabase = ({ seed, how, done, script }) => ({
  where: 'Databases',
  how: () => `Databases, ${SERVER}, a new query: ${how}`,
  seed: (s) => seedSql(s, seed),
  done: (s) => Boolean(s.databases?.servers) && done(s),
  solve: (s) => runSql(s, SERVER, script).state,
})
