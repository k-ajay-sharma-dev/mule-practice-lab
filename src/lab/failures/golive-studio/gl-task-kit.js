// Shared parts of the Studio tasks of go-live parts 12 to 14: the three projects of the order path (notifications-sys-api,
// orders-prc-api, web-shop-exp-api) get a change task. The project holds a version that works in Sandbox; the Task tab lists
// what the learner changes for the day (a fix task of studio-fix.js: checks on the files, a model answer for the self-check).
import { markStudioTask } from '../../platform.js'
import { loosened } from '../../loosen.js'
import { studioFiles } from '../../../studio/scaffold.js'

const NAMESPACES = [
  'xmlns="http://www.mulesoft.org/schema/mule/core"',
  'xmlns:ee="http://www.mulesoft.org/schema/mule/ee/core"',
  'xmlns:http="http://www.mulesoft.org/schema/mule/http"',
  'xmlns:apikit="http://www.mulesoft.org/schema/mule/mule-apikit"',
  'xmlns:api-gateway="http://www.mulesoft.org/schema/mule/api-gateway"',
  'xmlns:db="http://www.mulesoft.org/schema/mule/db"',
  'xmlns:kafka="http://www.mulesoft.org/schema/mule/kafka"',
  'xmlns:anypoint-mq="http://www.mulesoft.org/schema/mule/anypoint-mq"',
  'xmlns:os="http://www.mulesoft.org/schema/mule/os"',
  'xmlns:doc="http://www.mulesoft.org/schema/mule/documentation"',
]

// the elements of a Mule file as a whole file
export const muleFile = (body) => `<?xml version="1.0" encoding="UTF-8"?>\n<mule ${NAMESPACES.join('\n      ')}>\n\n${body}\n\n</mule>\n`

// What every project of the order path has from its API: the listener, the APIkit router and the main flow, API Autodiscovery.
// `apiId` and `flowRef` are what the file says about the instance in API Manager.
export const apiHead = (p, { apiId = '${api.id}', flowRef = `${p.name}-main` } = {}) => `  <http:listener-config name="httpListenerConfig">
    <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
  </http:listener-config>

  <apikit:config name="${p.name}-config" api="resource::com.brightmart:${p.name}:${p.version}:raml:zip:${p.name}.raml" outboundHeadersMapName="outboundHeaders" httpStatusVarName="httpStatus"/>

  <api-gateway:autodiscovery apiId="${apiId}" flowRef="${flowRef}" doc:name="API Autodiscovery"/>

  <flow name="${p.name}-main">
    <http:listener config-ref="httpListenerConfig" path="/api/*">
      <http:error-response statusCode="#[vars.httpStatus default 500]"><http:body>#[payload]</http:body></http:error-response>
    </http:listener>
    <apikit:router config-ref="${p.name}-config"/>
  </flow>`

// the name of an APIkit flow: method, path, project
export const apiFlow = (p, method, path) => `${method}:${path.replace(/\//g, '\\').replace(/\{(\w+)\}/g, '($1)')}:${p.name}-config`

export const DONE = (app) => (s) => Boolean(s.studio.find((p) => p.name === app)?.taskDone)

// tasks: [{ app, after, title, how, brief, main(p), fixedMain(p), files?, fixedFiles?, checks }]
export function studioPart(tasks) {
  return {
    start(state) {
      const s = state
      s.studioTasks = { ...s.studioTasks }
      for (const t of tasks) {
        let p = s.studio.find((x) => x.name === t.app)
        // a System API that has no Studio project yet gets one (task.create: { version, raml }); its jar is built by Commit and Push
        if (!p && t.create) {
          p = { name: t.app, assetId: t.app, version: '1.0.0', raml: '', autodiscovery: null, jar: null, pkg: t.app, ...t.create }
          s.studio = [...s.studio, p]
        }
        if (!p) throw new Error(`go-live Studio: no project ${t.app}`)
        const main = `src/main/mule/${p.name}.xml`
        p.files = { ...studioFiles({ ...p, files: undefined }), [main]: muleFile(t.main(p)), ...t.files }
        delete p.taskDone
        // a change task of the day, not a fault to find: its own title and its own words for the count
        s.studioTasks[t.app] = { title: t.taskTitle ?? 'Change the project', countText: 'lines done', doneText: 'Every line is done. The task is done.', brief: t.brief, checks: loosened(t.checks), fixed: muleFile(t.fixedMain(p)), fixedFiles: t.fixedFiles }
      }
      return s
    },
    steps: tasks.map((t) => ({ after: t.after, step: { title: t.title, how: t.how, done: DONE(t.app) } })),
    solve(state) {
      let s = state
      for (const t of tasks) s = markStudioTask(s, t.app)
      return s
    },
    tasks,
  }
}
