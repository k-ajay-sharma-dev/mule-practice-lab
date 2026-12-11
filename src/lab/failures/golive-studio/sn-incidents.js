// The Studio project and task of servicenow-incidents-sys-api, built in go-live part 6 (Sandbox) and in part 24
// (Production), before the console step that deploys the app.
import { chk, GLOBAL, MAIN, projectOf, taskOf, wrapMule, YAML } from '../../studio-kit-lifecycle.js'
import { INSTANCE_URL } from '../../platform-servicenow.js'
import { yamlAll } from './kit-678.js'
import { WMS as SN_APP } from '../snow-setup.pkg.js'

export { SN_APP }

const SN_HEALTH_FLOW = 'get-health'
const ALERT_FLOW = 'post-alerts'
const SN_SETTINGS = [
  ['snow.instance', INSTANCE_URL],
  ['snow.auth', 'basic'],
  ['snow.username', 'svc_wms_alerts'],
  ['snow.assignmentGroup', 'Warehouse Systems'],
]
const SN_YAML_START = 'http:\n  port: "8081"\n'
const SN_YAML_FIXED = `${SN_YAML_START}snow:\n${SN_SETTINGS.map(([k, v]) => `  ${k.split('.')[1]}: "${v}"`).join('\n')}\n`
const SN_LISTENER = `<http:listener-config name="HTTP_Listener_config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>`
const TABLE = '${snow.instance}/api/now/table/incident'

const SN_MAIN_START = wrapMule(`${SN_LISTENER}

<flow name="${SN_HEALTH_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/health" allowedMethods="GET"/>
  <logger level="INFO" message="Health check"/>
</flow>

<flow name="${ALERT_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/alerts" allowedMethods="POST"/>
  <logger level="INFO" message="Warehouse alert received"/>
</flow>`)

const SN_GLOBAL_FIXED = wrapMule(`<configuration-properties file="config.yaml"/>

<http:request-config name="ServiceNow_Config">
  <http:request-connection protocol="HTTPS" port="443">
    <http:authentication>
      <http:basic-authentication username="\${snow.username}" password="\${secure::snow.password}"/>
    </http:authentication>
  </http:request-connection>
</http:request-config>`)

const SN_MAIN_FIXED = wrapMule(`${SN_LISTENER}

<flow name="${SN_HEALTH_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/health" allowedMethods="GET"/>
  <http:request method="GET" config-ref="ServiceNow_Config" url="${TABLE}">
    <http:query-params>#[{ sysparm_limit: 1 }]</http:query-params>
  </http:request>
  <set-payload value='{ "status": "UP" }'/>
  <error-handler>
    <on-error-continue type="HTTP:CONNECTIVITY, HTTP:UNAUTHORIZED, HTTP:FORBIDDEN, HTTP:TIMEOUT">
      <logger level="ERROR" message="#['ServiceNow unavailable: ' ++ error.description]"/>
      <set-variable variableName="httpStatus" value="503"/>
      <set-payload value='{ "status": "DOWN" }'/>
    </on-error-continue>
  </error-handler>
</flow>

<flow name="${ALERT_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/alerts" allowedMethods="POST"/>
  <choice>
    <when expression="#[isEmpty(payload.key) or isEmpty(payload.summary)]">
      <logger level="WARN" message="Alert rejected: key and summary are required"/>
      <set-variable variableName="httpStatus" value="400"/>
      <set-payload value='{ "message": "key and summary are required" }'/>
    </when>
    <otherwise>
      <set-variable variableName="alert" value="#[payload]"/>
      <http:request method="GET" config-ref="ServiceNow_Config" url="${TABLE}" target="open">
        <http:query-params>#[{ sysparm_query: 'active=true^correlation_id=' ++ vars.alert.key, sysparm_limit: 1 }]</http:query-params>
      </http:request>
      <choice>
        <when expression="#[sizeOf(vars.open.result default []) > 0]">
          <http:request method="PATCH" config-ref="ServiceNow_Config" url="${TABLE}/{id}">
            <http:body>#[output application/json --- { work_notes: vars.alert.summary }]</http:body>
            <http:uri-params>#[{ id: vars.open.result[0].sys_id }]</http:uri-params>
          </http:request>
          <logger level="INFO" message="#['Work note added for alert ' ++ vars.alert.key]"/>
        </when>
        <otherwise>
          <http:request method="POST" config-ref="ServiceNow_Config" url="${TABLE}">
            <http:body><![CDATA[#[output application/json --- {
  short_description: vars.alert.summary,
  correlation_id: vars.alert.key,
  assignment_group: p('snow.assignmentGroup')
}]]]></http:body>
          </http:request>
          <logger level="INFO" message="#['Incident created for alert ' ++ vars.alert.key]"/>
        </otherwise>
      </choice>
    </otherwise>
  </choice>
  <error-handler>
    <on-error-continue type="HTTP:CONNECTIVITY, HTTP:UNAUTHORIZED, HTTP:FORBIDDEN, HTTP:TOO_MANY_REQUESTS, HTTP:TIMEOUT">
      <logger level="ERROR" message="#['ServiceNow call failed: ' ++ error.description]"/>
      <set-variable variableName="httpStatus" value="502"/>
      <set-payload value='{ "message": "ServiceNow call failed" }'/>
    </on-error-continue>
  </error-handler>
</flow>`)

