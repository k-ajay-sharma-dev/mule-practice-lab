// Studio for go-live part 01 (foundations, access, secrets and logs): see index.js for the shape.
//   1. order-history-sys-api: the properties and the secrets of the System API, before the console step that deploys its jar
//   2. brightmart-app-template: log4j2.xml with the Splunk appender, the token a property, after the console step that makes the token
import { LOG4J, MAIN, GLOBAL, YAML, chk, projectOf, solveProject, studioDone, taskOf, withProject, withoutJar, wrapMule } from '../../studio-kit-lifecycle.js'
import { log4jTemplate } from '../../platform-observability.js'
import { NAME as APP, FLOW } from '../setup-key-vault.pkg.js'

const TEMPLATE = 'brightmart-app-template'

// ---------- 1. order-history-sys-api ----------
const SCHEDULER = `<scheduler>
    <scheduling-strategy><fixed-frequency frequency="1" timeUnit="HOURS"/></scheduling-strategy>
  </scheduler>`

const MAIN_START = wrapMule(`<flow name="${FLOW}">
  ${SCHEDULER}
  <logger level="INFO" message="History sync started"/>
</flow>`)

// config.yaml as the last developer left it: the database password and the client secret are in the project
const YAML_START = `db:
  host: "orders-db.brightmart.lab"
  name: "OrderHistory"
  password: "lab-practice-db-pass-1"
kv:
  name: "brightmart-kv"
  client:
    id: "lab-app-registration-0077"
    secret: "lab-practice-client-secret-77"
`
const YAML_FIXED = `db:
  host: "orders-db.brightmart.lab"
  name: "OrderHistory"
kv:
  name: "brightmart-kv"
`

const GLOBAL_FIXED = wrapMule(`<configuration-properties file="config.yaml"/>

<http:request-config name="Login_Config">
  <http:request-connection protocol="HTTPS" host="login.microsoftonline.com" port="443"/>
</http:request-config>

<http:request-config name="Key_Vault_Config">
  <http:request-connection protocol="HTTPS" host="\${kv.name}.vault.azure.net" port="443"/>
</http:request-config>`)

const MAIN_FIXED = wrapMule(`<flow name="${FLOW}">
  ${SCHEDULER}
  <ee:transform doc:name="Sign-in form">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/x-www-form-urlencoded
---
{
  grant_type: "client_credentials",
  client_id: p('kv.client.id'),
  client_secret: p('secure::kv.client.secret'),
  scope: "https://vault.azure.net/.default"
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request config-ref="Login_Config" method="POST" path="/brightmart.onmicrosoft.com/oauth2/v2.0/token" doc:name="Sign in"/>
  <set-variable variableName="token" value="#[payload.access_token]"/>
  <http:request config-ref="Key_Vault_Config" method="GET" path="/secrets/\${kv.secret.name}" doc:name="Read the secret">
    <http:query-params>#[{ 'api-version': '7.4' }]</http:query-params>
    <http:headers>#[{ Authorization: 'Bearer ' ++ vars.token }]</http:headers>
  </http:request>
  <set-variable variableName="dbPassword" value="#[payload.value]"/>
  <logger level="INFO" message="#['Secret read, syncing ' ++ p('db.name') ++ ' on ' ++ p('db.host')]"/>
</flow>`)

const HISTORY_BRIEF = `The order history System API ${APP} copies the order history into the reporting database every hour. The database password lives in the key vault brightmart-kv (the secret order-history-db-password), and the app reads it over HTTPS on each run with the client ID and client secret of its app registration. The project of last week still has both secrets in config.yaml. Make the project hold no secret at all, and every value that changes between environments a property.

The property names are the ones you set in Runtime Manager when you deploy this System API in the console:
kv.name, kv.secret.name, kv.client.id, db.host, db.name, and kv.client.secret as a protected property (written \${secure::kv.client.secret} in the project). There is no db.password property: the password never reaches the project or the deploy form.

Work in this order:
1. config.yaml: delete the database password and the client secret. Keep db.host, db.name and kv.name.
2. Global Elements: add a Configuration properties element for config.yaml, an HTTP Request configuration Login_Config (HTTPS, host login.microsoftonline.com, port 443) and one named Key_Vault_Config (HTTPS, port 443, host \${kv.name}.vault.azure.net).
3. In ${FLOW}, after the scheduler: a Transform Message that writes the sign-in form (grant_type client_credentials, client_id from kv.client.id, client_secret from the secure property kv.client.secret), an HTTP Request POST with Login_Config to /brightmart.onmicrosoft.com/oauth2/v2.0/token, and a Set Variable token with payload.access_token.
4. Then an HTTP Request GET with Key_Vault_Config to /secrets/\${kv.secret.name} (query parameter api-version 7.4, header Authorization with the token), a Set Variable dbPassword with payload.value, and a Logger that names db.name and db.host but never the variable dbPassword.

When every line is ticked, use Project, Team, Commit and Push: the pipeline builds the jar that the console step deploys.`

