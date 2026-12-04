// The Mule project APIkit makes from an API specification published in Exchange: an HTTP Listener config, the APIkit
// Router config, a main flow with the listener and the router, and one flow per method of the specification that answers
// with the example of the spec. The learner builds on this project in Studio.
import { mockCall, studioFlows } from '../lab/platform.js'
import { parseRaml } from '../raml/parse.js'

const POM = (name, version) => `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${name}</artifactId>\n  <version>${version}</version>\n  <packaging>mule-application</packaging>\n</project>\n`

function exampleOf(project, method, path) {
  try {
    const r = mockCall(project.raml, method.toUpperCase(), path.replace(/\{\w+\}/g, '1'))
    const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body)
    return body && r.status < 300 ? body : '{ "message": "OK" }'
  } catch {
    return '{ "message": "OK" }'
  }
}

export function scaffoldXml(project) {
  const id = project.name
  const model = parseRaml(project.raml).model
  const flows = (model?.resources ?? []).flatMap((r) =>
    Object.keys(r.methods).map((m) => {
      const name = `${m}:${r.path.replace(/\//g, '\\').replace(/\{(\w+)\}/g, '($1)')}:${id}-config`
      return `  <flow name="${name}">
    <ee:transform doc:name="Transform Message">
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
${exampleOf(project, m, r.path)}]]></ee:set-payload>
      </ee:message>
    </ee:transform>
  </flow>`
    }),
  )
  return `<?xml version="1.0" encoding="UTF-8"?>
<mule xmlns="http://www.mulesoft.org/schema/mule/core"
      xmlns:ee="http://www.mulesoft.org/schema/mule/ee/core"
      xmlns:http="http://www.mulesoft.org/schema/mule/http"
      xmlns:apikit="http://www.mulesoft.org/schema/mule/mule-apikit"
      xmlns:doc="http://www.mulesoft.org/schema/mule/documentation">

  <http:listener-config name="httpListenerConfig">
    <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
  </http:listener-config>

  <apikit:config name="${id}-config" api="resource::com.brightmart:${id}:${project.version}:raml:zip:${id}.raml" outboundHeadersMapName="outboundHeaders" httpStatusVarName="httpStatus"/>

  <flow name="${id}-main">
    <http:listener config-ref="httpListenerConfig" path="/api/*"/>
    <apikit:router config-ref="${id}-config"/>
  </flow>

${flows.join('\n\n')}

</mule>
`
}

// the files of the Studio project of a platform project (project.files when Studio saved them, the scaffold at first)
export function studioFiles(project) {
  if (project.files) return project.files
  const main = `src/main/mule/${project.name}.xml`
  return {
    [main]: project.xml ?? scaffoldXml(project),
    [`src/main/resources/api/${project.name}.raml`]: project.raml,
    'src/main/resources/config.yaml': 'http:\n  port: "8081"\napi:\n  id: "0"\n',
    'pom.xml': POM(project.name, project.version),
    'mule-artifact.json': '{\n  "minMuleVersion": "4.6.0"\n}\n',
  }
}

// the API Autodiscovery element of the main file of the project, or null
export function autodiscoveryOf(files, name) {
  const text = files[`src/main/mule/${name}.xml`] ?? ''
  const tag = /<api-gateway:autodiscovery\b[^>]*>/.exec(text)?.[0]
  if (!tag) return null
  const get = (k) => new RegExp(`\\b${k}="([^"]*)"`).exec(tag)?.[1] ?? ''
  return { apiId: get('apiId'), flowRef: get('flowRef') }
}

export { studioFlows }