const SN_BRIEF = `The ServiceNow incidents System API ${SN_APP} turns the alerts of warehouse monitoring into incidents. POST /alerts takes {"key", "ci", "summary", "impact"}. An open incident with correlation_id = key gets a work note, and otherwise a new incident is created in the assignment group Warehouse Systems. An alert without key or summary is answered with 400 and never reaches ServiceNow. GET /health reads one incident as the integration user. The listener and the two flows are there, with a Logger each. Build the rest.

The property names are the ones of the Runtime Manager step in the console, where you deploy this System API next: snow.instance, snow.auth, snow.username, snow.assignmentGroup and the protected snow.password (written \${secure::snow.password} in the project). config.yaml holds the values of Sandbox for a run on your computer, and no password. Runtime Manager gives the values of the environment where the app runs, so the same jar works in Sandbox and in Production.

Work in this order:
1. src/main/resources/config.yaml: under snow add ${SN_SETTINGS.map(([k, v]) => `${k.split('.')[1]} "${v}"`).join(', ')}.
2. global.xml: a Configuration properties element for config.yaml, and an HTTP Request configuration ServiceNow_Config with protocol HTTPS and basic authentication, username \${snow.username} and password \${secure::snow.password}.
3. In ${SN_HEALTH_FLOW}: an HTTP Request GET on ServiceNow_Config with the URL ${TABLE} and the query parameter sysparm_limit 1, then an On Error Continue for HTTP:CONNECTIVITY, HTTP:UNAUTHORIZED, HTTP:FORBIDDEN, HTTP:TIMEOUT that logs at ERROR and sets the status 503.
4. In ${ALERT_FLOW}: a Choice. When key or summary is empty: a WARN log line and the status 400. Otherwise keep the alert in a variable and send a GET to ${TABLE} with the target open and a sysparm_query on correlation_id. A second Choice: with a result, PATCH ${TABLE}/{id} with work_notes. Without one, POST ${TABLE} with short_description, correlation_id and assignment_group (from the property snow.assignmentGroup). Log which of the two happened.
5. An On Error Continue on ${ALERT_FLOW} for the HTTP errors that logs at ERROR and sets the status 502.

When every line is ticked, use Project, Team, Commit and Push: the pipeline builds the jar that the console step deploys.`

