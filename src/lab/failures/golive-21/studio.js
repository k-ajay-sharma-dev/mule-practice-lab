// The Studio tasks of go-live part 29: two projects that hold a value from the old world. The project is the source of what
// the pipeline deploys next, so a fix in Runtime Manager is lost at the next deploy if the project still says the old value.
//   loyalty-crm-sys-api: the keystore of the Salesforce connection is typed in the XML and in config.yaml (2027)
//   sap-orders-sys-api:  the program ID of the SAP listener has a typo in config.yaml and is typed again in the XML
import { wrapMule } from '../../../studio/lab-task.js'
import { loosened } from '../../loosen.js'
import { commitStudio } from '../../github.js'
import { markStudioTask, saveStudioFiles } from '../../platform.js'
import { chk } from '../../studio-project/kit.js'
import { SAP_APP, SAP_PID, SAP_PID_BAD, SF_APP, SF_CERT_NEW, SF_CERT_OLD } from './base.js'

const YAML = 'src/main/resources/config.yaml'
const MAIN = (app) => `src/main/mule/${app}.xml`
const SECURE = `<configuration-properties file="config.yaml"/>
<secure-properties:config name="Secure_Properties" file="secure.yaml" key="\${mule.key}">
  <secure-properties:encrypt algorithm="Blowfish"/>
</secure-properties:config>
`

const sfXml = (keyStore) => `${SECURE}
<salesforce:sfdc-config name="Salesforce_Config">
  <salesforce:jwt-connection consumerKey="\${salesforce.consumerKey}" keyStore="${keyStore}" storePassword="\${secure::salesforce.keyStorePassword}" principal="\${salesforce.principal}" audienceUrl="\${salesforce.audienceUrl}" tokenEndpoint="\${salesforce.url}/services/oauth2/token"/>
</salesforce:sfdc-config>

<flow name="loyalty-customer-sync">
  <logger level="INFO" message="Loyalty sync started"/>
  <salesforce:upsert config-ref="Salesforce_Config" objectType="Account" externalIdFieldName="Brightmart_Customer_Id__c"/>
  <logger level="INFO" message="Loyalty members upserted"/>
</flow>`
const sfYaml = (cert) => `http:
  port: "8081"
salesforce:
  url: "https://login.salesforce.com"
  audienceUrl: "https://login.salesforce.com"
  consumerKey: "3MVG9lab.BrightmartLoyaltySync.118"
  keyStore: "${cert}.jks"
  principal: "mule.loyalty@brightmart.example"
`

const sapXml = (pid) => `${SECURE}
<sap:sap-config name="SAP_Config">
  <sap:simple-connection-provider-connection applicationServerHost="\${sap.applicationServerHost}" systemNumber="\${sap.systemNumber}" client="\${sap.client}" username="\${sap.username}" password="\${secure::sap.password}"/>
</sap:sap-config>

<flow name="receive-invoice-idoc">
  <sap:document-listener config-ref="SAP_Config" gatewayHost="\${sap.gatewayHost}" gatewayService="\${sap.gatewayService}" programID="${pid}" connectionCount="\${sap.connectionCount}"/>
  <logger level="INFO" message="#['IDoc ' ++ payload.IDOC.EDI_DC40.DOCNUM ++ ' received']"/>
</flow>`
const sapYaml = (pid) => `http:
  port: "8081"
sap:
  applicationServerHost: "sap-prd.brightmart.lab"
  systemNumber: "00"
  client: "100"
  username: "MULE_RFC"
  gatewayHost: "sap-prd.brightmart.lab"
  gatewayService: "sapgw00"
  programId: "${pid}"
  connectionCount: "1"
`