const HISTORY_CHECKS = [
  chk('config.yaml', 'The database password is no longer in config.yaml', { in: 'config.yaml', not: 'password:' }),
  chk('config.yaml', 'The client secret of the app registration is no longer in config.yaml', { in: 'config.yaml', not: 'secret:' }),
  chk('config.yaml', 'db.host, db.name and kv.name stay as properties of the file', { in: 'config.yaml', has: 'host:\\s*"orders-db\\.brightmart\\.lab".*name:\\s*"OrderHistory".*name:\\s*"brightmart-kv"' }),
  chk('Global elements', 'The project reads config.yaml with a Configuration properties element', { in: 'global.xml', has: '<configuration-properties file="config\\.yaml"' }),
  chk('Global elements', 'Key_Vault_Config is an HTTP Request over HTTPS on port 443 to host ${kv.name}.vault.azure.net', {
    in: 'global.xml',
    has: '<http:request-config name="Key_Vault_Config">\\s*<http:request-connection(?=[^>]*protocol="HTTPS")(?=[^>]*port="443")(?=[^>]*host="\\$\\{kv\\.name\\}\\.vault\\.azure\\.net")',
  }),
  chk('Global elements', 'Login_Config is an HTTP Request over HTTPS on port 443 to host login.microsoftonline.com', {
    in: 'global.xml',
    has: '<http:request-config name="Login_Config">\\s*<http:request-connection(?=[^>]*protocol="HTTPS")(?=[^>]*port="443")(?=[^>]*host="login\\.microsoftonline\\.com")',
  }),
  chk(`The flow ${FLOW}`, 'It signs in with an HTTP Request POST that uses Login_Config', { flow: FLOW, has: '<http:request(?=[^>]*config-ref="Login_Config")(?=[^>]*method="POST")' }),
  chk(`The flow ${FLOW}`, 'The sign-in sends the client ID from the property kv.client.id', { flow: FLOW, has: 'client_id:.*kv\\.client\\.id' }),
  chk(`The flow ${FLOW}`, 'The sign-in sends the client secret from the protected property kv.client.secret', { flow: FLOW, has: 'p\\(\'secure::kv\\.client\\.secret\'\\)|\\$\\{secure::kv\\.client\\.secret\\}' }),
  chk(`The flow ${FLOW}`, 'An HTTP Request GET with Key_Vault_Config reads /secrets/ and the name from kv.secret.name', {
    flow: FLOW,
    has: '<http:request(?=[^>]*config-ref="Key_Vault_Config")(?=[^>]*method="GET")(?=[^>]*path="/secrets/\\$\\{kv\\.secret\\.name\\}")',
  }),
  chk(`The flow ${FLOW}`, 'A Set Variable dbPassword keeps the secret', { flow: FLOW, has: '<set-variable(?=[^>]*variableName="dbPassword")' }),
  chk(`The flow ${FLOW}`, 'No Logger writes dbPassword', { flow: FLOW, has: '<set-variable(?=[^>]*variableName="dbPassword")', not: '<logger[^>]*dbPassword' }),
]

// ---------- 2. brightmart-app-template ----------
const LOG4J_FIXED = log4jTemplate()
// the template of the team before it forwards anything: the CloudHub appender only
const LOG4J_START = LOG4J_FIXED.replace(/ {4}<Http name="Splunk"[\s\S]*?<\/Async>\n/, '').replace(/ {6}<AppenderRef ref="AsyncSplunk"\/>\n/, '')

const TEMPLATE_MAIN = wrapMule(`<flow name="template-flow">
  <logger level="INFO" message="Started from the Brightmart app template"/>
</flow>`)

const LOG_BRIEF = `Every Brightmart API, System, Process or Experience, starts from the project ${TEMPLATE} and keeps its log4j2.xml. Security wants all application logs in Splunk: the index mule, the HTTP Event Collector on splunk.brightmart.lab port 8088 and the token mule-golive that you made in the Splunk console. The Mule logs must also stay in Runtime Manager, so the CloudHub appender stays.

The token is a password for writing into Splunk. It never goes into the file. The file reads it from the system property splunk.hec.token, and Runtime Manager passes the properties of an app as system properties, so one jar can run with the Sandbox token and the Production token. You set that property when the apps are deployed, in part 17.

Open src/main/resources/log4j2.xml (Package Explorer) and add:
1. An Http appender named Splunk with the url https://splunk.brightmart.lab:8088/services/collector/raw?index=mule&amp;sourcetype=mule:app, and inside it a Property Authorization with the value Splunk \${sys:splunk.hec.token} and a JsonLayout.
2. An Async appender named AsyncSplunk that wraps the Http appender with an AppenderRef, so a slow Splunk never slows a flow.
3. In the AsyncRoot logger an AppenderRef to AsyncSplunk, next to the one to CLOUDHUB.`