const SN_PROPS = 'Properties (config.yaml)'
const URL_RE = 'url="\\$\\{snow\\.instance\\}/api/now/table/incident'
const SN_CHECKS = [
  chk(SN_PROPS, 'snow has the Sandbox instance, auth basic, username svc_wms_alerts and assignmentGroup Warehouse Systems, and no password', { in: 'config.yaml', has: yamlAll(SN_SETTINGS), not: 'password' }),
  chk('Global elements', 'config.yaml is read by a Configuration properties element', { in: 'global.xml', has: '<configuration-properties[^>]*file="config\\.yaml"' }),
  chk('Global elements', 'ServiceNow_Config uses HTTPS and basic authentication with snow.username and the protected snow.password', { in: 'global.xml', has: '<http:request-config[^>]*name="ServiceNow_Config".*<http:request-connection[^>]*protocol="HTTPS".*<http:basic-authentication(?=[^>]*username="\\$\\{snow\\.username\\}")(?=[^>]*password="\\$\\{secure::snow\\.password\\}")', not: 'password="(?!\\$\\{secure::)|service-now\\.com' }),
  chk(`The flow ${SN_HEALTH_FLOW}`, 'An HTTP Request GET on ServiceNow_Config reads the incident table of the property snow.instance', { flow: SN_HEALTH_FLOW, has: `<http:request(?=[^>]*method="GET")(?=[^>]*config-ref="ServiceNow_Config")(?=[^>]*${URL_RE}")` }),
  chk(`The flow ${SN_HEALTH_FLOW}`, 'A ServiceNow that does not answer or refuses the login gives 503 and an ERROR log line', { flow: SN_HEALTH_FLOW, has: '<on-error-continue(?=[^>]*type="HTTP:CONNECTIVITY).*<logger[^>]*level="ERROR".*value="503"' }),
  chk(`The flow ${ALERT_FLOW}`, 'An alert without key or summary gets 400 and a WARN log line', { flow: ALERT_FLOW, has: '<choice>.*isEmpty\\(payload\\.key\\).*isEmpty\\(payload\\.summary\\).*<logger[^>]*level="WARN".*value="400"' }),
  chk(`The flow ${ALERT_FLOW}`, 'A GET looks for the open incident by correlation_id and keeps the answer in the variable open', { flow: ALERT_FLOW, has: `<http:request(?=[^>]*method="GET")(?=[^>]*target="open")(?=[^>]*${URL_RE}").*correlation_id=` }),
  chk(`The flow ${ALERT_FLOW}`, 'An open incident gets a work note (PATCH)', { flow: ALERT_FLOW, has: `<http:request(?=[^>]*method="PATCH")(?=[^>]*${URL_RE}/\\{id\\}").*work_notes` }),
  chk(`The flow ${ALERT_FLOW}`, 'Otherwise a new incident is created (POST) with correlation_id and the assignment group from the property', { flow: ALERT_FLOW, has: `<http:request(?=[^>]*method="POST")(?=[^>]*${URL_RE}").*correlation_id.*assignment_group.*snow\\.assignmentGroup` }),
  chk(`The flow ${ALERT_FLOW}`, 'A failed ServiceNow call is logged at ERROR and answers 502', { flow: ALERT_FLOW, has: '<on-error-continue(?=[^>]*type="HTTP:CONNECTIVITY).*<logger[^>]*level="ERROR".*value="502"' }),
]

export const snProject = () => projectOf({ name: SN_APP, pkg: SN_APP, files: { [MAIN(SN_APP)]: SN_MAIN_START, [GLOBAL]: wrapMule(''), [YAML]: SN_YAML_START } })
export const snTask = () => taskOf({
  title: 'The ServiceNow connection and the flows',
  brief: SN_BRIEF,
  checks: SN_CHECKS,
  fixedFiles: { [GLOBAL]: SN_GLOBAL_FIXED, [MAIN(SN_APP)]: SN_MAIN_FIXED, [YAML]: SN_YAML_FIXED },
  doneText: 'The ServiceNow bridge is built. The task is done.',
  countText: 'conditions met',
})