export const TASKS = [
  {
    app: SF_APP,
    title: 'loyalty-crm-sys-api in Studio: the keystore of the new certificate',
    how: 'Open Anypoint Studio from the console menu and do the task of loyalty-crm-sys-api in its Task tab: the project still names the old keystore. Commit and Push when every line is ticked.',
    taskTitle: 'Use the keystore of the renewed certificate',
    brief: `The security team renewed the certificate of the connected app Brightmart Loyalty Sync. The new certificate is ${SF_CERT_NEW} and its keystore file is ${SF_CERT_NEW}.jks. The old keystore ${SF_CERT_OLD}.jks is still in two places of the project: in config.yaml, and typed into the JWT connection of the Salesforce Config. The pipeline deploys what the project says, so a value changed only in Runtime Manager comes back with the next deploy.

Change config.yaml to the new keystore, and make the JWT connection read the property salesforce.keyStore instead of a file name typed in the XML. Leave the consumer key, the principal and the audience as they are.

How to work: open Global Elements, the Salesforce Config, its connection, and read Key Store in the Configuration XML tab. Then open config.yaml from the Package Explorer. Commit when every line is ticked (Team, Commit and Push).`,
    xml: sfXml(`${SF_CERT_OLD}.jks`),
    fixedXml: sfXml('${salesforce.keyStore}'),
    yaml: sfYaml(SF_CERT_OLD),
    fixedYaml: sfYaml(SF_CERT_NEW),
    checks: [
      chk('The property', `config.yaml names the keystore ${SF_CERT_NEW}.jks`, { in: 'config.yaml', has: `keyStore:\\s*"?${SF_CERT_NEW}\\.jks` }),
      chk('The property', 'The old keystore is not left in config.yaml', { in: 'config.yaml', not: SF_CERT_OLD }),
      chk('Global Elements', 'The JWT connection reads the key store from ${salesforce.keyStore}', { has: 'jwt-connection[^>]*keyStore="\\$\\{salesforce\\.keyStore\\}"' }),
      chk('Global Elements', 'No keystore file name is typed in the XML', { not: 'keyStore="brightmart' }),
      chk('Keep what works', 'The consumer key, the principal and the audience still come from properties', { has: 'consumerKey="\\$\\{salesforce\\.consumerKey\\}"[^>]*principal="\\$\\{salesforce\\.principal\\}"[^>]*audienceUrl="\\$\\{salesforce\\.audienceUrl\\}"' }),
      chk('Keep what works', 'The flow loyalty-customer-sync still upserts Accounts on Brightmart_Customer_Id__c', { flow: 'loyalty-customer-sync', has: '<salesforce:upsert[^>]*objectType="Account"[^>]*externalIdFieldName="Brightmart_Customer_Id__c"' }),
    ],
  },
  {
    app: SAP_APP,
    title: 'sap-orders-sys-api in Studio: the program ID of the listener',
    how: 'Open Anypoint Studio from the console menu and do the task of sap-orders-sys-api in its Task tab: the listener of the project registers a program ID that SAP does not know. Commit and Push when every line is ticked.',
    taskTitle: 'Register the program ID that SAP calls',
    brief: `The invoices of SAP are sent to the registered server program MULE_BRIGHTMART, the program ID of the destination ${'MULE_BRIGHTMART_DEST'} in SM59. The listener of this project registers ${SAP_PID_BAD}, one letter short, and it is typed twice: in config.yaml and again in the SAP document listener of the flow receive-invoice-idoc. SAP finds no program with that name, so its invoices wait in SM58.

Make config.yaml hold ${SAP_PID} and make the listener read the property sap.programId instead of a typed value, so that the console, the project and SAP all say the same. Leave the other settings.

How to work: open the flow receive-invoice-idoc and read Program ID of the SAP document listener in the Configuration XML tab. Then open config.yaml from the Package Explorer. Commit when every line is ticked (Team, Commit and Push).`,
    xml: sapXml(SAP_PID_BAD),
    fixedXml: sapXml('${sap.programId}'),
    yaml: sapYaml(SAP_PID_BAD),
    fixedYaml: sapYaml(SAP_PID),
    checks: [
      chk('The property', `config.yaml has the program ID ${SAP_PID}`, { in: 'config.yaml', has: `programId:\\s*"?${SAP_PID}"?(?=\\s|$)` }),
      chk('The property', `The typo ${SAP_PID_BAD} is not left in config.yaml`, { in: 'config.yaml', not: SAP_PID_BAD }),
      chk('Flow receive-invoice-idoc', 'The document listener reads the program ID from ${sap.programId}', { flow: 'receive-invoice-idoc', has: 'sap:document-listener[^>]*programID="\\$\\{sap\\.programId\\}"' }),
      chk('Flow receive-invoice-idoc', 'No program ID is typed in the listener', { flow: 'receive-invoice-idoc', not: 'programID="MULE' }),
      chk('Keep what works', 'The gateway host and the gateway service still come from properties', { flow: 'receive-invoice-idoc', has: 'gatewayHost="\\$\\{sap\\.gatewayHost\\}"[^>]*gatewayService="\\$\\{sap\\.gatewayService\\}"' }),
    ],
  },
]

// the two projects of the System APIs are made, with the faulty files and the task of the lab
const POM = (name) => `<project>
  <modelVersion>4.0.0</modelVersion>
  <groupId>com.brightmart</groupId>
  <artifactId>${name}</artifactId>
  <version>1.0.0</version>
  <packaging>mule-application</packaging>
</project>
`
const ARTIFACT = `{
  "minMuleVersion": "4.6.0"
}
`
export function startStudio(state) {
  const s = state
  s.studioTasks = { ...s.studioTasks }
  const made = TASKS.map((t) => {
    s.studioTasks[t.app] = { title: t.taskTitle, hints: true, brief: t.brief, checks: loosened(t.checks), fixed: '', fixedFiles: { [MAIN(t.app)]: wrapMule(t.fixedXml), [YAML]: t.fixedYaml }, doneText: 'Every line is done. The task is done.', countText: 'lines done' }
    return { name: t.app, assetId: t.app, version: '1.0.0', raml: '', autodiscovery: null, jar: null, pkg: t.app, files: { [MAIN(t.app)]: wrapMule(t.xml), [YAML]: t.yaml, 'pom.xml': POM(t.app), 'mule-artifact.json': ARTIFACT } }
  })
  s.studio = [...s.studio.filter((p) => !TASKS.some((t) => t.app === p.name)), ...made]
  return s
}
export const studioStep = (app) => {
  const t = TASKS.find((x) => x.app === app)
  return { title: t.title, how: t.how, done: (s) => Boolean(s.studio?.find((p) => p.name === app)?.taskDone) }
}
export function solveStudio(state) {
  let s = state
  for (const t of TASKS) {
    const p = s.studio.find((x) => x.name === t.app)
    s = commitStudio(markStudioTask(saveStudioFiles(s, t.app, { ...p.files, [MAIN(t.app)]: wrapMule(t.fixedXml), [YAML]: t.fixedYaml }), t.app), t.app)
  }
  return s
}