const LOG_CHECKS = [
  chk('The Splunk appender', 'An Http appender named Splunk posts to https://splunk.brightmart.lab:8088/services/collector/raw and the index mule', { in: 'log4j2.xml', has: '<Http name="Splunk"[^>]*url="https://splunk\\.brightmart\\.lab:8088/services/collector/raw\\?index=mule' }),
  chk('The Splunk appender', 'The Authorization property reads the token from the system property splunk.hec.token', { in: 'log4j2.xml', has: '<Property name="Authorization" value="Splunk \\$\\{sys:splunk\\.hec\\.token\\}"' }),
  chk('The Splunk appender', 'No token is written in the file', { in: 'log4j2.xml', has: '<Http name="Splunk"', not: 'value="Splunk (?!\\$\\{)' }),
  chk('The Splunk appender', 'The Http appender writes JSON with a JsonLayout', { in: 'log4j2.xml', has: '<Http name="Splunk".*<JsonLayout' }),
  chk('The loggers', 'An Async appender AsyncSplunk wraps the Http appender', { in: 'log4j2.xml', has: '<Async name="AsyncSplunk"[^>]*>\\s*<AppenderRef ref="Splunk"' }),
  chk('The loggers', 'The root logger sends to AsyncSplunk and not to the Http appender directly', { in: 'log4j2.xml', has: '<AsyncRoot[^>]*>.*ref="AsyncSplunk"', not: '<AsyncRoot[^>]*>(?:(?!</).)*ref="Splunk"' }),
  chk('The loggers', 'The root logger still sends to the CloudHub appender CLOUDHUB', { in: 'log4j2.xml', has: '<AsyncRoot[^>]*>.*ref="CLOUDHUB"' }),
  chk('The loggers', 'The CloudHub appender stays in the file', { in: 'log4j2.xml', has: '<Log4J2CloudhubLogAppender name="CLOUDHUB"' }),
]

const historyProject = () => projectOf({ name: APP, pkg: APP, files: { [MAIN(APP)]: MAIN_START, [GLOBAL]: wrapMule(''), [YAML]: YAML_START } })
const templateProject = () => projectOf({ name: TEMPLATE, files: { [MAIN(TEMPLATE)]: TEMPLATE_MAIN, [LOG4J]: LOG4J_START } })

const historyTask = () => taskOf({
  title: `Properties and secrets of ${APP}`,
  brief: HISTORY_BRIEF,
  checks: HISTORY_CHECKS,
  fixedFiles: { [YAML]: YAML_FIXED, [GLOBAL]: GLOBAL_FIXED, [MAIN(APP)]: MAIN_FIXED },
  doneText: 'The project holds no secret. The task is done.',
  countText: 'conditions met',
})
const templateTask = () => taskOf({
  title: 'Send the logs to Splunk',
  brief: LOG_BRIEF,
  checks: LOG_CHECKS,
  fixedFiles: { [LOG4J]: LOG4J_FIXED },
  doneText: 'log4j2.xml forwards to Splunk. The task is done.',
  countText: 'conditions met',
  commit: false,
})

export default {
  start(state) {
    return withProject(withProject(withoutJar(state, APP), historyProject(), historyTask()), templateProject(), templateTask())
  },
  steps: [
    {
      after: 'Get on secrets only',
      step: {
        title: `Studio: properties and secrets of ${APP}`,
        how: `Open Anypoint Studio from the console menu and do the task in its Task tab: the properties and the secrets of ${APP}. Then Project, Team, Commit and Push, so the pipeline builds the jar the next step deploys.`,
        done: studioDone(APP),
      },
    },
    {
      after: 'Create the token',
      step: {
        title: 'Studio: log4j2.xml sends the logs to Splunk',
        how: `Open Anypoint Studio from the console menu. It opens ${TEMPLATE}: do the task in its Task tab, the Splunk appender with the token as a property.`,
        done: studioDone(TEMPLATE, { commit: false }),
      },
    },
  ],
  solve: (s) => solveProject(solveProject(s, APP), TEMPLATE, { commit: false }),
}
