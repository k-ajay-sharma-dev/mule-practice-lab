// Project tasks of the end-to-end labs, part A: Salesforce, SAP, Workday, ServiceNow, Dynamics, Shopify, Epic, HL7, AWS, Snowflake.
// Each project: global.xml, the implementation file, common.xml, error-handling.xml and config.yaml.
import { chk } from './kit.js'
import { wrapMule } from '../../studio/lab-task.js'

// `@{name}` stands for a Mule property placeholder in the model answers below
const X = (s) => wrapMule(s.replace(/@\{/g, '${'))
const M = 'src/main/mule/'
const RES = 'src/main/resources/config.yaml'

const PF = 'Project files'
const G = 'Global configuration'
const S = 'Sub-flows'
const FAIL = 'Failure scenarios'
const PR = 'Properties'

// <tag with all of these attributes, in any order>
const A = (tag, ...a) => `<${tag}\\s` + a.map((x) => `(?=[^>]*${x})`).join('')
const fr = (n) => `<flow-ref\\s+name="${n}"`
const seq = (...n) => n.map(fr).join('.*?')
// the handler for an error type logs it (log-error) and sets the status code
const errHas = (type, code) => `type="[^"]*${type}[^"]*">(?:(?!</on-error).)*?<flow-ref\\s+name="log-error"(?:(?!</on-error).)*?value="${code}"`

const globalFile = (body) =>
  X(`<configuration-properties file="config.yaml"/>
<secure-properties:config name="Secure_Properties_Config" file="secure.yaml" key="@{mule.key}"/>
${body}`)

const errorFile = (cases) =>
  X(`<configuration defaultErrorHandler-ref="global-error-handler"/>

<error-handler name="global-error-handler">
${cases
  .map((c) => {
    const mode = c.mode ?? 'propagate'
    const log = c.log === false ? '' : '    <flow-ref name="log-error"/>\n'
    const answer = c.code
      ? `    <set-variable variableName="httpStatus" value="${c.code}"/>
    <set-payload value="#[output application/json --- { message: '${c.msg}', correlationId: correlationId }]"/>
`
      : ''
    return `  <on-error-${mode} type="${c.t}">
${log}${c.extra ?? ''}${answer}  </on-error-${mode}>`
  })
  .join('\n')}
  <on-error-propagate type="ANY">
    <flow-ref name="log-error"/>
    <set-variable variableName="httpStatus" value="500"/>
    <set-payload value="#[output application/json --- { message: 'Unexpected error', correlationId: correlationId }]"/>
  </on-error-propagate>
</error-handler>

<sub-flow name="log-error">
  <logger level="ERROR" message="#['Failure ' ++ (error.errorType.identifier default 'UNKNOWN') ++ ': ' ++ (error.description default '') ++ ', correlation ' ++ correlationId]"/>
</sub-flow>`)

// the checks every project has: the files, the default error handler, log-error, secure properties
const base = (impl) => [
  chk(PF, 'Create global.xml with the configuration-properties element for config.yaml and the connector configurations', { in: 'global.xml', has: '<configuration-properties\\s+file="config\\.yaml"' }),
  chk(PF, `Create ${impl} with the flows of the integration`, { in: impl, has: '<flow\\s' }),
  chk(PF, 'Create common.xml with the sub-flows the flows share', { in: 'common.xml', has: '<sub-flow\\s' }),
  chk(PF, 'Create error-handling.xml with the global error handler named global-error-handler', { in: 'error-handling.xml', has: '<error-handler\\s+name="global-error-handler"' }),
  chk(G, 'Make global-error-handler the default error handler of the application: in error-handling.xml add the configuration element with defaultErrorHandler-ref', { in: 'error-handling.xml', has: '<configuration\\s[^>]*defaultErrorHandler-ref="global-error-handler"' }),
  chk(G, 'Add a secure-properties config that reads secure.yaml, for the secrets', { in: 'global.xml', has: '<secure-properties:config\\s' }),
  chk(S, 'In error-handling.xml create the sub-flow log-error: it logs at ERROR the error type, error.description and the correlation id', { in: 'error-handling.xml', flow: 'log-error', has: 'level="ERROR".*?error\\.description.*?correlationId' }),
]
const props = (...rest) => rest

export const PROJECT = {}

// ---------------------------------------------------------------------------------------------------------------------
// Salesforce: loyalty members from SQL Server to Account
PROJECT['p-e2e-salesforce'] = {
  brief:
    'Brightmart loyalty members wait in SQL Server (dbo.loyalty_members, sync_status PENDING) and must reach Salesforce as Account records every few minutes. The API specification is imported, so the APIkit flows already exist and call your flow get-member with flow-ref (GET /members/{customerId}). Build a project of four Mule files: global.xml, loyalty-sync.xml, common.xml and error-handling.xml, plus config.yaml. The sync flow reads a batch, maps it, upserts on the external id, retries on transient errors, and marks every row SYNCED or FAILED with the reason, so one bad row never stops the run. Salesforce or database down gives 503, an unknown member 404, a customer id that is not a number 400. Passwords and the security token are secure properties.',
  fixedFiles: {
    [M + 'global.xml']: globalFile(`<db:config name="Database_Config">
  <db:mssql-connection host="@{db.host}" port="@{db.port}" databaseName="@{db.database}" user="@{db.user}" password="@{secure::db.password}"/>
</db:config>
<salesforce:sfdc-config name="Salesforce_Config">
  <salesforce:basic-connection url="@{salesforce.url}/services/Soap/u/61.0" username="@{salesforce.username}" password="@{secure::salesforce.password}" securityToken="@{secure::salesforce.securityToken}"/>
</salesforce:sfdc-config>`),
    [M + 'loyalty-sync.xml']: X(`<flow name="loyalty-sync-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="@{sync.frequencyMinutes}" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <logger level="INFO" message="#['Loyalty sync started, correlation ' ++ correlationId]"/>
  <flow-ref name="read-pending-members"/>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <logger level="INFO" message="No pending members"/>
    </when>
    <otherwise>
      <flow-ref name="members-to-accounts"/>
      <flow-ref name="upsert-accounts"/>
      <flow-ref name="mark-results"/>
    </otherwise>
  </choice>
  <flow-ref name="log-run-summary"/>
</flow>

<flow name="get-member">
  <set-variable variableName="customerId" value="#[attributes.uriParams.customerId]"/>
  <flow-ref name="validate-customer-id"/>
  <db:select config-ref="Database_Config">
    <db:sql>SELECT customer_id, name, tier, sync_status, sf_id, sync_error FROM dbo.loyalty_members WHERE customer_id = :id</db:sql>
    <db:input-parameters>#[{ id: vars.customerId }]</db:input-parameters>
  </db:select>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <raise-error type="APP:NOT_FOUND" description="Member not found"/>
    </when>
  </choice>
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ customerId: payload[0].customer_id, name: payload[0].name, tier: payload[0].tier, syncStatus: payload[0].sync_status, salesforceId: payload[0].sf_id, error: payload[0].sync_error }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>

<sub-flow name="read-pending-members">
  <db:select config-ref="Database_Config">
    <db:sql>SELECT TOP (:batchSize) customer_id, name, tier, city, country FROM dbo.loyalty_members WHERE sync_status = 'PENDING' ORDER BY customer_id</db:sql>
    <db:input-parameters>#[{ batchSize: p('sync.batchSize') as Number }]</db:input-parameters>
  </db:select>
  <set-variable variableName="members" value="#[payload]"/>
</sub-flow>

<sub-flow name="members-to-accounts">
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map {
  Name: $.name,
  Brightmart_Customer_Id__c: $.customer_id,
  Loyalty_Tier__c: $.tier,
  BillingCity: $.city,
  BillingCountry: $.country,
  Type: "Customer"
}]]></ee:set-payload></ee:message>
  </ee:transform>
</sub-flow>

<sub-flow name="upsert-accounts">
  <until-successful maxRetries="@{sync.retries}" millisBetweenRetries="@{sync.retryDelayMs}">
    <salesforce:upsert config-ref="Salesforce_Config" objectType="Account" externalIdFieldName="Brightmart_Customer_Id__c"/>
  </until-successful>
</sub-flow>

<sub-flow name="mark-results">
  <foreach collection="#[payload.items]">
    <choice>
      <when expression="#[payload.successful]">
        <flow-ref name="mark-row-synced"/>
      </when>
      <otherwise>
        <flow-ref name="mark-row-failed"/>
      </otherwise>
    </choice>
  </foreach>
</sub-flow>`),
    [M + 'common.xml']: X(`<sub-flow name="validate-customer-id">
  <choice>
    <when expression="#[not (vars.customerId matches /[0-9]+/)]">
      <raise-error type="APP:BAD_REQUEST" description="The customer id must be a number"/>
    </when>
  </choice>
</sub-flow>

<sub-flow name="mark-row-synced">
  <db:update config-ref="Database_Config">
    <db:sql>UPDATE dbo.loyalty_members SET sync_status = 'SYNCED', sf_id = :sfId, sync_error = NULL WHERE customer_id = :id</db:sql>
    <db:input-parameters>#[{ id: vars.members[vars.counter - 1].customer_id, sfId: payload.id }]</db:input-parameters>
  </db:update>
</sub-flow>

<sub-flow name="mark-row-failed">
  <logger level="WARN" message="#['Member ' ++ vars.members[vars.counter - 1].customer_id ++ ' refused by Salesforce, correlation ' ++ correlationId]"/>
  <db:update config-ref="Database_Config">
    <db:sql>UPDATE dbo.loyalty_members SET sync_status = 'FAILED', sync_error = :error WHERE customer_id = :id</db:sql>
    <db:input-parameters>#[{ id: vars.members[vars.counter - 1].customer_id, error: payload.errors[0].message default 'unknown' }]</db:input-parameters>
  </db:update>
</sub-flow>

<sub-flow name="log-run-summary">
  <logger level="INFO" message="#['Loyalty sync run done, ' ++ sizeOf(vars.members default []) ++ ' members, correlation ' ++ correlationId]"/>
</sub-flow>`),
    [M + 'error-handling.xml']: errorFile([
      { t: 'SALESFORCE:CONNECTIVITY, MULE:RETRY_EXHAUSTED', code: 503, msg: 'Salesforce is not available, the members stay PENDING' },
      { t: 'DB:CONNECTIVITY', code: 503, msg: 'The loyalty database is not available' },
      { t: 'APP:NOT_FOUND', code: 404, msg: 'Member not found', mode: 'continue' },
      { t: 'APP:BAD_REQUEST', code: 400, msg: 'The customer id must be a number', mode: 'continue' },
    ]),
    [RES]: `sync:
  batchSize: "200"
  retries: "3"
  retryDelayMs: "2000"
  frequencyMinutes: "5"
db:
  port: "1433"
`,
  },
  checks: [
    ...base('loyalty-sync.xml'),
    chk(G, 'Add the SQL Server config Database_Config (db:mssql-connection) with db.host, db.port, db.database, db.user and secure::db.password', { in: 'global.xml', has: `<db:config\\s+name="Database_Config".*?${A('db:mssql-connection', 'db\\.host', 'db\\.port', 'db\\.database', 'db\\.user', '(?:secure::)?db\\.password')}` }),
    chk(G, 'Add the Salesforce config Salesforce_Config with salesforce.url, salesforce.username, secure::salesforce.password and secure::salesforce.securityToken', { in: 'global.xml', has: `<salesforce:sfdc-config\\s+name="Salesforce_Config".*?${A('salesforce:basic-connection', 'salesforce\\.url', 'salesforce\\.username', '(?:secure::)?salesforce\\.password', '(?:secure::)?salesforce\\.securityToken')}` }),
    chk('Flow loyalty-sync-flow', 'Flow loyalty-sync-flow: a scheduler that runs every ${sync.frequencyMinutes} minutes', { flow: 'loyalty-sync-flow', has: '<scheduler>.*?<fixed-frequency[^>]*\\$\\{sync\\.frequencyMinutes\\}' }),
    chk('Flow loyalty-sync-flow', 'Flow loyalty-sync-flow: with flow-ref call read-pending-members, members-to-accounts, upsert-accounts and mark-results in this order', { flow: 'loyalty-sync-flow', has: seq('read-pending-members', 'members-to-accounts', 'upsert-accounts', 'mark-results') }),
    chk('Flow loyalty-sync-flow', 'Flow loyalty-sync-flow: a choice that does nothing more when the batch is empty (isEmpty(payload)) and a call to log-run-summary at the end', { flow: 'loyalty-sync-flow', has: `<choice>.*?isEmpty\\(payload\\).*?${fr('log-run-summary')}` }),
    chk('Flow get-member', 'Flow get-member (the implementation of GET /members/{customerId}): validates the id with flow-ref validate-customer-id, then reads the member from dbo.loyalty_members', { flow: 'get-member', has: `${fr('validate-customer-id')}.*?<db:select.*?loyalty_members.*?customer_id\\s*=\\s*:id` }),
    chk('Flow get-member', 'Flow get-member: raise-error APP:NOT_FOUND when the query returns nothing', { flow: 'get-member', has: 'isEmpty\\(payload\\).*?<raise-error\\s+type="APP:NOT_FOUND"' }),
    chk(S, 'Sub-flow read-pending-members: db:select of the rows with sync_status PENDING, TOP (:batchSize) with the parameter batchSize taken from sync.batchSize, kept in the variable members', { flow: 'read-pending-members', has: `<db:select.*?TOP\\s*\\(:batchSize\\).*?loyalty_members.*?PENDING.*?batchSize:\\s*p\\('sync\\.batchSize'\\).*?<set-variable\\s+variableName="members"` }),
    chk(S, 'Sub-flow members-to-accounts: a Transform Message that maps each row to an Account (Name, Brightmart_Customer_Id__c, Loyalty_Tier__c, BillingCity)', { flow: 'members-to-accounts', has: '<ee:transform.*?Brightmart_Customer_Id__c.*?Loyalty_Tier__c.*?BillingCity' }),
    chk(S, 'Sub-flow upsert-accounts: salesforce:upsert of the object Account on the external id Brightmart_Customer_Id__c', { flow: 'upsert-accounts', has: A('salesforce:upsert', 'objectType="Account"', 'externalIdFieldName="Brightmart_Customer_Id__c"') }),
    chk(S, 'Sub-flow mark-results: a foreach over payload.items with a choice that calls mark-row-synced or mark-row-failed with flow-ref', { flow: 'mark-results', has: `<foreach.*?<choice>.*?${fr('mark-row-synced')}.*?${fr('mark-row-failed')}` }),
    chk(S, 'Sub-flow mark-row-synced in common.xml: db:update that sets sync_status SYNCED, stores sf_id and clears sync_error', { in: 'common.xml', flow: 'mark-row-synced', has: `<db:update.*?sync_status\\s*=\\s*'SYNCED'.*?sf_id` }),
    chk(S, 'Sub-flow validate-customer-id in common.xml: raise-error APP:BAD_REQUEST when the id is not a number', { in: 'common.xml', flow: 'validate-customer-id', has: '<raise-error\\s+type="APP:BAD_REQUEST"' }),
    chk(S, 'Sub-flow log-run-summary in common.xml: logs how many members were handled and the correlation id', { in: 'common.xml', flow: 'log-run-summary', has: '<logger.*?correlationId' }),
    chk(FAIL, 'Failure, Salesforce down or retries used up (SALESFORCE:CONNECTIVITY, MULE:RETRY_EXHAUSTED): log it with log-error and answer 503', { in: 'error-handling.xml', has: errHas('SALESFORCE:CONNECTIVITY', 503) }),
    chk(FAIL, 'Failure, database down (DB:CONNECTIVITY): log it and answer 503', { in: 'error-handling.xml', has: errHas('DB:CONNECTIVITY', 503) }),
    chk(FAIL, 'Failure, unknown member (APP:NOT_FOUND): an on-error-continue that logs it and answers 404', { in: 'error-handling.xml', has: errHas('APP:NOT_FOUND', 404).replace('type=', 'on-error-continue\\s+type=') }),
    chk(FAIL, 'Failure, customer id that is not a number (APP:BAD_REQUEST): log it and answer 400', { in: 'error-handling.xml', has: errHas('APP:BAD_REQUEST', 400) }),
    chk(FAIL, 'Failure, transient Salesforce error: upsert-accounts retries with until-successful, maxRetries ${sync.retries} and millisBetweenRetries ${sync.retryDelayMs}', { flow: 'upsert-accounts', has: '<until-successful\\s(?=[^>]*\\$\\{sync\\.retries\\})(?=[^>]*\\$\\{sync\\.retryDelayMs\\})' }),
    chk(FAIL, 'Failure, one member refused by Salesforce: mark-row-failed logs a WARN and sets sync_status FAILED with sync_error, so the run goes on', { in: 'common.xml', flow: 'mark-row-failed', has: `<logger\\s+level="WARN".*?sync_status\\s*=\\s*'FAILED'.*?sync_error` }),
    chk(PR, 'config.yaml: sync with batchSize 200, retries 3, retryDelayMs 2000 and frequencyMinutes 5', { in: 'config.yaml', has: 'sync:\\s*batchSize:\\s*"?200"?\\s*retries:\\s*"?3"?\\s*retryDelayMs:\\s*"?2000"?\\s*frequencyMinutes:\\s*"?5' }),
    chk(PR, 'config.yaml: db port 1433', { in: 'config.yaml', has: 'db:\\s*port:\\s*"?1433' }),
    chk(PR, 'Read the three passwords and the token with the secure:: prefix (secure::db.password, secure::salesforce.password, secure::salesforce.securityToken)', { in: 'global.xml', has: 'secure::db\\.password.*?secure::salesforce\\.password.*?secure::salesforce\\.securityToken|secure::salesforce.*?secure::db\\.password' }),
  ],
}

// ---------------------------------------------------------------------------------------------------------------------
// SAP: order to IDoc ORDERS05, status back from ALEAUD
PROJECT['p-e2e-sap'] = {
  brief:
    'Brightmart web orders go to SAP as IDoc ORDERS05, and SAP answers later with an audit IDoc ALEAUD01 that says if the order was posted (STATUS 53) or not (51). The imported specification gives POST /orders and GET /orders/{orderId}; the APIkit flows call your flows post-order and get-order-status with flow-ref. Build global.xml, sap-orders.xml, common.xml and error-handling.xml plus config.yaml. post-order checks the order, maps it to ORDERS05, sends it with retries and answers 202. A listener flow takes the audit IDoc and keeps the status of the order in an object store, which get-order-status reads. SAP down or too slow gives 503 once the retries are used up, unknown order 404, an order without items 400. The SAP password is a secure property.',
  fixedFiles: {
    [M + 'global.xml']: globalFile(`<sap:sap-config name="SAP_Config">
  <sap:simple-connection-provider-connection applicationServerHost="@{sap.applicationServerHost}" systemNumber="@{sap.systemNumber}" client="@{sap.client}" username="@{sap.username}" password="@{secure::sap.password}"/>
</sap:sap-config>
<sap:sap-config name="SAP_Listener_Config">
  <sap:simple-connection-provider-connection applicationServerHost="@{sap.applicationServerHost}" systemNumber="@{sap.systemNumber}" client="@{sap.client}" username="@{sap.username}" password="@{secure::sap.password}"/>
</sap:sap-config>
<os:object-store name="Order_Status_Store" persistent="true" entryTtl="@{orders.statusTtlDays}" entryTtlUnit="DAYS"/>`),
    [M + 'sap-orders.xml']: X(`<flow name="post-order">
  <set-variable variableName="orderId" value="#[payload.orderId]"/>
  <flow-ref name="validate-order"/>
  <flow-ref name="order-to-orders05"/>
  <flow-ref name="send-idoc"/>
  <flow-ref name="log-order-step"/>
  <set-variable variableName="httpStatus" value="202"/>
  <set-payload value="#[output application/json --- { orderId: vars.orderId, status: 'ACCEPTED' }]"/>
</flow>

<flow name="get-order-status">
  <set-variable variableName="orderId" value="#[attributes.uriParams.orderId]"/>
  <os:retrieve key="#[vars.orderId]" objectStore="Order_Status_Store"/>
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ orderId: vars.orderId, status: payload }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>

<flow name="sap-status-listener-flow">
  <sap:document-listener config-ref="SAP_Listener_Config" gatewayHost="@{sap.gatewayHost}" gatewayService="@{sap.gatewayService}" programID="@{sap.programId}" connectionCount="@{sap.connectionCount}"/>
  <set-variable variableName="orderId" value="#[payload.ALEAUD01.IDOC.E1STATE.STAPA1]"/>
  <set-variable variableName="state" value="#[payload.ALEAUD01.IDOC.E1STATE.STATUS]"/>
  <choice>
    <when expression="#[vars.state == '53']">
      <set-variable variableName="orderStatus" value="POSTED"/>
    </when>
    <otherwise>
      <logger level="WARN" message="#['Order ' ++ vars.orderId ++ ' not posted by SAP, status ' ++ vars.state ++ ', correlation ' ++ correlationId]"/>
      <set-variable variableName="orderStatus" value="NOT_POSTED"/>
    </otherwise>
  </choice>
  <flow-ref name="store-order-status"/>
</flow>`),
    [M + 'common.xml']: X(`<sub-flow name="validate-order">
  <choice>
    <when expression="#[isEmpty(payload.items) or isEmpty(payload.customer) or sizeOf(payload.items) &gt; (p('orders.maxItems') as Number)]">
      <raise-error type="APP:BAD_REQUEST" description="The order needs a customer and between 1 and the maximum number of items"/>
    </when>
  </choice>
</sub-flow>

<sub-flow name="order-to-orders05">
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/xml
---
ORDERS05: { IDOC @(BEGIN: "1"): {
  EDI_DC40 @(SEGMENT: "1"): { IDOCTYP: "ORDERS05", MESTYP: "ORDERS", SNDPRT: "LS", SNDPRN: "BRIGHTWEB", RCVPRT: "LS", RCVPRN: "HRPCLNT100" },
  E1EDK14 @(SEGMENT: "1"): { QUALF: "008", ORGID: "1000" },
  E1EDKA1 @(SEGMENT: "1"): { PARVW: "AG", PARTN: payload.customer },
  E1EDK02 @(SEGMENT: "1"): { QUALF: "001", BELNR: payload.orderId },
  (payload.items map (it, i) -> E1EDP01 @(SEGMENT: "1"): {
    POSEX: (i + 1) * 10 as String {format: "000000"}, MENGE: it.qty, MENEE: "PCE",
    E1EDP19 @(SEGMENT: "1"): { QUALF: "002", IDTNR: it.material } })
} }]]></ee:set-payload></ee:message>
  </ee:transform>
</sub-flow>

<sub-flow name="send-idoc">
  <until-successful maxRetries="@{retry.attempts}" millisBetweenRetries="@{retry.delayMs}">
    <sap:send config-ref="SAP_Config" idocName="ORDERS05"/>
  </until-successful>
</sub-flow>

<sub-flow name="store-order-status">
  <os:store key="#[vars.orderId]" objectStore="Order_Status_Store">
    <os:value>#[vars.orderStatus]</os:value>
  </os:store>
</sub-flow>

<sub-flow name="log-order-step">
  <logger level="INFO" message="#['ORDERS05 sent for ' ++ vars.orderId ++ ', correlation ' ++ correlationId]"/>
</sub-flow>`),
    [M + 'error-handling.xml']: errorFile([
      { t: 'SAP:CONNECTIVITY, MULE:RETRY_EXHAUSTED', code: 503, msg: 'SAP is not available' },
      { t: 'OS:KEY_NOT_FOUND, APP:NOT_FOUND', code: 404, msg: 'No status for this order yet', mode: 'continue' },
      { t: 'APP:BAD_REQUEST', code: 400, msg: 'The order is not valid', mode: 'continue' },
    ]),
    [RES]: `sap:
  systemNumber: "00"
  client: "100"
  gatewayService: "sapgw00"
  connectionCount: "2"
orders:
  maxItems: "200"
  statusTtlDays: "30"
retry:
  attempts: "3"
  delayMs: "3000"
`,
  },
  checks: [
    ...base('sap-orders.xml'),
    chk(G, 'Add the client config SAP_Config (sap:simple-connection-provider-connection) with sap.applicationServerHost, sap.systemNumber, sap.client, sap.username and secure::sap.password', { in: 'global.xml', has: `<sap:sap-config\\s+name="SAP_Config".*?${A('sap:simple-connection-provider-connection', 'sap\\.applicationServerHost', 'sap\\.systemNumber', 'sap\\.client', 'sap\\.username', '(?:secure::)?sap\\.password')}` }),
    chk(G, 'Add the listener config SAP_Listener_Config (sap:simple-connection-provider-connection) with sap.applicationServerHost, sap.systemNumber, sap.client, sap.username and secure::sap.password', { in: 'global.xml', has: `<sap:sap-config\\s+name="SAP_Listener_Config".*?${A('sap:simple-connection-provider-connection', 'sap\\.applicationServerHost', 'sap\\.systemNumber', 'sap\\.client', 'sap\\.username', '(?:secure::)?sap\\.password')}` }),
    chk(G, 'Add a persistent object store Order_Status_Store (os:object-store) for the status of the orders', { in: 'global.xml', has: '<os:object-store\\s(?=[^>]*name="Order_Status_Store")(?=[^>]*persistent="true")' }),
    chk('Flow post-order', 'Flow post-order (POST /orders): flow-ref validate-order, order-to-orders05, send-idoc and log-order-step in this order', { flow: 'post-order', has: seq('validate-order', 'order-to-orders05', 'send-idoc', 'log-order-step') }),
    chk('Flow post-order', 'Flow post-order: answer with the variable httpStatus 202 and a payload with the orderId and status ACCEPTED', { flow: 'post-order', has: 'variableName="httpStatus"\\s+value="202".*?<set-payload.*?ACCEPTED' }),
    chk('Flow get-order-status', 'Flow get-order-status (GET /orders/{orderId}): os:retrieve of the order id from Order_Status_Store', { flow: 'get-order-status', has: '<os:retrieve\\s(?=[^>]*objectStore="Order_Status_Store")' }),
    chk('Flow sap-status-listener-flow', 'Flow sap-status-listener-flow: a sap:document-listener on SAP_Listener_Config with the registration settings sap.gatewayHost, sap.gatewayService, sap.programId and sap.connectionCount, that reads the order id from E1STATE.STAPA1 and the status from E1STATE.STATUS', { flow: 'sap-status-listener-flow', has: '<sap:document-listener\\s(?=[^>]*SAP_Listener_Config)(?=[^>]*sap\\.gatewayHost)(?=[^>]*sap\\.gatewayService)(?=[^>]*programID="[^"]*sap\\.programId)(?=[^>]*sap\\.connectionCount).*?E1STATE\\.STAPA1.*?E1STATE\\.STATUS' }),
    chk('Flow sap-status-listener-flow', 'Flow sap-status-listener-flow: a choice on STATUS 53 (POSTED), otherwise log a WARN and keep NOT_POSTED; then flow-ref store-order-status', { flow: 'sap-status-listener-flow', has: `<choice>.*?'53'.*?POSTED.*?<logger\\s+level="WARN".*?NOT_POSTED.*?${fr('store-order-status')}` }),
    chk(S, 'Sub-flow validate-order in common.xml: raise-error APP:BAD_REQUEST when the order has no items, no customer or more items than orders.maxItems', { in: 'common.xml', flow: 'validate-order', has: 'isEmpty\\(payload\\.items\\).*?orders\\.maxItems.*?<raise-error\\s+type="APP:BAD_REQUEST"' }),
    chk(S, 'Sub-flow order-to-orders05 in common.xml: a Transform Message to application/xml with the root ORDERS05 and the segments E1EDK14, E1EDKA1, E1EDK02 and E1EDP01 for each item', { in: 'common.xml', flow: 'order-to-orders05', has: 'output application/xml.*?ORDERS05.*?E1EDK14.*?E1EDKA1.*?E1EDK02.*?E1EDP01' }),
    chk(S, 'Sub-flow send-idoc in common.xml: sap:send (Send IDoc) with idocName ORDERS05', { in: 'common.xml', flow: 'send-idoc', has: A('sap:send', 'idocName="ORDERS05"') }),
    chk(S, 'Sub-flow store-order-status in common.xml: os:store of the order status under the order id in Order_Status_Store', { in: 'common.xml', flow: 'store-order-status', has: '<os:store\\s(?=[^>]*Order_Status_Store)' }),
    chk(S, 'Sub-flow log-order-step in common.xml: logs the order id and the correlation id', { in: 'common.xml', flow: 'log-order-step', has: '<logger.*?orderId.*?correlationId' }),
    chk(FAIL, 'Failure, SAP not reachable or too slow until the retries are used up (SAP:CONNECTIVITY, MULE:RETRY_EXHAUSTED): log it and answer 503', { in: 'error-handling.xml', has: errHas('SAP:CONNECTIVITY', 503) }),
    chk(FAIL, 'Failure, no status for the order yet (OS:KEY_NOT_FOUND, APP:NOT_FOUND): log it and answer 404', { in: 'error-handling.xml', has: errHas('OS:KEY_NOT_FOUND', 404) }),
    chk(FAIL, 'Failure, order without items (APP:BAD_REQUEST from validate-order): log it and answer 400', { in: 'error-handling.xml', has: errHas('APP:BAD_REQUEST', 400) }),
    chk(FAIL, 'Failure, transient SAP error: send-idoc retries with until-successful, maxRetries ${retry.attempts} and millisBetweenRetries ${retry.delayMs}', { in: 'common.xml', flow: 'send-idoc', has: '<until-successful\\s(?=[^>]*\\$\\{retry\\.attempts\\})(?=[^>]*\\$\\{retry\\.delayMs\\})' }),
    chk(FAIL, 'Failure, SAP did not post the order (status 51): the listener keeps NOT_POSTED and logs a WARN with the order id and the correlation id', { flow: 'sap-status-listener-flow', has: '<logger\\s+level="WARN"(?=[^>]*orderId)(?=[^>]*correlationId)' }),
    chk(PR, 'config.yaml: sap with systemNumber, client, gatewayService and connectionCount', { in: 'config.yaml', has: 'sap:\\s*systemNumber:.*?client:.*?gatewayService:.*?connectionCount:' }),
    chk(PR, 'config.yaml: orders with maxItems 200 and statusTtlDays 30', { in: 'config.yaml', has: 'orders:\\s*maxItems:\\s*"?200"?\\s*statusTtlDays:\\s*"?30' }),
    chk(PR, 'config.yaml: retry with attempts 3 and delayMs 3000', { in: 'config.yaml', has: 'retry:\\s*attempts:\\s*"?3"?\\s*delayMs:\\s*"?3000' }),
  ],
}

// ---------------------------------------------------------------------------------------------------------------------
// Workday: RaaS report to the badge database
PROJECT['p-e2e-workday'] = {
  brief:
    'Every 15 minutes the badge system must learn the workers that changed in Workday. The integration calls a Workday RaaS report with a watermark, maps each worker to a badge holder and upserts it in SQL Server (dbo.badge_holders). A worker without an email or without a known site is not written: it goes to a reject list in an object store. The imported API has GET /sync/status and POST /sync/replay; the APIkit flows call your flows get-sync-status and post-sync-replay with flow-ref. Build global.xml, badge-sync.xml, common.xml, error-handling.xml and config.yaml. Workday down gives 503, timeout 504, refused credentials 401, nothing to replay 404. The Workday and database passwords are secure properties.',
  fixedFiles: {
    [M + 'global.xml']: globalFile(`<http:request-config name="Workday_RaaS_Config" responseTimeout="@{workday.responseTimeout}">
  <http:request-connection protocol="HTTPS" host="@{workday.host}" port="443">
    <http:authentication>
      <http:basic-authentication username="@{workday.username}" password="@{secure::workday.password}"/>
    </http:authentication>
    <reconnection>
      <reconnect count="@{workday.retries}" frequency="@{workday.retryDelayMs}"/>
    </reconnection>
  </http:request-connection>
</http:request-config>
<db:config name="Badge_Database_Config">
  <db:mssql-connection host="@{db.host}" port="1433" databaseName="@{db.database}" user="@{db.user}" password="@{secure::db.password}"/>
</db:config>
<os:object-store name="Badge_Store" persistent="true"/>`),
    [M + 'badge-sync.xml']: X(`<flow name="badge-sync-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="@{sync.frequencyMinutes}" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <flow-ref name="run-badge-sync"/>
</flow>

<sub-flow name="run-badge-sync">
  <logger level="INFO" message="#['Badge sync started, correlation ' ++ correlationId]"/>
  <os:retrieve key="watermark" objectStore="Badge_Store">
    <os:default-value>#[p('sync.since')]</os:default-value>
  </os:retrieve>
  <set-variable variableName="from" value="#[payload]"/>
  <set-variable variableName="to" value="#[now()]"/>
  <flow-ref name="read-workers"/>
  <flow-ref name="workers-to-badge-holders"/>
  <foreach>
    <choice>
      <when expression="#[isEmpty(payload.email) or payload.site == null]">
        <flow-ref name="reject-worker"/>
      </when>
      <otherwise>
        <flow-ref name="upsert-badge-holder"/>
      </otherwise>
    </choice>
  </foreach>
  <flow-ref name="save-watermark"/>
  <logger level="INFO" message="#['Badge sync finished, correlation ' ++ correlationId]"/>
</sub-flow>

<flow name="get-sync-status">
  <os:retrieve key="watermark" objectStore="Badge_Store">
    <os:default-value>#[p('sync.since')]</os:default-value>
  </os:retrieve>
  <set-variable variableName="lastSync" value="#[payload]"/>
  <os:retrieve-all objectStore="Badge_Store"/>
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ lastSync: vars.lastSync, rejected: sizeOf(keysOf(payload) filter ((k) -> (k as String) startsWith "rejected-")) }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>

<flow name="post-sync-replay">
  <flow-ref name="replay-rejected"/>
  <set-payload value="#[output application/json --- { status: 'REPLAYED' }]"/>
</flow>`),
    [M + 'common.xml']: X(`<sub-flow name="read-workers">
  <http:request method="GET" config-ref="Workday_RaaS_Config" path="/ccx/service/customreport2/@{workday.tenant}/@{raas.owner}/@{raas.report}">
    <http:query-params>#[{ format: "json", Updated_From: vars.from, Updated_To: vars.to }]</http:query-params>
  </http:request>
</sub-flow>

<sub-flow name="workers-to-badge-holders">
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
var sites = { "Pier 01 store": "S101", "Pier 02 store": "S102", "Dock 01 warehouse": "W01", "Brightmart HQ": "HQ" }
---
payload.Report_Entry map {
  id: $.Employee_ID,
  name: $.Worker,
  email: lower($.Email default ""),
  site: sites[$.Location],
  job: $.Job_Profile,
  status: "ACTIVE",
  from: $.Hire_Date
}]]></ee:set-payload></ee:message>
  </ee:transform>
</sub-flow>

<sub-flow name="upsert-badge-holder">
  <set-variable variableName="worker" value="#[payload]"/>
  <db:update config-ref="Badge_Database_Config">
    <db:sql>UPDATE dbo.badge_holders SET full_name = :name, email = :email, site_code = :site, job_title = :job, badge_status = :status, valid_from = :from WHERE employee_id = :id</db:sql>
    <db:input-parameters>#[vars.worker]</db:input-parameters>
  </db:update>
  <choice>
    <when expression="#[payload.affectedRows == 0]">
      <db:insert config-ref="Badge_Database_Config">
        <db:sql>INSERT INTO dbo.badge_holders (employee_id, full_name, email, site_code, job_title, badge_status, valid_from) VALUES (:id, :name, :email, :site, :job, :status, :from)</db:sql>
        <db:input-parameters>#[vars.worker]</db:input-parameters>
      </db:insert>
    </when>
  </choice>
</sub-flow>

<sub-flow name="reject-worker">
  <logger level="WARN" message="#['Worker ' ++ payload.id ++ ' rejected, no email or no site, correlation ' ++ correlationId]"/>
  <os:store key="#['rejected-' ++ payload.id]" objectStore="Badge_Store">
    <os:value>#[payload]</os:value>
  </os:store>
</sub-flow>

<sub-flow name="replay-rejected">
  <os:retrieve-all objectStore="Badge_Store"/>
  <set-variable variableName="rejected" value="#[(payload pluck ((v, k) -> { key: k as String, value: v })) filter ($.key startsWith 'rejected-')]"/>
  <choice>
    <when expression="#[isEmpty(vars.rejected)]">
      <raise-error type="APP:NOTHING_TO_REPLAY" description="No rejected workers to replay"/>
    </when>
  </choice>
  <foreach collection="#[vars.rejected]">
    <set-variable variableName="rejectedKey" value="#[payload.key]"/>
    <set-payload value="#[payload.value]"/>
    <flow-ref name="upsert-badge-holder"/>
    <os:remove key="#[vars.rejectedKey]" objectStore="Badge_Store"/>
  </foreach>
</sub-flow>

<sub-flow name="save-watermark">
  <os:store key="watermark" objectStore="Badge_Store">
    <os:value>#[vars.to]</os:value>
  </os:store>
</sub-flow>`),
    [M + 'error-handling.xml']: errorFile([
      { t: 'HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE', code: 503, msg: 'Workday is not available' },
      { t: 'HTTP:TIMEOUT', code: 504, msg: 'Workday did not answer in time' },
      { t: 'HTTP:UNAUTHORIZED, HTTP:FORBIDDEN', code: 401, msg: 'Workday refused the integration credentials' },
      { t: 'DB:CONNECTIVITY', code: 503, msg: 'The badge database is not available' },
      { t: 'APP:NOTHING_TO_REPLAY', code: 404, msg: 'No rejected workers to replay', mode: 'continue' },
    ]),
    [RES]: `sync:
  since: "2024-01-01T00:00:00Z"
  frequencyMinutes: "15"
workday:
  tenant: "brightmart"
  responseTimeout: "30000"
  retries: "3"
  retryDelayMs: "2000"
raas:
  owner: "integration_owner"
  report: "Badge_Holders_Report"
`,
  },
  checks: [
    ...base('badge-sync.xml'),
    chk(G, 'Add the HTTPS request config Workday_RaaS_Config on workday.host with basic authentication (workday.username, secure::workday.password) and a response timeout from workday.responseTimeout', { in: 'global.xml', has: `<http:request-config\\s+(?=[^>]*Workday_RaaS_Config)(?=[^>]*\\$\\{workday\\.responseTimeout\\}).*?<http:request-connection\\s(?=[^>]*workday\\.host).*?<http:basic-authentication\\s(?=[^>]*workday\\.username)(?=[^>]*(?:secure::)?workday\\.password)` }),
    chk(G, 'In Workday_RaaS_Config add a reconnection with reconnect count ${workday.retries} and frequency ${workday.retryDelayMs}', { in: 'global.xml', has: '<reconnection>\\s*<reconnect\\s(?=[^>]*\\$\\{workday\\.retries\\})(?=[^>]*\\$\\{workday\\.retryDelayMs\\})' }),
    chk(G, 'Add the SQL Server config Badge_Database_Config with db.host, db.database, db.user and secure::db.password', { in: 'global.xml', has: `<db:config\\s+name="Badge_Database_Config".*?${A('db:mssql-connection', 'db\\.host', 'db\\.database', 'db\\.user', '(?:secure::)?db\\.password')}` }),
    chk(G, 'Add a persistent object store Badge_Store for the watermark and the rejected workers', { in: 'global.xml', has: '<os:object-store\\s(?=[^>]*name="Badge_Store")(?=[^>]*persistent="true")' }),
    chk('Flow badge-sync-flow', 'Flow badge-sync-flow: a scheduler every ${sync.frequencyMinutes} minutes that calls run-badge-sync with flow-ref', { flow: 'badge-sync-flow', has: `<scheduler>.*?\\$\\{sync\\.frequencyMinutes\\}.*?${fr('run-badge-sync')}` }),
    chk('Flow badge-sync-flow', 'Sub-flow run-badge-sync in badge-sync.xml: read the watermark from Badge_Store (default p(\'sync.since\')), then flow-ref read-workers and workers-to-badge-holders', { flow: 'run-badge-sync', has: `<os:retrieve\\s(?=[^>]*key="watermark").*?sync\\.since.*?${seq('read-workers', 'workers-to-badge-holders')}` }),
    chk('Flow badge-sync-flow', 'Sub-flow run-badge-sync: a foreach with a choice that sends a worker without email or site to reject-worker and the others to upsert-badge-holder, then flow-ref save-watermark', { flow: 'run-badge-sync', has: `<foreach.*?<choice>.*?isEmpty\\(payload\\.email\\).*?${fr('reject-worker')}.*?<otherwise>.*?${fr('upsert-badge-holder')}.*?${fr('save-watermark')}` }),
    chk('Flow get-sync-status', 'Flow get-sync-status (GET /sync/status): os:retrieve the watermark from Badge_Store and answer with lastSync and the number of rejected workers', { flow: 'get-sync-status', has: '<os:retrieve\\s(?=[^>]*key="watermark").*?lastSync.*?rejected' }),
    chk('Flow post-sync-replay', 'Flow post-sync-replay (POST /sync/replay): flow-ref replay-rejected', { flow: 'post-sync-replay', has: fr('replay-rejected') }),
    chk(S, 'Sub-flow read-workers in common.xml: GET to /ccx/service/customreport2/ with workday.tenant, raas.owner and raas.report and the query parameters Updated_From and Updated_To', { in: 'common.xml', flow: 'read-workers', has: '<http:request\\s(?=[^>]*GET)(?=[^>]*workday\\.tenant)(?=[^>]*raas\\.owner)(?=[^>]*raas\\.report).*?Updated_From.*?Updated_To' }),
    chk(S, 'Sub-flow workers-to-badge-holders in common.xml: a Transform Message that maps Report_Entry (Employee_ID, Worker, Email, Location, Job_Profile) to id, name, email, site, job', { in: 'common.xml', flow: 'workers-to-badge-holders', has: '<ee:transform.*?Report_Entry.*?Employee_ID.*?Location.*?Job_Profile' }),
    chk(S, 'Sub-flow upsert-badge-holder in common.xml: db:update of dbo.badge_holders by employee_id, and a db:insert when payload.affectedRows is 0', { in: 'common.xml', flow: 'upsert-badge-holder', has: '<db:update.*?badge_holders.*?employee_id.*?affectedRows\\s*==\\s*0.*?<db:insert.*?badge_holders' }),
    chk(S, 'Sub-flow reject-worker in common.xml: log a WARN with the correlation id and os:store the worker in Badge_Store under the key rejected- plus the id', { in: 'common.xml', flow: 'reject-worker', has: '<logger\\s+level="WARN".*?correlationId.*?<os:store\\s(?=[^>]*rejected-)' }),
    chk(S, 'Sub-flow save-watermark in common.xml: os:store the key watermark with the value vars.to', { in: 'common.xml', flow: 'save-watermark', has: '<os:store\\s(?=[^>]*key="watermark").*?vars\\.to' }),
    chk(FAIL, 'Failure, Workday down (HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE): log it and answer 503', { in: 'error-handling.xml', has: errHas('HTTP:CONNECTIVITY', 503) }),
    chk(FAIL, 'Failure, Workday too slow (HTTP:TIMEOUT): log it and answer 504', { in: 'error-handling.xml', has: errHas('HTTP:TIMEOUT', 504) }),
    chk(FAIL, 'Failure, credentials refused (HTTP:UNAUTHORIZED, HTTP:FORBIDDEN): log it and answer 401', { in: 'error-handling.xml', has: errHas('HTTP:UNAUTHORIZED', 401) }),
    chk(FAIL, 'Failure, nothing to replay (APP:NOTHING_TO_REPLAY raised in replay-rejected): an on-error-continue that answers 404', { in: 'error-handling.xml', has: errHas('APP:NOTHING_TO_REPLAY', 404) }),
    chk(FAIL, 'Failure, transient connection errors to Workday: the reconnection in Workday_RaaS_Config retries before the flow fails', { in: 'global.xml', has: '<reconnect\\s+[^>]*count=' }),
    chk(FAIL, 'Failure, a worker without email or site: replay-rejected raises APP:NOTHING_TO_REPLAY on an empty list and removes each replayed worker with os:remove', { in: 'common.xml', flow: 'replay-rejected', has: '<raise-error\\s+type="APP:NOTHING_TO_REPLAY".*?<os:remove' }),
    chk(PR, 'config.yaml: sync with since and frequencyMinutes 15', { in: 'config.yaml', has: 'sync:\\s*since:.*?frequencyMinutes:\\s*"?15' }),
    chk(PR, 'config.yaml: workday with tenant, responseTimeout, retries and retryDelayMs', { in: 'config.yaml', has: 'workday:\\s*tenant:.*?responseTimeout:.*?retries:.*?retryDelayMs:' }),
    chk(PR, 'config.yaml: raas with owner and report', { in: 'config.yaml', has: 'raas:\\s*owner:.*?report:' }),
  ],
}

// ---------------------------------------------------------------------------------------------------------------------
// ServiceNow: store alerts to incidents, retry queue behind it
PROJECT['p-e2e-servicenow'] = {
  brief:
    'Store systems send alerts (store, device, problem) and ServiceNow must hold one open incident for each store, device and problem: a repeated alert adds a work note, a new one creates the incident. The imported specification has POST /incidents and GET /incidents/{number}; the APIkit flows call your flows post-incident and get-incident with flow-ref. Build global.xml, servicenow.xml, common.xml, error-handling.xml and config.yaml. When ServiceNow answers 429 or 5xx, or cannot be reached, the alert is kept in an Anypoint MQ retry queue and the caller gets 202. A subscriber retries from the queue and a replay flow moves the dead letter queue back. A bad alert gives 400, a refused user 401, an unknown incident 404. Passwords and MQ secrets are secure properties.',
  fixedFiles: {
    [M + 'global.xml']: globalFile(`<http:request-config name="ServiceNow_Config" responseTimeout="@{snow.responseTimeout}">
  <http:request-connection protocol="HTTPS" host="#[(p('snow.instance') splitBy '//')[1]]" port="443">
    <http:authentication>
      <http:basic-authentication username="@{snow.username}" password="@{secure::snow.password}"/>
    </http:authentication>
  </http:request-connection>
</http:request-config>
<anypoint-mq:config name="Anypoint_MQ_Config">
  <anypoint-mq:connection url="@{mq.url}" clientId="@{secure::mq.clientId}" clientSecret="@{secure::mq.clientSecret}"/>
</anypoint-mq:config>
<http:listener-config name="Admin_Listener_Config">
  <http:listener-connection host="0.0.0.0" port="@{admin.port}"/>
</http:listener-config>`),
    [M + 'servicenow.xml']: X(`<flow name="post-incident">
  <flow-ref name="validate-alert"/>
  <flow-ref name="raise-incident"/>
  <set-variable variableName="httpStatus" value="201"/>
</flow>

<flow name="get-incident">
  <set-variable variableName="number" value="#[attributes.uriParams.number]"/>
  <http:request method="GET" config-ref="ServiceNow_Config" path="/api/now/table/incident">
    <http:query-params>#[{ sysparm_query: 'number=' ++ vars.number, sysparm_limit: 1 }]</http:query-params>
  </http:request>
  <choice>
    <when expression="#[isEmpty(payload.result)]">
      <raise-error type="APP:NOT_FOUND" description="Incident not found"/>
    </when>
  </choice>
  <set-payload value="#[output application/json --- payload.result[0]]"/>
  <error-handler>
    <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:SERVICE_UNAVAILABLE">
      <flow-ref name="log-error"/>
      <set-variable variableName="httpStatus" value="503"/>
      <set-payload value="#[output application/json --- { message: 'ServiceNow is not available', correlationId: correlationId }]"/>
    </on-error-continue>
  </error-handler>
</flow>

<sub-flow name="raise-incident">
  <flow-ref name="build-incident-key"/>
  <flow-ref name="find-open-incident"/>
  <choice>
    <when expression="#[!isEmpty(payload.result)]">
      <flow-ref name="add-work-note"/>
    </when>
    <otherwise>
      <flow-ref name="create-incident"/>
    </otherwise>
  </choice>
  <flow-ref name="log-incident-step"/>
</sub-flow>

<flow name="incident-retry-subscriber-flow">
  <anypoint-mq:subscriber config-ref="Anypoint_MQ_Config" destination="@{mq.retryQueue}" acknowledgementMode="AUTO"/>
  <flow-ref name="raise-incident"/>
  <logger level="INFO" message="#['Retried alert handled, correlation ' ++ correlationId]"/>
  <error-handler>
    <!-- the error goes on, so the message is not acknowledged and the queue moves it to the DLQ after its deliveries -->
    <on-error-propagate type="ANY">
      <flow-ref name="log-error"/>
    </on-error-propagate>
  </error-handler>
</flow>

<flow name="replay-dlq-flow">
  <http:listener config-ref="Admin_Listener_Config" path="/admin/replay-dlq"/>
  <anypoint-mq:consume config-ref="Anypoint_MQ_Config" destination="@{mq.dlq}"/>
  <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="@{mq.retryQueue}"/>
  <logger level="INFO" message="#['Dead letter moved back to the retry queue, correlation ' ++ correlationId]"/>
</flow>`),
    [M + 'common.xml']: X(`<sub-flow name="validate-alert">
  <choice>
    <when expression="#[isEmpty(payload.store) or isEmpty(payload.device) or isEmpty(payload.problem)]">
      <raise-error type="APP:BAD_REQUEST" description="An alert needs store, device and problem"/>
    </when>
  </choice>
</sub-flow>

<sub-flow name="build-incident-key">
  <set-variable variableName="alert" value="#[payload]"/>
  <set-variable variableName="key" value="#[upper(payload.store ++ ':' ++ payload.device ++ ':' ++ payload.problem)]"/>
</sub-flow>

<sub-flow name="find-open-incident">
  <http:request method="GET" config-ref="ServiceNow_Config" path="/api/now/table/incident">
    <http:query-params>#[{ sysparm_query: 'correlation_id=' ++ vars.key ++ '^stateIN1,2,3', sysparm_fields: 'sys_id,number,state', sysparm_limit: 1 }]</http:query-params>
  </http:request>
</sub-flow>

<sub-flow name="add-work-note">
  <http:request method="PATCH" config-ref="ServiceNow_Config" path="#['/api/now/table/incident/' ++ payload.result[0].sys_id]">
    <http:body>#[{ work_notes: 'Alert repeated: ' ++ vars.alert.problem }]</http:body>
  </http:request>
</sub-flow>

<sub-flow name="create-incident">
  <http:request method="POST" config-ref="ServiceNow_Config" path="/api/now/table/incident">
    <http:body>#[{ short_description: vars.alert.store ++ ' ' ++ vars.alert.device ++ ': ' ++ vars.alert.problem, correlation_id: vars.key, cmdb_ci: vars.alert.device, assignment_group: p('snow.assignmentGroup') }]</http:body>
  </http:request>
</sub-flow>

<sub-flow name="queue-for-retry">
  <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="@{mq.retryQueue}">
    <anypoint-mq:body>#[vars.alert]</anypoint-mq:body>
  </anypoint-mq:publish>
</sub-flow>

<sub-flow name="log-incident-step">
  <logger level="INFO" message="#['Alert ' ++ vars.key ++ ' handled, correlation ' ++ correlationId]"/>
</sub-flow>`),
    [M + 'error-handling.xml']: errorFile([
      { t: 'HTTP:TOO_MANY_REQUESTS, HTTP:INTERNAL_SERVER_ERROR, HTTP:SERVICE_UNAVAILABLE, HTTP:CONNECTIVITY, HTTP:TIMEOUT', code: 202, msg: 'Alert kept for a retry', mode: 'continue', extra: '    <flow-ref name="queue-for-retry"/>\n' },
      { t: 'HTTP:UNAUTHORIZED, HTTP:FORBIDDEN', code: 401, msg: 'ServiceNow refused the integration user' },
      { t: 'HTTP:NOT_FOUND, APP:NOT_FOUND', code: 404, msg: 'Incident not found', mode: 'continue' },
      { t: 'APP:BAD_REQUEST', code: 400, msg: 'An alert needs store, device and problem', mode: 'continue' },
    ]),
    [RES]: `snow:
  assignmentGroup: "Store Systems"
  responseTimeout: "20000"
mq:
  retryQueue: "store-incident-retry"
  dlq: "store-incident-dlq"
admin:
  port: "8082"
`,
  },
  checks: [
    ...base('servicenow.xml'),
    chk(G, 'Add the HTTPS request config ServiceNow_Config with basic authentication (snow.username, secure::snow.password) and responseTimeout from snow.responseTimeout', { in: 'global.xml', has: `<http:request-config\\s+(?=[^>]*ServiceNow_Config)(?=[^>]*\\$\\{snow\\.responseTimeout\\}).*?<http:basic-authentication\\s(?=[^>]*snow\\.username)(?=[^>]*(?:secure::)?snow\\.password)` }),
    chk(G, 'Add the Anypoint MQ config Anypoint_MQ_Config with mq.url, secure::mq.clientId and secure::mq.clientSecret', { in: 'global.xml', has: `<anypoint-mq:config\\s+name="Anypoint_MQ_Config".*?${A('anypoint-mq:connection', 'mq\\.url', '(?:secure::)?mq\\.clientId', '(?:secure::)?mq\\.clientSecret')}` }),
    chk(G, 'Add an HTTP listener config Admin_Listener_Config on the port admin.port for the replay flow', { in: 'global.xml', has: '<http:listener-config\\s+name="Admin_Listener_Config".*?\\$\\{admin\\.port\\}' }),
    chk('Flow post-incident', 'Flow post-incident (POST /incidents): flow-ref validate-alert, then raise-incident, then the variable httpStatus 201', { flow: 'post-incident', has: `${seq('validate-alert', 'raise-incident')}.*?variableName="httpStatus"\\s+value="201"` }),
    chk('Flow get-incident', 'Flow get-incident (GET /incidents/{number}): GET /api/now/table/incident with sysparm_query on the number, and raise-error APP:NOT_FOUND when result is empty', { flow: 'get-incident', has: '<http:request\\s(?=[^>]*GET)(?=[^>]*/api/now/table/incident).*?sysparm_query.*?isEmpty\\(payload\\.result\\).*?<raise-error\\s+type="APP:NOT_FOUND"' }),
    chk('Flow incident-retry-subscriber-flow', 'Flow incident-retry-subscriber-flow: an anypoint-mq:subscriber on mq.retryQueue that calls raise-incident with flow-ref', { flow: 'incident-retry-subscriber-flow', has: `<anypoint-mq:subscriber\\s(?=[^>]*mq\\.retryQueue).*?${fr('raise-incident')}` }),
    chk('Flow replay-dlq-flow', 'Flow replay-dlq-flow: an HTTP listener on /admin/replay-dlq that consumes from mq.dlq and publishes to mq.retryQueue', { flow: 'replay-dlq-flow', has: '<http:listener\\s(?=[^>]*/admin/replay-dlq).*?<anypoint-mq:consume\\s(?=[^>]*mq\\.dlq).*?<anypoint-mq:publish\\s(?=[^>]*mq\\.retryQueue)' }),
    chk(S, 'Sub-flow raise-incident: flow-ref build-incident-key and find-open-incident, then a choice on isEmpty(payload.result) that calls add-work-note or create-incident', { flow: 'raise-incident', has: `${seq('build-incident-key', 'find-open-incident')}.*?<choice>.*?payload\\.result.*?${seq('add-work-note', 'create-incident')}` }),
    chk(S, 'Sub-flow build-incident-key in common.xml: keep the alert in the variable alert and set the variable key to upper(store:device:problem)', { in: 'common.xml', flow: 'build-incident-key', has: 'variableName="alert".*?variableName="key".*?upper\\(' }),
    chk(S, 'Sub-flow find-open-incident in common.xml: GET the incident table with sysparm_query on correlation_id and the open states', { in: 'common.xml', flow: 'find-open-incident', has: '<http:request.*?sysparm_query.*?correlation_id.*?stateIN' }),
    chk(S, 'Sub-flow add-work-note in common.xml: PATCH /api/now/table/incident/ plus the sys_id, with a work_notes body', { in: 'common.xml', flow: 'add-work-note', has: '<http:request\\s(?=[^>]*PATCH)(?=[^>]*sys_id).*?work_notes' }),
    chk(S, 'Sub-flow create-incident in common.xml: POST /api/now/table/incident with correlation_id, cmdb_ci and assignment_group from snow.assignmentGroup', { in: 'common.xml', flow: 'create-incident', has: '<http:request\\s(?=[^>]*POST).*?correlation_id.*?cmdb_ci.*?assignment_group.*?snow\\.assignmentGroup' }),
    chk(S, 'Sub-flow queue-for-retry in common.xml: anypoint-mq:publish of the alert to mq.retryQueue', { in: 'common.xml', flow: 'queue-for-retry', has: '<anypoint-mq:publish\\s(?=[^>]*mq\\.retryQueue)' }),
    chk(FAIL, 'Failure, ServiceNow throttles or fails (HTTP:TOO_MANY_REQUESTS, HTTP:INTERNAL_SERVER_ERROR, HTTP:SERVICE_UNAVAILABLE, HTTP:CONNECTIVITY): an on-error-continue that logs, calls queue-for-retry and answers 202', { in: 'error-handling.xml', has: '<on-error-continue\\s+type="[^"]*HTTP:TOO_MANY_REQUESTS[^"]*HTTP:SERVICE_UNAVAILABLE[^"]*HTTP:CONNECTIVITY[^"]*">(?:(?!</on-error).)*?<flow-ref\\s+name="log-error"(?:(?!</on-error).)*?<flow-ref\\s+name="queue-for-retry"(?:(?!</on-error).)*?value="202"' }),
    chk(FAIL, 'Failure, ServiceNow down on a lookup: get-incident has its own on-error-continue for HTTP:CONNECTIVITY that answers 503', { flow: 'get-incident', has: '<on-error-continue\\s+type="[^"]*HTTP:CONNECTIVITY[^"]*">.*?value="503"' }),
    chk(FAIL, 'Failure, the integration user is refused (HTTP:UNAUTHORIZED, HTTP:FORBIDDEN): log it and answer 401', { in: 'error-handling.xml', has: errHas('HTTP:UNAUTHORIZED', 401) }),
    chk(FAIL, 'Failure, unknown incident (HTTP:NOT_FOUND, APP:NOT_FOUND): log it and answer 404', { in: 'error-handling.xml', has: errHas('HTTP:NOT_FOUND', 404) }),
    chk(FAIL, 'Failure, an alert without store, device or problem (APP:BAD_REQUEST): log it and answer 400', { in: 'error-handling.xml', has: errHas('APP:BAD_REQUEST', 400) }),
    chk(FAIL, 'Failure, a message that keeps failing: incident-retry-subscriber-flow has its own on-error-propagate that logs it, so the message is not acknowledged and the queue moves it to the DLQ', { flow: 'incident-retry-subscriber-flow', has: '<on-error-propagate\\s+type="ANY">.*?<flow-ref\\s+name="log-error"' }),
    chk(PR, 'config.yaml: snow with assignmentGroup and responseTimeout 20000', { in: 'config.yaml', has: 'snow:\\s*assignmentGroup:.*?responseTimeout:\\s*"?20000' }),
    chk(PR, 'config.yaml: mq with retryQueue store-incident-retry and dlq store-incident-dlq', { in: 'config.yaml', has: 'mq:\\s*retryQueue:\\s*"?store-incident-retry"?\\s*dlq:\\s*"?store-incident-dlq' }),
    chk(PR, 'config.yaml: admin port 8082', { in: 'config.yaml', has: 'admin:\\s*port:\\s*"?8082' }),
  ],
}

// ---------------------------------------------------------------------------------------------------------------------
// Dynamics 365: customer upsert in Dataverse
PROJECT['p-e2e-dynamics'] = {
  brief:
    'The customer master pushes a customer to Dynamics 365 Dataverse as a contact, with an upsert on the alternate key brightmart_customerno. The imported specification has PUT /customers/{customerNo} and GET /rejects; the APIkit flows call your flows put-customer and get-rejects with flow-ref. Authentication is OAuth 2.0 client credentials against Entra ID. Build global.xml, dynamics.xml, common.xml, error-handling.xml and config.yaml. A record that Dataverse refuses (400 or 412) is not lost: it is kept in a reject store, logged, and listed by get-rejects. Dataverse down gives 503, a slow answer 504, a failed token 401, an invalid customer 400. Connection errors are retried with a reconnection. The client secret is a secure property.',
  fixedFiles: {
    [M + 'global.xml']: globalFile(`<http:request-config name="Dataverse_Config" responseTimeout="@{dataverse.responseTimeout}">
  <http:request-connection protocol="HTTPS" host="@{dataverse.host}" port="443">
    <http:authentication>
      <oauth:client-credentials-grant-type clientId="@{azure.clientId}" clientSecret="@{secure::azure.clientSecret}" tokenUrl="https://login.microsoftonline.com/@{azure.tenantId}/oauth2/v2.0/token" scopes="@{dataverse.url}/.default"/>
    </http:authentication>
    <reconnection>
      <reconnect count="@{dataverse.retries}" frequency="@{dataverse.retryDelayMs}"/>
    </reconnection>
  </http:request-connection>
  <http:default-headers>
    <http:default-header key="OData-Version" value="4.0"/>
  </http:default-headers>
</http:request-config>
<os:object-store name="Reject_Store" persistent="true"/>`),
    [M + 'dynamics.xml']: X(`<flow name="put-customer">
  <set-variable variableName="customerNo" value="#[attributes.uriParams.customerNo]"/>
  <flow-ref name="validate-customer-payload"/>
  <flow-ref name="customer-to-contact"/>
  <flow-ref name="upsert-contact"/>
  <flow-ref name="log-customer-step"/>
  <set-payload value="#[output application/json --- { customerNo: vars.customerNo, status: 'SYNCED' }]"/>
</flow>

<flow name="get-rejects">
  <os:retrieve-all objectStore="Reject_Store"/>
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload pluck ((value, key) -> value)]]></ee:set-payload></ee:message>
  </ee:transform>
  <logger level="INFO" message="#['Rejects listed, correlation ' ++ correlationId]"/>
</flow>

<sub-flow name="customer-to-contact">
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  firstname: payload.firstName,
  lastname: payload.lastName,
  emailaddress1: payload.email,
  telephone1: payload.phone
}]]></ee:set-payload></ee:message>
  </ee:transform>
</sub-flow>

<sub-flow name="upsert-contact">
  <http:request method="PATCH" config-ref="Dataverse_Config" path="/api/data/@{dataverse.apiVersion}/contacts(brightmart_customerno='#[vars.customerNo]')"/>
</sub-flow>`),
    [M + 'common.xml']: X(`<sub-flow name="validate-customer-payload">
  <set-variable variableName="customer" value="#[payload]"/>
  <choice>
    <when expression="#[isEmpty(payload.lastName) or isEmpty(payload.email)]">
      <raise-error type="APP:BAD_REQUEST" description="A customer needs a last name and an email"/>
    </when>
  </choice>
</sub-flow>

<sub-flow name="reject-customer">
  <logger level="WARN" message="#['Dataverse refused ' ++ vars.customerNo ++ ': ' ++ (error.description default '') ++ ', correlation ' ++ correlationId]"/>
  <os:store key="#[vars.customerNo]" objectStore="Reject_Store">
    <os:value>#[{ customerNo: vars.customerNo, reason: error.description, customer: vars.customer }]</os:value>
  </os:store>
</sub-flow>

<sub-flow name="log-customer-step">
  <logger level="INFO" message="#['Customer ' ++ vars.customerNo ++ ' upserted, correlation ' ++ correlationId]"/>
</sub-flow>`),
    [M + 'error-handling.xml']: errorFile([
      { t: 'HTTP:BAD_REQUEST, HTTP:PRECONDITION_FAILED', code: 400, msg: 'Dataverse refused the record, kept in the reject store', mode: 'continue', extra: '    <flow-ref name="reject-customer"/>\n' },
      { t: 'HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE, HTTP:INTERNAL_SERVER_ERROR', code: 503, msg: 'Dataverse is not available' },
      { t: 'HTTP:TIMEOUT', code: 504, msg: 'Dataverse did not answer in time' },
      { t: 'HTTP:UNAUTHORIZED, HTTP:FORBIDDEN, OAUTH:ACCESS_TOKEN_NOT_FOUND', code: 401, msg: 'Entra ID refused the client credentials' },
      { t: 'APP:BAD_REQUEST', code: 400, msg: 'A customer needs a last name and an email', mode: 'continue' },
    ]),
    [RES]: `dataverse:
  host: "brightmart.crm.dynamics.com"
  url: "https://brightmart.crm.dynamics.com"
  apiVersion: "v9.2"
  responseTimeout: "30000"
  retries: "3"
  retryDelayMs: "2000"
`,
  },
  checks: [
    ...base('dynamics.xml'),
    chk(G, 'Add the HTTPS request config Dataverse_Config on dataverse.host with a response timeout from dataverse.responseTimeout and the default header OData-Version 4.0', { in: 'global.xml', has: '<http:request-config\\s+(?=[^>]*Dataverse_Config)(?=[^>]*\\$\\{dataverse\\.responseTimeout\\}).*?<http:request-connection\\s(?=[^>]*dataverse\\.host).*?OData-Version' }),
    chk(G, 'In Dataverse_Config use the OAuth client credentials grant (oauth:client-credentials-grant-type) with azure.clientId, secure::azure.clientSecret, a tokenUrl with azure.tenantId and the scope dataverse.url/.default', { in: 'global.xml', has: `${A('oauth:client-credentials-grant-type', 'azure\\.clientId', '(?:secure::)?azure\\.clientSecret', 'azure\\.tenantId', 'dataverse\\.url')}` }),
    chk(G, 'In Dataverse_Config add a reconnection with reconnect count ${dataverse.retries} and frequency ${dataverse.retryDelayMs}', { in: 'global.xml', has: '<reconnection>\\s*<reconnect\\s(?=[^>]*\\$\\{dataverse\\.retries\\})(?=[^>]*\\$\\{dataverse\\.retryDelayMs\\})' }),
    chk(G, 'Add a persistent object store Reject_Store (os:object-store) for the refused records', { in: 'global.xml', has: '<os:object-store\\s(?=[^>]*name="Reject_Store")(?=[^>]*persistent="true")' }),
    chk('Flow put-customer', 'Flow put-customer (PUT /customers/{customerNo}): flow-ref validate-customer-payload, customer-to-contact, upsert-contact and log-customer-step in this order', { flow: 'put-customer', has: seq('validate-customer-payload', 'customer-to-contact', 'upsert-contact', 'log-customer-step') }),
    chk('Flow put-customer', 'Flow put-customer: keep the customerNo of the URI (attributes.uriParams.customerNo) in the variable customerNo', { flow: 'put-customer', has: 'variableName="customerNo".*?uriParams\\.customerNo' }),
    chk('Flow get-rejects', 'Flow get-rejects (GET /rejects): os:retrieve-all from Reject_Store and a Transform Message to a JSON list of the records', { flow: 'get-rejects', has: '<os:retrieve-all\\s(?=[^>]*Reject_Store).*?<ee:transform.*?application/json' }),
    chk(S, 'Sub-flow customer-to-contact: a Transform Message to JSON with firstname, lastname, emailaddress1 and telephone1', { flow: 'customer-to-contact', has: '<ee:transform.*?firstname.*?lastname.*?emailaddress1.*?telephone1' }),
    chk(S, 'Sub-flow upsert-contact: http:request PATCH to /api/data/ with dataverse.apiVersion, on contacts with the alternate key brightmart_customerno', { flow: 'upsert-contact', has: '<http:request\\s(?=[^>]*PATCH)(?=[^>]*dataverse\\.apiVersion)(?=[^>]*contacts)(?=[^>]*brightmart_customerno)' }),
    chk(S, 'Sub-flow validate-customer-payload in common.xml: keep the body in the variable customer and raise-error APP:BAD_REQUEST when the last name or email is empty', { in: 'common.xml', flow: 'validate-customer-payload', has: 'variableName="customer".*?isEmpty\\(payload\\.lastName\\).*?<raise-error\\s+type="APP:BAD_REQUEST"' }),
    chk(S, 'Sub-flow reject-customer in common.xml: log a WARN with the customer number and the correlation id, then os:store the record in Reject_Store', { in: 'common.xml', flow: 'reject-customer', has: '<logger\\s+level="WARN".*?customerNo.*?correlationId.*?<os:store\\s(?=[^>]*Reject_Store)' }),
    chk(S, 'Sub-flow log-customer-step in common.xml: logs the customer number and the correlation id', { in: 'common.xml', flow: 'log-customer-step', has: '<logger.*?customerNo.*?correlationId' }),
    chk(FAIL, 'Failure, Dataverse refuses the record (HTTP:BAD_REQUEST, HTTP:PRECONDITION_FAILED): an on-error-continue that calls reject-customer and answers 400', { in: 'error-handling.xml', has: '<on-error-continue\\s+type="[^"]*HTTP:BAD_REQUEST[^"]*HTTP:PRECONDITION_FAILED[^"]*">(?:(?!</on-error).)*?<flow-ref\\s+name="log-error"(?:(?!</on-error).)*?<flow-ref\\s+name="reject-customer"(?:(?!</on-error).)*?value="400"' }),
    chk(FAIL, 'Failure, Dataverse down (HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE): log it and answer 503', { in: 'error-handling.xml', has: errHas('HTTP:CONNECTIVITY', 503) }),
    chk(FAIL, 'Failure, Dataverse too slow (HTTP:TIMEOUT): log it and answer 504', { in: 'error-handling.xml', has: errHas('HTTP:TIMEOUT', 504) }),
    chk(FAIL, 'Failure, the token is refused (HTTP:UNAUTHORIZED, HTTP:FORBIDDEN): log it and answer 401', { in: 'error-handling.xml', has: errHas('HTTP:UNAUTHORIZED', 401) }),
    chk(FAIL, 'Failure, a customer without last name or email (APP:BAD_REQUEST): log it and answer 400 before Dataverse is called', { in: 'error-handling.xml', has: errHas('APP:BAD_REQUEST', 400) }),
    chk(FAIL, 'Failure, connection errors: the reconnection of Dataverse_Config retries ${dataverse.retries} times before the flow fails', { in: 'global.xml', has: '<reconnect\\s[^>]*\\$\\{dataverse\\.retries\\}' }),
    chk(PR, 'config.yaml: dataverse with host, url, apiVersion v9.2 and responseTimeout 30000', { in: 'config.yaml', has: 'dataverse:\\s*host:.*?url:.*?apiVersion:\\s*"?v9\\.2"?\\s*responseTimeout:\\s*"?30000' }),
    chk(PR, 'config.yaml: dataverse retries 3 and retryDelayMs 2000', { in: 'config.yaml', has: 'retries:\\s*"?3"?\\s*retryDelayMs:\\s*"?2000' }),
    chk(PR, 'Read the client secret with the secure:: prefix (secure::azure.clientSecret)', { in: 'global.xml', has: 'secure::azure\\.clientSecret' }),
  ],
}

// ---------------------------------------------------------------------------------------------------------------------
// Shopify: order webhook in, stock out
PROJECT['p-e2e-shopify'] = {
  brief:
    'Shopify and the Brightmart order system talk in both directions. Inbound: the orders/create webhook arrives on /api/webhooks/orders, its HMAC signature is checked, the order is mapped to the order system format and published to an Anypoint MQ queue, and Shopify gets a fast answer. Outbound: PUT /stock/{sku} sets the stock of a product on the Shopify Admin GraphQL API. The APIkit flow calls your flow put-stock with flow-ref. Build global.xml, shopify.xml, common.xml, error-handling.xml and config.yaml. A wrong signature gives 401, an unknown sku 404, a negative stock or a refusal from Shopify 400, Shopify down or too slow 503 once the retries are used up. Throttling (429) is retried. The access token, API secret and MQ secrets are secure properties.',
  fixedFiles: {
    [M + 'global.xml']: globalFile(`<http:listener-config name="HTTPS_Listener">
  <http:listener-connection host="0.0.0.0" port="@{webhook.port}"/>
</http:listener-config>
<http:request-config name="Shopify_Admin_API" responseTimeout="@{shopify.responseTimeout}">
  <http:request-connection protocol="HTTPS" host="@{shopify.shop}" port="443"/>
  <http:default-headers>
    <http:default-header key="X-Shopify-Access-Token" value="@{secure::shopify.accessToken}"/>
  </http:default-headers>
</http:request-config>
<anypoint-mq:config name="MQ_Config">
  <anypoint-mq:connection url="@{mq.url}" clientId="@{secure::mq.clientId}" clientSecret="@{secure::mq.clientSecret}"/>
</anypoint-mq:config>`),
    [M + 'shopify.xml']: X(`<flow name="shopify-order-webhook-flow">
  <http:listener config-ref="HTTPS_Listener" path="/api/webhooks/orders"/>
  <flow-ref name="verify-webhook-hmac"/>
  <flow-ref name="order-to-oms-order"/>
  <flow-ref name="publish-oms-order"/>
  <set-payload value="#[output application/json --- { status: 'accepted' }]"/>
</flow>

<flow name="put-stock">
  <set-variable variableName="sku" value="#[attributes.uriParams.sku]"/>
  <choice>
    <when expression="#[isEmpty(payload.available) or (payload.available as Number) &lt; 0]">
      <raise-error type="APP:BAD_REQUEST" description="The available stock must be a number of 0 or more"/>
    </when>
  </choice>
  <set-variable variableName="available" value="#[payload.available as Number]"/>
  <flow-ref name="find-inventory-item"/>
  <flow-ref name="set-stock-quantity"/>
  <flow-ref name="log-step"/>
  <set-payload value="#[output application/json --- { sku: vars.sku, available: vars.available }]"/>
</flow>`),
    [M + 'common.xml']: X(`<sub-flow name="verify-webhook-hmac">
  <set-variable variableName="valid" value="#[dw::core::Binaries::toBase64(dw::Crypto::HMACBinary(p('secure::shopify.apiSecret') as Binary, payload.^raw, 'HmacSHA256')) == attributes.headers.'x-shopify-hmac-sha256']"/>
  <choice>
    <when expression="#[!vars.valid]">
      <raise-error type="APP:INVALID_SIGNATURE" description="The webhook signature is not valid"/>
    </when>
  </choice>
</sub-flow>

<sub-flow name="order-to-oms-order">
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  source: "shopify", orderRef: payload.name, shopifyId: payload.id,
  email: payload.email, total: payload.total_price as Number, currency: payload.currency,
  lines: payload.line_items map { sku: $.sku, qty: $.quantity, price: $.price as Number }
}]]></ee:set-payload></ee:message>
  </ee:transform>
</sub-flow>

<sub-flow name="publish-oms-order">
  <anypoint-mq:publish config-ref="MQ_Config" destination="@{oms.queue}"/>
</sub-flow>

<sub-flow name="find-inventory-item">
  <until-successful maxRetries="@{shopify.retries}" millisBetweenRetries="@{shopify.retryDelayMs}">
    <http:request config-ref="Shopify_Admin_API" method="POST" path="/admin/api/@{shopify.apiVersion}/graphql.json">
      <http:body>#[{ query: "query item($q: String!) { inventoryItems(first: 1, query: $q) { edges { node { id } } } }", variables: { q: "sku:" ++ vars.sku } }]</http:body>
    </http:request>
  </until-successful>
  <choice>
    <when expression="#[isEmpty(payload.data.inventoryItems.edges)]">
      <raise-error type="APP:NOT_FOUND" description="Unknown sku"/>
    </when>
  </choice>
  <set-variable variableName="itemId" value="#[payload.data.inventoryItems.edges[0].node.id]"/>
</sub-flow>

<sub-flow name="set-stock-quantity">
  <until-successful maxRetries="@{shopify.retries}" millisBetweenRetries="@{shopify.retryDelayMs}">
    <http:request config-ref="Shopify_Admin_API" method="POST" path="/admin/api/@{shopify.apiVersion}/graphql.json">
      <http:body>#[{ query: "mutation setStock($input: InventorySetQuantitiesInput!) { inventorySetQuantities(input: $input) { userErrors { message } } }", variables: { input: { name: "available", reason: "correction", ignoreCompareQuantity: true, quantities: [{ inventoryItemId: vars.itemId, locationId: "gid://shopify/Location/" ++ p('shopify.locationId'), quantity: vars.available }] } } }]</http:body>
    </http:request>
  </until-successful>
  <choice>
    <when expression="#[!isEmpty(payload.data.inventorySetQuantities.userErrors)]">
      <raise-error type="APP:BAD_REQUEST" description="Shopify refused the quantity"/>
    </when>
  </choice>
</sub-flow>

<sub-flow name="log-step">
  <logger level="INFO" message="#['Stock of ' ++ vars.sku ++ ' set to ' ++ vars.available ++ ', correlation ' ++ correlationId]"/>
</sub-flow>`),
    [M + 'error-handling.xml']: errorFile([
      { t: 'APP:INVALID_SIGNATURE', code: 401, msg: 'The webhook signature is not valid' },
      { t: 'HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE, MULE:RETRY_EXHAUSTED, ANYPOINT-MQ:CONNECTIVITY', code: 503, msg: 'Shopify or the queue is not available' },
      { t: 'APP:NOT_FOUND', code: 404, msg: 'Unknown sku', mode: 'continue' },
      { t: 'APP:BAD_REQUEST', code: 400, msg: 'Shopify or the request refused the stock', mode: 'continue' },
    ]),
    [RES]: `shopify:
  apiVersion: "2024-10"
  locationId: "1001"
  responseTimeout: "20000"
  retries: "5"
  retryDelayMs: "1000"
webhook:
  port: "8443"
oms:
  queue: "oms-orders"
`,
  },
  checks: [
    ...base('shopify.xml'),
    chk(G, 'Add the listener config HTTPS_Listener on the port webhook.port', { in: 'global.xml', has: '<http:listener-config\\s+name="HTTPS_Listener".*?\\$\\{webhook\\.port\\}' }),
    chk(G, 'Add the request config Shopify_Admin_API on shopify.shop (HTTPS) with the default header X-Shopify-Access-Token from secure::shopify.accessToken and a timeout from shopify.responseTimeout', { in: 'global.xml', has: '<http:request-config\\s+(?=[^>]*Shopify_Admin_API)(?=[^>]*\\$\\{shopify\\.responseTimeout\\}).*?shopify\\.shop.*?X-Shopify-Access-Token[^>]*(?:secure::)?shopify\\.accessToken' }),
    chk(G, 'Add the Anypoint MQ config MQ_Config with mq.url, secure::mq.clientId and secure::mq.clientSecret', { in: 'global.xml', has: `<anypoint-mq:config\\s+name="MQ_Config".*?${A('anypoint-mq:connection', 'mq\\.url', '(?:secure::)?mq\\.clientId', '(?:secure::)?mq\\.clientSecret')}` }),
    chk('Flow shopify-order-webhook-flow', 'Flow shopify-order-webhook-flow: an HTTP listener on /api/webhooks/orders, then flow-ref verify-webhook-hmac, order-to-oms-order and publish-oms-order in this order', { flow: 'shopify-order-webhook-flow', has: `<http:listener\\s(?=[^>]*/api/webhooks/orders).*?${seq('verify-webhook-hmac', 'order-to-oms-order', 'publish-oms-order')}` }),
    chk('Flow put-stock', 'Flow put-stock (PUT /stock/{sku}): keep the sku of the URI in the variable sku and raise-error APP:BAD_REQUEST when available is empty or below 0', { flow: 'put-stock', has: 'variableName="sku".*?<choice>.*?payload\\.available.*?<raise-error\\s+type="APP:BAD_REQUEST"' }),
    chk('Flow put-stock', 'Flow put-stock: flow-ref find-inventory-item, set-stock-quantity and log-step in this order', { flow: 'put-stock', has: seq('find-inventory-item', 'set-stock-quantity', 'log-step') }),
    chk(S, 'Sub-flow verify-webhook-hmac in common.xml: compare the HMAC SHA256 of the raw body (HMACBinary) with the header x-shopify-hmac-sha256, and raise-error APP:INVALID_SIGNATURE when it differs', { in: 'common.xml', flow: 'verify-webhook-hmac', has: 'HMACBinary.*?x-shopify-hmac-sha256.*?<raise-error\\s+type="APP:INVALID_SIGNATURE"' }),
    chk(S, 'Sub-flow order-to-oms-order in common.xml: a Transform Message to JSON with orderRef, shopifyId, email, total, currency and lines (sku, qty, price)', { in: 'common.xml', flow: 'order-to-oms-order', has: '<ee:transform.*?orderRef.*?shopifyId.*?total.*?currency.*?lines' }),
    chk(S, 'Sub-flow publish-oms-order in common.xml: anypoint-mq:publish to the destination oms.queue', { in: 'common.xml', flow: 'publish-oms-order', has: '<anypoint-mq:publish\\s(?=[^>]*oms\\.queue)' }),
    chk(S, 'Sub-flow find-inventory-item in common.xml: POST to the graphql.json path of the Admin API (shopify.apiVersion) to look up the item by sku, raise-error APP:NOT_FOUND when there is none, keep its id in the variable itemId', { in: 'common.xml', flow: 'find-inventory-item', has: '<http:request\\s(?=[^>]*POST)(?=[^>]*graphql\\.json)(?=[^>]*shopify\\.apiVersion).*?sku.*?<raise-error\\s+type="APP:NOT_FOUND".*?variableName="itemId"' }),
    chk(S, 'Sub-flow set-stock-quantity in common.xml: the inventorySetQuantities mutation with the quantity and the location from shopify.locationId, and raise-error APP:BAD_REQUEST when userErrors is not empty', { in: 'common.xml', flow: 'set-stock-quantity', has: 'inventorySetQuantities.*?shopify\\.locationId.*?userErrors.*?<raise-error\\s+type="APP:BAD_REQUEST"' }),
    chk(FAIL, 'Failure, wrong webhook signature (APP:INVALID_SIGNATURE): log it and answer 401', { in: 'error-handling.xml', has: errHas('APP:INVALID_SIGNATURE', 401) }),
    chk(FAIL, 'Failure, Shopify or the queue down, or Shopify too slow until the retries are used up (HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE, MULE:RETRY_EXHAUSTED): log it and answer 503', { in: 'error-handling.xml', has: errHas('HTTP:CONNECTIVITY', 503) }),
    chk(FAIL, 'Failure, unknown sku (APP:NOT_FOUND): log it and answer 404', { in: 'error-handling.xml', has: errHas('APP:NOT_FOUND', 404) }),
    chk(FAIL, 'Failure, negative stock or a quantity Shopify refuses (APP:BAD_REQUEST): log it and answer 400', { in: 'error-handling.xml', has: errHas('APP:BAD_REQUEST', 400) }),
    chk(FAIL, 'Failure, throttling by Shopify (429): the calls of set-stock-quantity run in until-successful with maxRetries ${shopify.retries} and millisBetweenRetries ${shopify.retryDelayMs}', { in: 'common.xml', flow: 'set-stock-quantity', has: '<until-successful\\s(?=[^>]*\\$\\{shopify\\.retries\\})(?=[^>]*\\$\\{shopify\\.retryDelayMs\\})' }),
    chk(PR, 'config.yaml: shopify with apiVersion, locationId, responseTimeout, retries 5 and retryDelayMs 1000', { in: 'config.yaml', has: 'shopify:\\s*apiVersion:.*?locationId:.*?responseTimeout:.*?retries:\\s*"?5"?\\s*retryDelayMs:\\s*"?1000' }),
    chk(PR, 'config.yaml: webhook port and oms queue name', { in: 'config.yaml', has: 'webhook:\\s*port:.*?oms:\\s*queue:' }),
    chk(PR, 'Read the secrets with the secure:: prefix (secure::shopify.accessToken, secure::mq.clientId, secure::mq.clientSecret)', { in: 'global.xml', has: 'secure::shopify\\.accessToken.*?secure::mq\\.clientId.*?secure::mq\\.clientSecret' }),
  ],
}

// ---------------------------------------------------------------------------------------------------------------------
// Epic: FHIR patients to the care database
PROJECT['p-e2e-epic'] = {
  brief:
    'The care roster must hold the latest vital signs of the enrolled patients from Epic. Every 15 minutes the integration gets a SMART backend token, reads the enrolled MRNs from SQL Server, and for each MRN searches the FHIR Patient, reads the vital sign Observations page by page (following the next link), maps them and upserts dbo.care_patients, then marks the enrollment SYNCED. An unknown MRN is marked NOT_FOUND and one failing patient is marked ERROR; the run goes on. The imported API has GET /patients/{mrn} and POST /sync; the APIkit flows call get-patient and post-sync with flow-ref. Build global.xml, epic.xml, common.xml, error-handling.xml and config.yaml. Epic down gives 503, timeout 504, refused token 401, bad MRN 400, unknown patient 404.',
  fixedFiles: {
    [M + 'global.xml']: globalFile(`<http:request-config name="Epic_FHIR_Config" responseTimeout="@{epic.responseTimeout}"/>
<db:config name="Care_Database_Config">
  <db:mssql-connection host="@{db.host}" port="@{db.port}" databaseName="@{db.database}" user="@{db.user}" password="@{secure::db.password}"/>
</db:config>`),
    [M + 'epic.xml']: X(`<flow name="roster-sync-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="@{sync.frequencyMinutes}" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <flow-ref name="run-roster-sync"/>
</flow>

<flow name="post-sync">
  <flow-ref name="run-roster-sync"/>
  <set-variable variableName="httpStatus" value="202"/>
  <set-payload value="#[output application/json --- { status: 'DONE' }]"/>
</flow>

<flow name="get-patient">
  <set-variable variableName="mrn" value="#[attributes.uriParams.mrn]"/>
  <flow-ref name="validate-mrn"/>
  <db:select config-ref="Care_Database_Config">
    <db:sql>SELECT mrn, epic_id, family_name, given_name, birth_date, sex, vital_signs, last_heart_rate, synced_at FROM dbo.care_patients WHERE mrn = :mrn</db:sql>
    <db:input-parameters>#[{ mrn: vars.mrn }]</db:input-parameters>
  </db:select>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <raise-error type="APP:NOT_FOUND" description="Patient not in the roster"/>
    </when>
  </choice>
  <set-payload value="#[output application/json --- payload[0]]"/>
</flow>

<sub-flow name="run-roster-sync">
  <logger level="INFO" message="#['Roster sync started, correlation ' ++ correlationId]"/>
  <flow-ref name="get-epic-token"/>
  <flow-ref name="read-enrolled-mrns"/>
  <foreach>
    <flow-ref name="sync-patient"/>
  </foreach>
  <logger level="INFO" message="#['Roster sync finished, correlation ' ++ correlationId]"/>
</sub-flow>

<sub-flow name="read-enrolled-mrns">
  <db:select config-ref="Care_Database_Config">
    <db:sql>SELECT mrn FROM dbo.care_enrollments WHERE status IN ('ENROLLED', 'SYNCED', 'ERROR')</db:sql>
  </db:select>
</sub-flow>

<sub-flow name="sync-patient">
  <set-variable variableName="mrn" value="#[payload.mrn]"/>
  <set-variable variableName="vitals" value="#[[]]"/>
  <remove-variable variableName="nextUrl"/>
  <try>
    <flow-ref name="search-patient"/>
    <flow-ref name="read-vital-signs"/>
    <flow-ref name="fhir-to-care-row"/>
    <flow-ref name="upsert-care-patient"/>
    <set-variable variableName="newStatus" value="SYNCED"/>
    <set-variable variableName="note" value="#[null]"/>
    <flow-ref name="mark-enrollment"/>
    <error-handler>
      <on-error-continue type="APP:NOT_FOUND, HTTP:NOT_FOUND">
        <logger level="WARN" message="#['MRN ' ++ vars.mrn ++ ' not found in Epic, correlation ' ++ correlationId]"/>
        <set-variable variableName="newStatus" value="NOT_FOUND"/>
        <set-variable variableName="note" value="Unknown MRN in Epic"/>
        <flow-ref name="mark-enrollment"/>
      </on-error-continue>
      <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:SERVICE_UNAVAILABLE, HTTP:INTERNAL_SERVER_ERROR">
        <flow-ref name="log-error"/>
        <set-variable variableName="newStatus" value="ERROR"/>
        <set-variable variableName="note" value="#[error.description]"/>
        <flow-ref name="mark-enrollment"/>
      </on-error-continue>
    </error-handler>
  </try>
</sub-flow>`),
    [M + 'common.xml']: X(`<sub-flow name="get-epic-token">
  <!-- the JWT is signed with the key alias epic.jwt.keyAlias and exchanged at epic.tokenUrl -->
  <http:request config-ref="Epic_FHIR_Config" method="POST" url="@{epic.tokenUrl}">
    <http:body>#[output application/x-www-form-urlencoded --- { grant_type: 'client_credentials', client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: vars.jwt }]</http:body>
  </http:request>
  <set-variable variableName="accessToken" value="#[payload.access_token]"/>
</sub-flow>

<sub-flow name="search-patient">
  <http:request config-ref="Epic_FHIR_Config" method="GET" url="@{epic.fhirBase}/Patient">
    <http:headers>#[{ Authorization: "Bearer " ++ vars.accessToken, Accept: "application/fhir+json" }]</http:headers>
    <http:query-params>#[{ identifier: "MRN|" ++ vars.mrn }]</http:query-params>
  </http:request>
  <set-variable variableName="patient" value="#[payload]"/>
  <choice>
    <when expression="#[isEmpty(vars.patient.entry)]">
      <raise-error type="APP:NOT_FOUND" description="MRN not found in Epic"/>
    </when>
  </choice>
</sub-flow>

<sub-flow name="read-vital-signs">
  <http:request config-ref="Epic_FHIR_Config" method="GET" url="#[vars.nextUrl default (p('epic.fhirBase') ++ '/Observation')]">
    <http:headers>#[{ Authorization: "Bearer " ++ vars.accessToken, Accept: "application/fhir+json" }]</http:headers>
    <http:query-params>#[if (vars.nextUrl == null) { patient: vars.patient.entry[0].resource.id, category: 'vital-signs', _count: p('sync.pageSize') } else {}]</http:query-params>
  </http:request>
  <set-variable variableName="page" value="#[payload]"/>
  <set-variable variableName="vitals" value="#[vars.vitals ++ ((vars.page.entry default []) map $.resource)]"/>
  <set-variable variableName="nextUrl" value="#[(vars.page.link default [] filter ($.relation == 'next'))[0].url]"/>
  <choice>
    <when expression="#[vars.nextUrl != null]">
      <flow-ref name="read-vital-signs"/>
    </when>
  </choice>
</sub-flow>

<sub-flow name="fhir-to-care-row">
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
var pt = vars.patient.entry[0].resource
var hr = (vars.vitals filter ($.code.coding[0].code == "8867-4") orderBy $.effectiveDateTime)[-1]
---
{
  mrn: vars.mrn,
  epic_id: pt.id,
  family_name: pt.name[0].family,
  given_name: pt.name[0].given joinBy " ",
  birth_date: pt.birthDate,
  sex: { female: "F", male: "M", other: "O" }[pt.gender] default "U",
  vital_signs: sizeOf(vars.vitals),
  last_heart_rate: hr.valueQuantity.value,
  synced_at: now()
}]]></ee:set-payload></ee:message>
  </ee:transform>
</sub-flow>

<sub-flow name="upsert-care-patient">
  <set-variable variableName="row" value="#[payload]"/>
  <db:update config-ref="Care_Database_Config">
    <db:sql>UPDATE dbo.care_patients SET family_name = :family_name, given_name = :given_name, birth_date = :birth_date, sex = :sex, vital_signs = :vital_signs, last_heart_rate = :last_heart_rate, synced_at = :synced_at WHERE mrn = :mrn</db:sql>
    <db:input-parameters>#[vars.row]</db:input-parameters>
  </db:update>
  <choice>
    <when expression="#[payload.affectedRows == 0]">
      <db:insert config-ref="Care_Database_Config">
        <db:sql>INSERT INTO dbo.care_patients (mrn, epic_id, family_name, given_name, birth_date, sex, vital_signs, last_heart_rate, synced_at) VALUES (:mrn, :epic_id, :family_name, :given_name, :birth_date, :sex, :vital_signs, :last_heart_rate, :synced_at)</db:sql>
        <db:input-parameters>#[vars.row]</db:input-parameters>
      </db:insert>
    </when>
  </choice>
</sub-flow>

<sub-flow name="mark-enrollment">
  <db:update config-ref="Care_Database_Config">
    <db:sql>UPDATE dbo.care_enrollments SET status = :status, note = :note WHERE mrn = :mrn</db:sql>
    <db:input-parameters>#[{ status: vars.newStatus, note: vars.note, mrn: vars.mrn }]</db:input-parameters>
  </db:update>
</sub-flow>

<sub-flow name="validate-mrn">
  <choice>
    <when expression="#[not (vars.mrn matches /[0-9A-Za-z]{4,20}/)]">
      <raise-error type="APP:BAD_REQUEST" description="The MRN is not valid"/>
    </when>
  </choice>
</sub-flow>`),
    [M + 'error-handling.xml']: errorFile([
      { t: 'HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE, DB:CONNECTIVITY', code: 503, msg: 'Epic or the care database is not available' },
      { t: 'HTTP:TIMEOUT', code: 504, msg: 'Epic did not answer in time' },
      { t: 'HTTP:UNAUTHORIZED, HTTP:FORBIDDEN', code: 401, msg: 'Epic refused the backend token' },
      { t: 'APP:NOT_FOUND, HTTP:NOT_FOUND', code: 404, msg: 'Patient not found', mode: 'continue' },
      { t: 'APP:BAD_REQUEST', code: 400, msg: 'The MRN is not valid', mode: 'continue' },
    ]),
    [RES]: `sync:
  frequencyMinutes: "15"
  pageSize: "50"
epic:
  responseTimeout: "30000"
db:
  port: "1433"
`,
  },
  checks: [
    ...base('epic.xml'),
    chk(G, 'Add the request config Epic_FHIR_Config with a response timeout from epic.responseTimeout', { in: 'global.xml', has: '<http:request-config\\s+(?=[^>]*Epic_FHIR_Config)(?=[^>]*\\$\\{epic\\.responseTimeout\\})' }),
    chk(G, 'Add the SQL Server config Care_Database_Config with db.host, db.port, db.database, db.user and secure::db.password', { in: 'global.xml', has: `<db:config\\s+name="Care_Database_Config".*?${A('db:mssql-connection', 'db\\.host', 'db\\.port', 'db\\.database', 'db\\.user', '(?:secure::)?db\\.password')}` }),
    chk('Flow roster-sync-flow', 'Flow roster-sync-flow: a scheduler every ${sync.frequencyMinutes} minutes that calls run-roster-sync with flow-ref', { flow: 'roster-sync-flow', has: `<scheduler>.*?\\$\\{sync\\.frequencyMinutes\\}.*?${fr('run-roster-sync')}` }),
    chk('Flow post-sync', 'Flow post-sync (POST /sync): flow-ref run-roster-sync and the variable httpStatus 202', { flow: 'post-sync', has: `${fr('run-roster-sync')}.*?variableName="httpStatus"\\s+value="202"` }),
    chk('Flow get-patient', 'Flow get-patient (GET /patients/{mrn}): flow-ref validate-mrn, db:select from dbo.care_patients by mrn, and raise-error APP:NOT_FOUND when nothing is found', { flow: 'get-patient', has: `${fr('validate-mrn')}.*?<db:select.*?care_patients.*?mrn\\s*=\\s*:mrn.*?<raise-error\\s+type="APP:NOT_FOUND"` }),
    chk(S, 'Sub-flow run-roster-sync in epic.xml: flow-ref get-epic-token and read-enrolled-mrns, then a foreach that calls sync-patient', { flow: 'run-roster-sync', has: `${seq('get-epic-token', 'read-enrolled-mrns')}.*?<foreach.*?${fr('sync-patient')}` }),
    chk(S, 'Sub-flow sync-patient in epic.xml: a try with flow-ref search-patient, read-vital-signs, fhir-to-care-row, upsert-care-patient and mark-enrollment', { flow: 'sync-patient', has: `<try>.*?${seq('search-patient', 'read-vital-signs', 'fhir-to-care-row', 'upsert-care-patient', 'mark-enrollment')}` }),
    chk(S, 'Sub-flow get-epic-token in common.xml: POST to epic.tokenUrl and keep the access token in the variable accessToken', { in: 'common.xml', flow: 'get-epic-token', has: '<http:request\\s(?=[^>]*POST)(?=[^>]*epic\\.tokenUrl).*?variableName="accessToken"' }),
    chk(S, 'Sub-flow search-patient in common.xml: GET ${epic.fhirBase}/Patient with the query parameter identifier MRN|mrn and a Bearer header', { in: 'common.xml', flow: 'search-patient', has: '<http:request\\s(?=[^>]*epic\\.fhirBase)(?=[^>]*/Patient).*?Bearer.*?identifier' }),
    chk(S, 'Sub-flow read-vital-signs in common.xml: GET the Observation resources (category vital-signs, _count from sync.pageSize) and follow the next link by calling itself with flow-ref while there is a next page', { in: 'common.xml', flow: 'read-vital-signs', has: '/Observation.*?vital-signs.*?sync\\.pageSize.*?\'next\'.*?<flow-ref\\s+name="read-vital-signs"' }),
    chk(S, 'Sub-flow fhir-to-care-row in common.xml: a Transform Message to a row with mrn, epic_id, family_name, given_name, birth_date, sex, vital_signs, last_heart_rate and synced_at', { in: 'common.xml', flow: 'fhir-to-care-row', has: '<ee:transform.*?epic_id.*?family_name.*?given_name.*?birth_date.*?sex.*?vital_signs.*?last_heart_rate.*?synced_at' }),
    chk(S, 'Sub-flow upsert-care-patient in common.xml: db:update of dbo.care_patients by mrn and a db:insert when payload.affectedRows is 0', { in: 'common.xml', flow: 'upsert-care-patient', has: '<db:update.*?care_patients.*?mrn\\s*=\\s*:mrn.*?affectedRows\\s*==\\s*0.*?<db:insert.*?care_patients' }),
    chk(S, 'Sub-flow mark-enrollment in common.xml: db:update of dbo.care_enrollments with the status and the note for the mrn', { in: 'common.xml', flow: 'mark-enrollment', has: '<db:update.*?care_enrollments.*?status\\s*=\\s*:status.*?note\\s*=\\s*:note' }),
    chk(FAIL, 'Failure, unknown MRN in Epic: sync-patient has an on-error-continue for APP:NOT_FOUND that logs a WARN and marks the enrollment NOT_FOUND', { in: 'epic.xml', flow: 'sync-patient', has: '<on-error-continue\\s+type="[^"]*APP:NOT_FOUND[^"]*">.*?level="WARN".*?value="NOT_FOUND".*?<flow-ref\\s+name="mark-enrollment"' }),
    chk(FAIL, 'Failure, one patient fails with a 5xx or a timeout: sync-patient marks the enrollment ERROR with the error description and the loop goes on', { in: 'epic.xml', flow: 'sync-patient', has: '<on-error-continue\\s+type="[^"]*HTTP:TIMEOUT[^"]*">.*?value="ERROR".*?error\\.description.*?<flow-ref\\s+name="mark-enrollment"' }),
    chk(FAIL, 'Failure, Epic or the database down (HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE, DB:CONNECTIVITY): log it and answer 503', { in: 'error-handling.xml', has: errHas('HTTP:CONNECTIVITY', 503) }),
    chk(FAIL, 'Failure, Epic too slow (HTTP:TIMEOUT): log it and answer 504', { in: 'error-handling.xml', has: errHas('HTTP:TIMEOUT', 504) }),
    chk(FAIL, 'Failure, the backend token is refused (HTTP:UNAUTHORIZED, HTTP:FORBIDDEN): log it and answer 401', { in: 'error-handling.xml', has: errHas('HTTP:UNAUTHORIZED', 401) }),
    chk(FAIL, 'Failure, an MRN that is not valid (APP:BAD_REQUEST from validate-mrn): log it and answer 400', { in: 'error-handling.xml', has: errHas('APP:BAD_REQUEST', 400) }),
    chk(PR, 'config.yaml: sync with frequencyMinutes 15 and pageSize 50', { in: 'config.yaml', has: 'sync:\\s*frequencyMinutes:\\s*"?15"?\\s*pageSize:\\s*"?50' }),
    chk(PR, 'config.yaml: epic responseTimeout 30000', { in: 'config.yaml', has: 'epic:\\s*responseTimeout:\\s*"?30000' }),
    chk(PR, 'config.yaml: db port 1433', { in: 'config.yaml', has: 'db:\\s*port:\\s*"?1433' }),
  ],
}

// ---------------------------------------------------------------------------------------------------------------------
// HL7: ADT feed over MLLP
PROJECT['p-e2e-hl7'] = {
  brief:
    'Epic sends ADT messages over MLLP (TLS) to MuleSoft, which must hand them to the lab system (LIS) and answer with the same ACK code the LIS gives. Each message has a control ID in MSH-10. The flow reads and validates the message, drops a repeated control ID (it is acknowledged again, not sent again), maps the sending application to MULESOFT and the receiver to LIS, sends it on MLLP and waits for the ACK. A message that the LIS rejects (AE or AR), a bad message or an LIS that cannot be reached is parked in an error store. The imported API has GET /status and GET /messages/{controlId}; the APIkit flows call get-status and get-message. Build global.xml, hl7.xml, common.xml, error-handling.xml and config.yaml. The keystore password is a secure property.',
  fixedFiles: {
    [M + 'global.xml']: globalFile(`<mllp:mllp-listener-config name="MLLP_TLS_Listener_config">
  <mllp:mllp-listener-connection host="0.0.0.0" port="@{mllp.port}">
    <tls:context>
      <tls:key-store path="@{mllp.tls.keystore}" keyPassword="@{secure::mllp.tls.keystorePassword}" password="@{secure::mllp.tls.keystorePassword}"/>
    </tls:context>
  </mllp:mllp-listener-connection>
</mllp:mllp-listener-config>
<mllp:request-config name="MLLP_LIS_config">
  <mllp:mllp-requester-connection host="@{lis.host}" port="@{lis.port}">
    <reconnection>
      <reconnect count="@{lis.retries}" frequency="@{lis.retryDelayMs}"/>
    </reconnection>
  </mllp:mllp-requester-connection>
</mllp:request-config>
<hl7:config name="HL7_EDI_Config">
  <hl7:schemas>
    <hl7:schema value="@{hl7.schema}"/>
  </hl7:schemas>
</hl7:config>
<os:object-store name="delivered-ids" persistent="true" entryTtl="@{adt.dedupeDays}" entryTtlUnit="DAYS"/>
<os:object-store name="error-store" persistent="true"/>`),
    [M + 'hl7.xml']: X(`<flow name="adt-intake-flow">
  <mllp:mllp-listener config-ref="MLLP_TLS_Listener_config"/>
  <flow-ref name="parse-adt"/>
  <flow-ref name="validate-adt"/>
  <idempotent-message-validator idExpression="#[vars.controlId]" objectStore="delivered-ids"/>
  <flow-ref name="adt-to-lis"/>
  <flow-ref name="send-to-lis"/>
  <flow-ref name="log-adt-step"/>
</flow>

<flow name="get-status">
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ listener: "0.0.0.0:" ++ p('mllp.port'), lis: p('lis.host') ++ ":" ++ p('lis.port') }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>

<flow name="get-message">
  <set-variable variableName="controlId" value="#[attributes.uriParams.controlId]"/>
  <os:retrieve key="#[vars.controlId]" objectStore="delivered-ids">
    <os:default-value>#[false]</os:default-value>
  </os:retrieve>
  <set-variable variableName="delivered" value="#[payload != false]"/>
  <os:retrieve key="#[vars.controlId]" objectStore="error-store">
    <os:default-value>#[false]</os:default-value>
  </os:retrieve>
  <set-variable variableName="parked" value="#[payload != false]"/>
  <choice>
    <when expression="#[!vars.delivered and !vars.parked]">
      <raise-error type="APP:NOT_FOUND" description="Unknown control ID"/>
    </when>
  </choice>
  <set-payload value="#[output application/json --- { controlId: vars.controlId, state: if (vars.parked) 'PARKED' else 'DELIVERED' }]"/>
</flow>`),
    [M + 'common.xml']: X(`<sub-flow name="parse-adt">
  <hl7:read config-ref="HL7_EDI_Config"/>
  <set-variable variableName="controlId" value="#[payload.MSH.'MSH-10']"/>
  <logger level="INFO" message="#['ADT ' ++ vars.controlId ++ ' received, correlation ' ++ correlationId]"/>
</sub-flow>

<sub-flow name="validate-adt">
  <choice>
    <when expression="#[payload.MSH.'MSH-09'.'MSG-01' != 'ADT']">
      <raise-error type="APP:INVALID_MESSAGE" description="Only ADT messages are accepted"/>
    </when>
  </choice>
</sub-flow>

<sub-flow name="adt-to-lis">
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/hl7
---
payload update {
  case .MSH.'MSH-03'.'HD-01' -> "MULESOFT"
  case .MSH.'MSH-05'.'HD-01' -> "LIS"
}]]></ee:set-payload></ee:message>
  </ee:transform>
</sub-flow>

<sub-flow name="send-to-lis">
  <mllp:send config-ref="MLLP_LIS_config"/>
  <choice>
    <when expression="#[payload.MSA.'MSA-01' != 'AA']">
      <raise-error type="APP:LIS_REJECTED" description="The LIS did not accept the message"/>
    </when>
  </choice>
</sub-flow>

<sub-flow name="park-message">
  <os:store key="#[vars.controlId]" objectStore="error-store">
    <os:value>#[payload]</os:value>
  </os:store>
  <logger level="WARN" message="#['ADT ' ++ vars.controlId ++ ' parked, correlation ' ++ correlationId]"/>
</sub-flow>

<sub-flow name="log-adt-step">
  <logger level="INFO" message="#['ADT ' ++ vars.controlId ++ ' sent to the LIS, correlation ' ++ correlationId]"/>
</sub-flow>`),
    [M + 'error-handling.xml']: errorFile([
      { t: 'MULE:DUPLICATE_MESSAGE', mode: 'continue', log: false, extra: `    <logger level="INFO" message="#['Duplicate ' ++ vars.controlId ++ ', acknowledged again, correlation ' ++ correlationId]"/>\n` },
      { t: 'HL7:PARSE, HL7:SCHEMA, APP:INVALID_MESSAGE, MLLP:CONNECTIVITY, MLLP:SENDING_ERROR, MLLP:RETRY_EXHAUSTED, APP:LIS_REJECTED', mode: 'continue', extra: '    <flow-ref name="park-message"/>\n' },
      { t: 'OS:KEY_NOT_FOUND, APP:NOT_FOUND', code: 404, msg: 'Unknown control ID', mode: 'continue' },
    ]),
    [RES]: `mllp:
  port: "6661"
lis:
  port: "6662"
  retries: "3"
  retryDelayMs: "2000"
adt:
  dedupeDays: "7"
hl7:
  schema: "/hl7/v251.esl"
`,
  },
  checks: [
    ...base('hl7.xml'),
    chk(G, 'Add the MLLP listener config MLLP_TLS_Listener_config on mllp.port with a TLS key store (mllp.tls.keystore and secure::mllp.tls.keystorePassword)', { in: 'global.xml', has: `<mllp:mllp-listener-config\\s+name="MLLP_TLS_Listener_config".*?${A('mllp:mllp-listener-connection', 'mllp\\.port')}.*?<tls:key-store\\s(?=[^>]*mllp\\.tls\\.keystore)(?=[^>]*(?:secure::)?mllp\\.tls\\.keystorePassword)` }),
    chk(G, 'Add the MLLP request config MLLP_LIS_config (mllp:request-config) on lis.host and lis.port with a reconnection (reconnect count ${lis.retries}, frequency ${lis.retryDelayMs})', { in: 'global.xml', has: `<mllp:request-config\\s+name="MLLP_LIS_config".*?${A('mllp:mllp-requester-connection', 'lis\\.host', 'lis\\.port')}.*?<reconnect\\s(?=[^>]*\\$\\{lis\\.retries\\})(?=[^>]*\\$\\{lis\\.retryDelayMs\\})` }),
    chk(G, 'Add the HL7 config HL7_EDI_Config with the schema from hl7.schema', { in: 'global.xml', has: '<hl7:config\\s+name="HL7_EDI_Config".*?<hl7:schema\\s(?=[^>]*hl7\\.schema)' }),
    chk(G, 'Add two persistent object stores, delivered-ids (entries kept adt.dedupeDays days) and error-store', { in: 'global.xml', has: '<os:object-store\\s(?=[^>]*name="delivered-ids")(?=[^>]*persistent="true")(?=[^>]*adt\\.dedupeDays).*?<os:object-store\\s(?=[^>]*name="error-store")' }),
    chk('Flow adt-intake-flow', 'Flow adt-intake-flow: an MLLP listener on MLLP_TLS_Listener_config, then flow-ref parse-adt, validate-adt, an idempotent-message-validator on delivered-ids, then adt-to-lis, send-to-lis and log-adt-step', { flow: 'adt-intake-flow', has: `<mllp:mllp-listener\\s(?=[^>]*MLLP_TLS_Listener_config).*?${seq('parse-adt', 'validate-adt')}.*?<idempotent-message-validator\\s(?=[^>]*delivered-ids).*?${seq('adt-to-lis', 'send-to-lis', 'log-adt-step')}` }),
    chk('Flow adt-intake-flow', 'Flow adt-intake-flow: the idempotent-message-validator uses the control ID (vars.controlId) as its id', { flow: 'adt-intake-flow', has: '<idempotent-message-validator\\s(?=[^>]*controlId)' }),
    chk('Flow get-status', 'Flow get-status (GET /status): a Transform Message that answers the listener (mllp.port) and the LIS (lis.host and lis.port)', { flow: 'get-status', has: '<ee:transform.*?mllp\\.port.*?lis\\.host.*?lis\\.port' }),
    chk('Flow get-message', 'Flow get-message (GET /messages/{controlId}): os:retrieve of the control ID from delivered-ids and from error-store with the default value false, and raise-error APP:NOT_FOUND when it is in neither', { flow: 'get-message', has: '<os:retrieve\\s(?=[^>]*delivered-ids).*?<os:retrieve\\s(?=[^>]*error-store).*?<raise-error\\s+type="APP:NOT_FOUND"' }),
    chk(S, 'Sub-flow parse-adt in common.xml: hl7:read, keep MSH-10 in the variable controlId and log the control ID with the correlation id', { in: 'common.xml', flow: 'parse-adt', has: '<hl7:read.*?variableName="controlId".*?MSH-10.*?<logger.*?correlationId' }),
    chk(S, 'Sub-flow validate-adt in common.xml: raise-error APP:INVALID_MESSAGE when the message type in MSH-09 is not ADT (the schema check is done by hl7:read)', { in: 'common.xml', flow: 'validate-adt', has: 'MSH-09.*?<raise-error\\s+type="APP:INVALID_MESSAGE"' }),
    chk(S, 'Sub-flow adt-to-lis in common.xml: a Transform Message to application/hl7 that sets MSH-03 to MULESOFT and MSH-05 to LIS', { in: 'common.xml', flow: 'adt-to-lis', has: 'application/hl7.*?MSH-03.*?MULESOFT.*?MSH-05.*?LIS' }),
    chk(S, 'Sub-flow send-to-lis in common.xml: mllp:send on MLLP_LIS_config and raise-error APP:LIS_REJECTED when MSA-01 of the ACK is not AA', { in: 'common.xml', flow: 'send-to-lis', has: '<mllp:send\\s(?=[^>]*MLLP_LIS_config).*?MSA-01.*?<raise-error\\s+type="APP:LIS_REJECTED"' }),
    chk(S, 'Sub-flow park-message in common.xml: os:store the message under its control ID in error-store and log a WARN with the correlation id', { in: 'common.xml', flow: 'park-message', has: '<os:store\\s(?=[^>]*error-store).*?<logger\\s+level="WARN".*?correlationId' }),
    chk(FAIL, 'Failure, a control ID seen before (MULE:DUPLICATE_MESSAGE): an on-error-continue that logs it and does not send again', { in: 'error-handling.xml', has: '<on-error-continue\\s+type="[^"]*MULE:DUPLICATE_MESSAGE[^"]*">(?:(?!</on-error).)*?<logger.*?Duplicate' }),
    chk(FAIL, 'Failure, the LIS cannot be reached (MLLP:CONNECTIVITY, MLLP:SENDING_ERROR, MLLP:RETRY_EXHAUSTED): log it and park the message with flow-ref park-message', { in: 'error-handling.xml', has: '<on-error-continue\\s+type="[^"]*MLLP:CONNECTIVITY[^"]*">(?:(?!</on-error).)*?<flow-ref\\s+name="log-error"(?:(?!</on-error).)*?<flow-ref\\s+name="park-message"' }),
    chk(FAIL, 'Failure, the LIS answers AE or AR (APP:LIS_REJECTED): log it and park the message', { in: 'error-handling.xml', has: '<on-error-continue\\s+type="[^"]*APP:LIS_REJECTED[^"]*">(?:(?!</on-error).)*?<flow-ref\\s+name="park-message"' }),
    chk(FAIL, 'Failure, a message that is not valid HL7 (HL7:PARSE, HL7:SCHEMA, APP:INVALID_MESSAGE): log it and park the message', { in: 'error-handling.xml', has: '<on-error-continue\\s+type="[^"]*HL7:PARSE[^"]*">(?:(?!</on-error).)*?<flow-ref\\s+name="park-message"' }),
    chk(FAIL, 'Failure, an unknown control ID (OS:KEY_NOT_FOUND, APP:NOT_FOUND): log it and answer 404', { in: 'error-handling.xml', has: errHas('APP:NOT_FOUND', 404) }),
    chk(FAIL, 'Failure, a short break of the LIS link: the reconnection of MLLP_LIS_config retries ${lis.retries} times before the message is parked', { in: 'global.xml', has: '<reconnect\\s[^>]*\\$\\{lis\\.retries\\}' }),
    chk(PR, 'config.yaml: mllp port and lis port, retries 3 and retryDelayMs 2000', { in: 'config.yaml', has: 'mllp:\\s*port:.*?lis:\\s*port:.*?retries:\\s*"?3"?\\s*retryDelayMs:\\s*"?2000' }),
    chk(PR, 'config.yaml: adt dedupeDays 7 and hl7 schema', { in: 'config.yaml', has: 'adt:\\s*dedupeDays:\\s*"?7"?\\s*hl7:\\s*schema:' }),
  ],
}

// ---------------------------------------------------------------------------------------------------------------------
// AWS: proof of delivery to S3 and SQS
PROJECT['p-e2e-aws'] = {
  brief:
    'Drivers upload a proof of delivery (POD) for a shipment. The integration stores the document in S3 under pod/yyyy/MM/dd/shipment.json, queues a small event with the key in SQS (claim check), and answers 202. A listener reads the event, loads the document back from S3 and marks the order DELIVERED in SQL Server, keeping the S3 key. The imported API has POST /pods and GET /pods/{shipment}; the APIkit flows call post-pod and get-pod with flow-ref. Build global.xml, aws.xml, common.xml, error-handling.xml and config.yaml. AWS or the database down gives 503, access denied 403, an unknown shipment 404, a POD without shipment or order 400. The S3 upload is retried. An order that is not in the order system is not acknowledged, so the message is delivered again. Keys and passwords are secure properties.',
  fixedFiles: {
    [M + 'global.xml']: globalFile(`<s3:config name="Amazon_S3_Configuration">
  <s3:connection accessKey="@{aws.accessKeyId}" secretKey="@{secure::aws.secretAccessKey}" region="@{aws.region}"/>
</s3:config>
<sqs:config name="Amazon_SQS_Configuration">
  <sqs:basic-connection accessKey="@{aws.accessKeyId}" secretKey="@{secure::aws.secretAccessKey}" region="@{aws.region}"/>
</sqs:config>
<db:config name="Orders_Database_Config">
  <db:mssql-connection host="@{db.host}" port="1433" databaseName="@{db.database}" user="@{db.user}" password="@{secure::db.password}"/>
</db:config>`),
    [M + 'aws.xml']: X(`<flow name="post-pod">
  <set-variable variableName="pod" value="#[payload]"/>
  <flow-ref name="validate-pod"/>
  <flow-ref name="build-pod-key"/>
  <flow-ref name="store-pod"/>
  <flow-ref name="build-pod-event"/>
  <flow-ref name="queue-pod-event"/>
  <set-variable variableName="httpStatus" value="202"/>
  <set-payload value="#[output application/json --- { shipment: vars.pod.shipment, s3Key: vars.key, status: 'ACCEPTED' }]"/>
</flow>

<flow name="get-pod">
  <set-variable variableName="shipment" value="#[attributes.uriParams.shipment]"/>
  <db:select config-ref="Orders_Database_Config">
    <db:sql>SELECT pod_key FROM dbo.orders WHERE shipment_id = :shipment AND pod_key IS NOT NULL</db:sql>
    <db:input-parameters>#[{ shipment: vars.shipment }]</db:input-parameters>
  </db:select>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <raise-error type="APP:NOT_FOUND" description="No POD for this shipment"/>
    </when>
  </choice>
  <s3:get-object config-ref="Amazon_S3_Configuration" bucketName="@{s3.bucket}" key="#[payload[0].pod_key]"/>
</flow>

<flow name="pod-events-listener-flow">
  <sqs:receivemessages config-ref="Amazon_SQS_Configuration" queueUrl="@{sqs.queueUrl}" numberOfConsumers="@{sqs.consumers}"/>
  <set-variable variableName="event" value="#[read(payload, 'application/json')]"/>
  <s3:get-object config-ref="Amazon_S3_Configuration" bucketName="@{s3.bucket}" key="#[vars.event.s3Key]"/>
  <flow-ref name="mark-order-delivered"/>
  <flow-ref name="log-pod-step"/>
  <error-handler>
    <!-- no acknowledgement: SQS delivers the message again after its visibility timeout -->
    <on-error-propagate type="APP:ORDER_NOT_FOUND">
      <flow-ref name="log-error"/>
    </on-error-propagate>
  </error-handler>
</flow>`),
    [M + 'common.xml']: X(`<sub-flow name="validate-pod">
  <choice>
    <when expression="#[isEmpty(payload.shipment) or isEmpty(payload.order) or isEmpty(payload.deliveredAt)]">
      <raise-error type="APP:BAD_REQUEST" description="A POD needs shipment, order and deliveredAt"/>
    </when>
  </choice>
</sub-flow>

<sub-flow name="build-pod-key">
  <set-variable variableName="key" value="#['pod/' ++ (payload.deliveredAt as Date as String {format: 'yyyy/MM/dd'}) ++ '/' ++ payload.shipment ++ '.json']"/>
</sub-flow>

<sub-flow name="store-pod">
  <until-successful maxRetries="@{retry.attempts}" millisBetweenRetries="@{retry.delayMs}">
    <s3:put-object config-ref="Amazon_S3_Configuration" bucketName="@{s3.bucket}" key="#[vars.key]"/>
  </until-successful>
</sub-flow>

<sub-flow name="build-pod-event">
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ type: "PodReceived", shipment: vars.pod.shipment, order: vars.pod.order, s3Key: vars.key, correlationId: correlationId }]]></ee:set-payload></ee:message>
  </ee:transform>
</sub-flow>

<sub-flow name="queue-pod-event">
  <sqs:send-message config-ref="Amazon_SQS_Configuration" queueUrl="@{sqs.queueUrl}"/>
</sub-flow>

<sub-flow name="mark-order-delivered">
  <db:update config-ref="Orders_Database_Config">
    <db:sql>UPDATE dbo.orders SET status = 'DELIVERED', pod_key = :key WHERE order_id = :order</db:sql>
    <db:input-parameters>#[{ order: vars.event.order, key: vars.event.s3Key }]</db:input-parameters>
  </db:update>
  <choice>
    <when expression="#[payload.affectedRows != 1]">
      <raise-error type="APP:ORDER_NOT_FOUND" description="Order not in the order system"/>
    </when>
  </choice>
</sub-flow>

<sub-flow name="log-pod-step">
  <logger level="INFO" message="#['POD of order ' ++ vars.event.order ++ ' stored and order delivered, correlation ' ++ correlationId]"/>
</sub-flow>`),
    [M + 'error-handling.xml']: errorFile([
      { t: 'S3:CONNECTIVITY, SQS:CONNECTIVITY, DB:CONNECTIVITY, MULE:RETRY_EXHAUSTED', code: 503, msg: 'AWS or the order database is not available' },
      { t: 'S3:FORBIDDEN', code: 403, msg: 'The integration is not allowed to use the bucket' },
      { t: 'S3:NO_SUCH_KEY, APP:NOT_FOUND', code: 404, msg: 'No POD for this shipment', mode: 'continue' },
      { t: 'APP:BAD_REQUEST', code: 400, msg: 'A POD needs shipment, order and deliveredAt', mode: 'continue' },
    ]),
    [RES]: `aws:
  region: "eu-west-1"
s3:
  bucket: "brightmart-pod"
sqs:
  queueUrl: "https://sqs.eu-west-1.amazonaws.com/123456789012/pod-events"
  consumers: "2"
retry:
  attempts: "3"
  delayMs: "2000"
`,
  },
  checks: [
    ...base('aws.xml'),
    chk(G, 'Add the S3 config Amazon_S3_Configuration with aws.accessKeyId, secure::aws.secretAccessKey and aws.region', { in: 'global.xml', has: `<s3:config\\s+name="Amazon_S3_Configuration".*?${A('s3:connection', 'aws\\.accessKeyId', '(?:secure::)?aws\\.secretAccessKey', 'aws\\.region')}` }),
    chk(G, 'Add the SQS config Amazon_SQS_Configuration with the same three settings', { in: 'global.xml', has: `<sqs:config\\s+name="Amazon_SQS_Configuration".*?${A('sqs:basic-connection', 'aws\\.accessKeyId', '(?:secure::)?aws\\.secretAccessKey', 'aws\\.region')}` }),
    chk(G, 'Add the SQL Server config Orders_Database_Config with db.host, db.database, db.user and secure::db.password', { in: 'global.xml', has: `<db:config\\s+name="Orders_Database_Config".*?${A('db:mssql-connection', 'db\\.host', 'db\\.database', 'db\\.user', '(?:secure::)?db\\.password')}` }),
    chk('Flow post-pod', 'Flow post-pod (POST /pods): flow-ref validate-pod, build-pod-key, store-pod, build-pod-event and queue-pod-event in this order', { flow: 'post-pod', has: seq('validate-pod', 'build-pod-key', 'store-pod', 'build-pod-event', 'queue-pod-event') }),
    chk('Flow post-pod', 'Flow post-pod: answer with the variable httpStatus 202 and the S3 key', { flow: 'post-pod', has: 'variableName="httpStatus"\\s+value="202".*?s3Key' }),
    chk('Flow get-pod', 'Flow get-pod (GET /pods/{shipment}): read pod_key from dbo.orders for the shipment, raise-error APP:NOT_FOUND when there is none, then s3:get-object of that key', { flow: 'get-pod', has: '<db:select.*?pod_key.*?orders.*?shipment_id.*?<raise-error\\s+type="APP:NOT_FOUND".*?<s3:get-object' }),
    chk('Flow pod-events-listener-flow', 'Flow pod-events-listener-flow: sqs:receivemessages with numberOfConsumers from sqs.consumers, then s3:get-object of the key in the event, then flow-ref mark-order-delivered', { flow: 'pod-events-listener-flow', has: '<sqs:receivemessages\\s(?=[^>]*sqs\\.consumers).*?<s3:get-object.*?s3Key.*?<flow-ref\\s+name="mark-order-delivered"' }),
    chk(S, 'Sub-flow validate-pod in common.xml: raise-error APP:BAD_REQUEST when shipment, order or deliveredAt is empty', { in: 'common.xml', flow: 'validate-pod', has: 'isEmpty\\(payload\\.shipment\\).*?<raise-error\\s+type="APP:BAD_REQUEST"' }),
    chk(S, 'Sub-flow build-pod-key in common.xml: set the variable key to pod/yyyy/MM/dd/shipment.json', { in: 'common.xml', flow: 'build-pod-key', has: 'variableName="key".*?yyyy/MM/dd.*?\\.json' }),
    chk(S, 'Sub-flow store-pod in common.xml: s3:put-object into the bucket s3.bucket with the key from the variable key', { in: 'common.xml', flow: 'store-pod', has: '<s3:put-object\\s(?=[^>]*s3\\.bucket)(?=[^>]*vars\\.key)' }),
    chk(S, 'Sub-flow build-pod-event in common.xml: a Transform Message to a JSON event with type PodReceived, shipment, order, s3Key and correlationId', { in: 'common.xml', flow: 'build-pod-event', has: '<ee:transform.*?PodReceived.*?shipment.*?order.*?s3Key.*?correlationId' }),
    chk(S, 'Sub-flow queue-pod-event in common.xml: sqs:send-message to sqs.queueUrl', { in: 'common.xml', flow: 'queue-pod-event', has: '<sqs:send-message\\s(?=[^>]*sqs\\.queueUrl)' }),
    chk(S, 'Sub-flow mark-order-delivered in common.xml: db:update of dbo.orders to DELIVERED with the pod_key, and raise-error APP:ORDER_NOT_FOUND when payload.affectedRows is not 1', { in: 'common.xml', flow: 'mark-order-delivered', has: '<db:update.*?orders.*?DELIVERED.*?pod_key.*?affectedRows.*?<raise-error\\s+type="APP:ORDER_NOT_FOUND"' }),
    chk(FAIL, 'Failure, AWS or the order database down (S3:CONNECTIVITY, SQS:CONNECTIVITY, DB:CONNECTIVITY): log it and answer 503', { in: 'error-handling.xml', has: errHas('S3:CONNECTIVITY', 503) }),
    chk(FAIL, 'Failure, access denied on the bucket (S3:FORBIDDEN): log it and answer 403', { in: 'error-handling.xml', has: errHas('S3:FORBIDDEN', 403) }),
    chk(FAIL, 'Failure, no POD for the shipment (S3:NO_SUCH_KEY, APP:NOT_FOUND): log it and answer 404', { in: 'error-handling.xml', has: errHas('S3:NO_SUCH_KEY', 404) }),
    chk(FAIL, 'Failure, a POD without shipment or order (APP:BAD_REQUEST): log it and answer 400', { in: 'error-handling.xml', has: errHas('APP:BAD_REQUEST', 400) }),
    chk(FAIL, 'Failure, transient S3 error: store-pod retries with until-successful, maxRetries ${retry.attempts} and millisBetweenRetries ${retry.delayMs}', { in: 'common.xml', flow: 'store-pod', has: '<until-successful\\s(?=[^>]*\\$\\{retry\\.attempts\\})(?=[^>]*\\$\\{retry\\.delayMs\\})' }),
    chk(FAIL, 'Failure, order not in the order system: the listener has an on-error-propagate for APP:ORDER_NOT_FOUND that only logs, so the message is not acknowledged and comes back', { flow: 'pod-events-listener-flow', has: '<on-error-propagate\\s+type="APP:ORDER_NOT_FOUND">.*?<flow-ref\\s+name="log-error"' }),
    chk(PR, 'config.yaml: aws region and s3 bucket', { in: 'config.yaml', has: 'aws:\\s*region:.*?s3:\\s*bucket:' }),
    chk(PR, 'config.yaml: sqs with queueUrl and consumers 2', { in: 'config.yaml', has: 'sqs:\\s*queueUrl:.*?consumers:\\s*"?2' }),
    chk(PR, 'config.yaml: retry with attempts 3 and delayMs 2000', { in: 'config.yaml', has: 'retry:\\s*attempts:\\s*"?3"?\\s*delayMs:\\s*"?2000' }),
  ],
}

// ---------------------------------------------------------------------------------------------------------------------
// Snowflake: daily sales load
PROJECT['p-e2e-snowflake'] = {
  brief:
    'Each night at 02:30 UTC the orders of the day before leave SQL Server and are loaded into Snowflake. The integration reads dbo.orders for one business date, writes a CSV file whose name holds the date and the time of the run, uploads it to the Snowflake stage and merges it into DAILY_SALES (TRUNCATE the staging table, PUT, COPY INTO with ON_ERROR CONTINUE, MERGE), then records the run in dbo.load_log. The imported API has POST /loads (load a given date again) and GET /loads/{date}; the APIkit flows call post-load and get-load with flow-ref. Build global.xml, snowflake.xml, common.xml, error-handling.xml and config.yaml. Source or Snowflake down gives 503, timeout 504, a date with no load 404, a bad date 400. A day without orders is logged and skipped. The Snowflake load is retried. The private key and the password are secure properties.',
  fixedFiles: {
    [M + 'global.xml']: globalFile(`<db:config name="Orders_Database_Config">
  <db:mssql-connection host="@{db.host}" port="1433" databaseName="@{db.database}" user="@{db.user}" password="@{secure::db.password}"/>
</db:config>
<snowflake:snowflake-config name="Snowflake_Config">
  <snowflake:snowflake-keypair-connection accountName="@{snowflake.account}" user="@{snowflake.user}" privateKey="@{secure::snowflake.privateKey}" role="@{snowflake.role}" warehouse="@{snowflake.warehouse}" database="@{snowflake.database}" schema="@{snowflake.schema}"/>
</snowflake:snowflake-config>
<file:config name="File_Config">
  <file:connection workingDir="@{load.workDir}"/>
</file:config>`),
    [M + 'snowflake.xml']: X(`<flow name="daily-sales-flow">
  <scheduler><scheduling-strategy><cron expression="@{load.cron}" timeZone="UTC"/></scheduling-strategy></scheduler>
  <set-variable variableName="date" value="#[(now() - |P1D|) as Date]"/>
  <flow-ref name="run-sales-load"/>
</flow>

<flow name="post-load">
  <flow-ref name="validate-load-date"/>
  <set-variable variableName="date" value="#[payload.date as Date]"/>
  <flow-ref name="run-sales-load"/>
  <set-variable variableName="httpStatus" value="202"/>
  <set-payload value="#[output application/json --- { date: vars.date, status: vars.loadStatus }]"/>
</flow>

<flow name="get-load">
  <set-variable variableName="date" value="#[attributes.uriParams.date]"/>
  <db:select config-ref="Orders_Database_Config">
    <db:sql>SELECT business_date, rows_loaded, status, loaded_at FROM dbo.load_log WHERE business_date = :date</db:sql>
    <db:input-parameters>#[{ date: vars.date }]</db:input-parameters>
  </db:select>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <raise-error type="APP:NOT_FOUND" description="No load for this date"/>
    </when>
  </choice>
  <set-payload value="#[output application/json --- payload[0]]"/>
</flow>

<sub-flow name="run-sales-load">
  <logger level="INFO" message="#['Sales load for ' ++ (vars.date as String) ++ ' started, correlation ' ++ correlationId]"/>
  <flow-ref name="extract-orders"/>
  <set-variable variableName="rows" value="#[sizeOf(payload)]"/>
  <choice>
    <when expression="#[vars.rows == 0]">
      <logger level="WARN" message="#['No orders on ' ++ (vars.date as String) ++ ', load skipped, correlation ' ++ correlationId]"/>
      <set-variable variableName="loadStatus" value="EMPTY"/>
    </when>
    <otherwise>
      <flow-ref name="orders-to-csv"/>
      <flow-ref name="load-to-snowflake"/>
      <set-variable variableName="loadStatus" value="LOADED"/>
    </otherwise>
  </choice>
  <flow-ref name="record-load"/>
</sub-flow>`),
    [M + 'common.xml']: X(`<sub-flow name="validate-load-date">
  <choice>
    <when expression="#[not (payload.date default '' matches /[0-9]{4}-[0-9]{2}-[0-9]{2}/)]">
      <raise-error type="APP:BAD_REQUEST" description="The date must look like 2024-05-31"/>
    </when>
  </choice>
</sub-flow>

<sub-flow name="extract-orders">
  <db:select config-ref="Orders_Database_Config">
    <db:sql>SELECT order_id, customer_id, status, total, created_at FROM dbo.orders WHERE created_at &gt;= :from AND created_at &lt; :to</db:sql>
    <db:input-parameters>#[{ from: vars.date as DateTime, to: (vars.date + |P1D|) as DateTime }]</db:input-parameters>
  </db:select>
</sub-flow>

<sub-flow name="orders-to-csv">
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/csv header=true
---
payload map {
  ORDER_ID: $.order_id,
  CUSTOMER_ID: $.customer_id,
  STATUS: $.status,
  TOTAL: $.total as String { format: "0.00" },
  ORDER_TS: $.created_at as String { format: "yyyy-MM-dd HH:mm:ss" },
  BUSINESS_DATE: vars.date
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <set-variable variableName="file" value="#['sales-' ++ (vars.date as String) ++ '-' ++ (now() as String {format: 'HHmmss'}) ++ '.csv']"/>
  <file:write config-ref="File_Config" path="#[vars.file]"/>
</sub-flow>

<sub-flow name="load-to-snowflake">
  <until-successful maxRetries="@{retry.attempts}" millisBetweenRetries="@{retry.delayMs}">
    <snowflake:execute-script config-ref="Snowflake_Config"><![CDATA[
      TRUNCATE TABLE SALES_STG;
      PUT file://@{load.workDir}/#[vars.file] @@{snowflake.stage};
      COPY INTO SALES_STG FROM @@{snowflake.stage} FILES = ('#[vars.file].gz') ON_ERROR = CONTINUE;
      MERGE INTO DAILY_SALES t USING SALES_STG s ON t.ORDER_ID = s.ORDER_ID
        WHEN MATCHED THEN UPDATE SET STATUS = s.STATUS, TOTAL = s.TOTAL, LOADED_AT = CURRENT_TIMESTAMP()
        WHEN NOT MATCHED THEN INSERT (ORDER_ID, CUSTOMER_ID, STATUS, TOTAL, ORDER_TS, BUSINESS_DATE, LOADED_AT)
          VALUES (s.ORDER_ID, s.CUSTOMER_ID, s.STATUS, s.TOTAL, s.ORDER_TS, s.BUSINESS_DATE, CURRENT_TIMESTAMP());
    ]]></snowflake:execute-script>
  </until-successful>
</sub-flow>

<sub-flow name="record-load">
  <db:insert config-ref="Orders_Database_Config">
    <db:sql>INSERT INTO dbo.load_log (business_date, rows_loaded, status, loaded_at) VALUES (:date, :rows, :status, SYSDATETIME())</db:sql>
    <db:input-parameters>#[{ date: vars.date, rows: vars.rows, status: vars.loadStatus }]</db:input-parameters>
  </db:insert>
</sub-flow>`),
    [M + 'error-handling.xml']: errorFile([
      { t: 'DB:CONNECTIVITY, SNOWFLAKE:CONNECTIVITY, MULE:RETRY_EXHAUSTED', code: 503, msg: 'The order database or Snowflake is not available' },
      { t: 'SNOWFLAKE:QUERY_EXECUTION, DB:QUERY_EXECUTION', code: 504, msg: 'The load did not finish or a statement failed' },
      { t: 'APP:NOT_FOUND', code: 404, msg: 'No load for this date', mode: 'continue' },
      { t: 'APP:BAD_REQUEST', code: 400, msg: 'The date must look like 2024-05-31', mode: 'continue' },
    ]),
    [RES]: `load:
  cron: "0 30 2 * * ?"
  workDir: "/tmp"
snowflake:
  role: "LOADER"
  warehouse: "LOAD_WH"
  database: "SALES"
  schema: "PUBLIC"
  stage: "SALES_STAGE"
retry:
  attempts: "3"
  delayMs: "5000"
`,
  },
  checks: [
    ...base('snowflake.xml'),
    chk(G, 'Add the SQL Server config Orders_Database_Config with db.host, db.database, db.user and secure::db.password', { in: 'global.xml', has: `<db:config\\s+name="Orders_Database_Config".*?${A('db:mssql-connection', 'db\\.host', 'db\\.database', 'db\\.user', '(?:secure::)?db\\.password')}` }),
    chk(G, 'Add the Snowflake config Snowflake_Config with the key pair connection: snowflake.account, snowflake.user, secure::snowflake.privateKey, role, warehouse, database and schema', { in: 'global.xml', has: `<snowflake:snowflake-config\\s+name="Snowflake_Config".*?${A('snowflake:snowflake-keypair-connection', 'snowflake\\.account', 'snowflake\\.user', '(?:secure::)?snowflake\\.privateKey', 'snowflake\\.role', 'snowflake\\.warehouse', 'snowflake\\.database', 'snowflake\\.schema')}` }),
    chk(G, 'Add a File_Config (file:config) with the working directory from load.workDir', { in: 'global.xml', has: '<file:config\\s+name="File_Config".*?<file:connection\\s(?=[^>]*load\\.workDir)' }),
    chk('Flow daily-sales-flow', 'Flow daily-sales-flow: a scheduler with a cron expression from load.cron in UTC, the variable date set to yesterday, then flow-ref run-sales-load', { flow: 'daily-sales-flow', has: `<scheduler>.*?<cron\\s(?=[^>]*load\\.cron)(?=[^>]*UTC).*?variableName="date".*?P1D.*?${fr('run-sales-load')}` }),
    chk('Flow post-load', 'Flow post-load (POST /loads): flow-ref validate-load-date, take the date from the body, flow-ref run-sales-load and answer 202', { flow: 'post-load', has: `${fr('validate-load-date')}.*?variableName="date".*?${fr('run-sales-load')}.*?variableName="httpStatus"\\s+value="202"` }),
    chk('Flow get-load', 'Flow get-load (GET /loads/{date}): read the run from dbo.load_log by business_date, and raise-error APP:NOT_FOUND when there is none', { flow: 'get-load', has: '<db:select.*?load_log.*?business_date\\s*=\\s*:date.*?<raise-error\\s+type="APP:NOT_FOUND"' }),
    chk(S, 'Sub-flow run-sales-load in snowflake.xml: flow-ref extract-orders, then a choice that skips an empty day with a WARN and otherwise calls orders-to-csv and load-to-snowflake, then record-load', { flow: 'run-sales-load', has: `${fr('extract-orders')}.*?<choice>.*?<logger\\s+level="WARN".*?<otherwise>.*?${seq('orders-to-csv', 'load-to-snowflake')}.*?${fr('record-load')}` }),
    chk(S, 'Sub-flow extract-orders in common.xml: db:select from dbo.orders for created_at between :from and :to', { in: 'common.xml', flow: 'extract-orders', has: '<db:select.*?orders.*?created_at.*?:from.*?created_at.*?:to' }),
    chk(S, 'Sub-flow orders-to-csv in common.xml: a Transform Message to application/csv with header true and the columns ORDER_ID, CUSTOMER_ID, STATUS, TOTAL, ORDER_TS and BUSINESS_DATE', { in: 'common.xml', flow: 'orders-to-csv', has: 'output application/csv header=true.*?ORDER_ID.*?CUSTOMER_ID.*?STATUS.*?TOTAL.*?ORDER_TS.*?BUSINESS_DATE' }),
    chk(S, 'Sub-flow orders-to-csv: set the variable file to a name with the date and the time of the run (HHmmss) and write it with file:write', { in: 'common.xml', flow: 'orders-to-csv', has: 'variableName="file".*?HHmmss.*?<file:write' }),
    chk(S, 'Sub-flow load-to-snowflake in common.xml: snowflake:execute-script with TRUNCATE TABLE SALES_STG, PUT to snowflake.stage, COPY INTO with ON_ERROR = CONTINUE and MERGE INTO DAILY_SALES', { in: 'common.xml', flow: 'load-to-snowflake', has: '<snowflake:execute-script.*?TRUNCATE TABLE SALES_STG.*?PUT.*?snowflake\\.stage.*?COPY INTO SALES_STG.*?ON_ERROR\\s*=\\s*CONTINUE.*?MERGE INTO DAILY_SALES' }),
    chk(S, 'Sub-flow record-load in common.xml: db:insert into dbo.load_log with the date, the rows and the status', { in: 'common.xml', flow: 'record-load', has: '<db:insert.*?load_log.*?business_date.*?rows_loaded.*?status' }),
    chk(S, 'Sub-flow validate-load-date in common.xml: raise-error APP:BAD_REQUEST when payload.date does not look like yyyy-MM-dd', { in: 'common.xml', flow: 'validate-load-date', has: 'payload\\.date.*?matches.*?<raise-error\\s+type="APP:BAD_REQUEST"' }),
    chk(FAIL, 'Failure, the order database or Snowflake down (DB:CONNECTIVITY, SNOWFLAKE:CONNECTIVITY, MULE:RETRY_EXHAUSTED): log it and answer 503', { in: 'error-handling.xml', has: errHas('DB:CONNECTIVITY', 503) }),
    chk(FAIL, 'Failure, a load statement fails or runs past its timeout (SNOWFLAKE:QUERY_EXECUTION, DB:QUERY_EXECUTION): log it and answer 504', { in: 'error-handling.xml', has: errHas('SNOWFLAKE:QUERY_EXECUTION', 504) }),
    chk(FAIL, 'Failure, no load recorded for the date (APP:NOT_FOUND): log it and answer 404', { in: 'error-handling.xml', has: errHas('APP:NOT_FOUND', 404) }),
    chk(FAIL, 'Failure, a date that is not valid (APP:BAD_REQUEST): log it and answer 400', { in: 'error-handling.xml', has: errHas('APP:BAD_REQUEST', 400) }),
    chk(FAIL, 'Failure, transient Snowflake error: load-to-snowflake runs in until-successful with maxRetries ${retry.attempts} and millisBetweenRetries ${retry.delayMs}', { in: 'common.xml', flow: 'load-to-snowflake', has: '<until-successful\\s(?=[^>]*\\$\\{retry\\.attempts\\})(?=[^>]*\\$\\{retry\\.delayMs\\})' }),
    chk(FAIL, 'Failure, a day without orders: run-sales-load logs a WARN with the correlation id, sets loadStatus EMPTY and does not touch Snowflake', { in: 'snowflake.xml', flow: 'run-sales-load', has: '<logger\\s+level="WARN"(?=[^>]*correlationId).*?variableName="loadStatus"\\s+value="EMPTY"' }),
    chk(PR, 'config.yaml: load with cron 0 30 2 * * ? and workDir', { in: 'config.yaml', has: 'load:\\s*cron:\\s*"0 30 2 \\* \\* \\?"\\s*workDir:' }),
    chk(PR, 'config.yaml: snowflake with role, warehouse, database, schema and stage', { in: 'config.yaml', has: 'snowflake:\\s*role:.*?warehouse:.*?database:.*?schema:.*?stage:' }),
    chk(PR, 'config.yaml: retry with attempts 3 and delayMs 5000', { in: 'config.yaml', has: 'retry:\\s*attempts:\\s*"?3"?\\s*delayMs:\\s*"?5000' }),
  ],
}

// ---------------------------------------------------------------------------------------------------------------------
// Run and Debug: the backend of each lab (scenario), the failure cases, the requests the Test Client suggests, and the runs the
// model answer must pass (scripts/check-studio-lab.js). The APIkit scaffold file that Studio makes from the imported
// specification is part of each model answer, so an HTTP request reaches the flows through the router as it does in Mule.
const apiMain = (key, routes) =>
  X(`<http:listener-config name="httpListenerConfig">
  <http:listener-connection host="0.0.0.0" port="@{http.port}"/>
</http:listener-config>
<apikit:config name="${key}-config" api="resource::com.brightmart:${key}:1.0.0:raml:zip:${key}.raml" outboundHeadersMapName="outboundHeaders" httpStatusVarName="httpStatus"/>

<flow name="${key}-main">
  <http:listener config-ref="httpListenerConfig" path="/api/*"/>
  <apikit:router config-ref="${key}-config"/>
</flow>

${routes
  .map(([method, path, flow]) => `<flow name="${method}:${path.replace(/\//g, '\\').replace(/\{(\w+)\}/g, '($1)')}:${key}-config">\n  <flow-ref name="${flow}"/>\n</flow>`)
  .join('\n\n')}`)

const call = (method, path, extra = {}) => ({ http: { method, path, query: {}, headers: {}, ...extra } })
const down = { fault: 'CONNECTIVITY' }
const withApi = (id, key, routes) => {
  PROJECT[id].fixedFiles[`${M}${key}.xml`] = apiMain(key, routes)
}

// Salesforce
withApi('p-e2e-salesforce', 'loyalty-sync-api', [['get', '/members/{customerId}', 'get-member']])
Object.assign(PROJECT['p-e2e-salesforce'], {
  scenario: {
    systems: {
      db: {
        tables: {
          loyalty_members: {
            key: 'customer_id',
            rows: [
              { customer_id: 1001, name: 'Maria Lopez', tier: 'GOLD', city: 'Madrid', country: 'ES', sync_status: 'PENDING', sf_id: null, sync_error: null },
              { customer_id: 1002, name: 'Tom Becker', tier: 'SILVER', city: 'Berlin', country: 'DE', sync_status: 'PENDING', sf_id: null, sync_error: null },
              { customer_id: 1003, name: 'Aiko Tanaka', tier: 'BRONZE', city: 'Osaka', country: 'JP', sync_status: 'SYNCED', sf_id: '001RS0000000003', sync_error: null },
            ],
          },
        },
      },
    },
    properties: {
      'db.host': 'loyalty-db.brightmart.example',
      'db.database': 'loyalty',
      'db.user': 'sync_svc',
      'secure::db.password': 'changeme',
      'salesforce.url': 'https://brightmart.my.salesforce.com',
      'salesforce.username': 'integration@brightmart.example',
      'secure::salesforce.password': 'changeme',
      'secure::salesforce.securityToken': 'changeme',
    },
  },
  cases: [
    { label: 'The database is down', patch: { systems: { db: down } } },
    { label: 'Salesforce is down', patch: { systems: { calls: { 'sf-upsert': { fault: { type: 'SALESFORCE:CONNECTIVITY', description: 'Salesforce did not answer.' } } } } } },
    {
      label: 'Salesforce fails twice, then answers',
      patch: {
        systems: {
          calls: {
            'sf-upsert': [
              { fault: { type: 'SALESFORCE:CONNECTIVITY', description: 'Salesforce did not answer.' } },
              { fault: { type: 'SALESFORCE:CONNECTIVITY', description: 'Salesforce did not answer.' } },
              { payload: { successful: true, items: [{ id: '001RS0000000001', successful: true }, { id: '001RS0000000002', successful: true }] } },
            ],
          },
        },
      },
    },
    {
      label: 'Salesforce refuses one member',
      patch: { systems: { calls: { 'sf-upsert': { payload: { successful: false, items: [{ id: '001RS0000000001', successful: true }, { successful: false, errors: [{ message: 'Required field missing: BillingCountry' }] }] } } } } },
    },
    { label: 'No members in the table', patch: { systems: { db: { tables: { loyalty_members: { key: 'customer_id', rows: [] } } } } } },
  ],
  requests: [
    { label: 'Read member 1003', http: { method: 'GET', path: '/api/members/1003' } },
    { label: 'Read an unknown member', http: { method: 'GET', path: '/api/members/9999' } },
    { label: 'Read a member id that is not a number', http: { method: 'GET', path: '/api/members/abc' } },
    { label: 'Run the loyalty sync now', trigger: { schedule: { flow: 'loyalty-sync-flow' } } },
  ],
  runs: [
    { label: 'Read member 1003', trigger: call('GET', '/api/members/1003'), expect: { status: 200, bodyHas: 'Aiko Tanaka.*001RS0000000003' } },
    { label: 'The sync run handles the two pending members', trigger: { schedule: { flow: 'loyalty-sync-flow' } }, expect: { logHas: 'Loyalty sync run done, 2 members' } },
    { label: 'Unknown member answers 404', trigger: call('GET', '/api/members/9999'), expect: { status: 404, bodyHas: 'Member not found' } },
    { label: 'A member id that is not a number answers 400', trigger: call('GET', '/api/members/abc'), expect: { status: 400, bodyHas: 'must be a number' } },
    { label: 'Database down answers 503', case: 'The database is down', trigger: call('GET', '/api/members/1003'), expect: { status: 503, bodyHas: 'database is not available', handled: 'DB:CONNECTIVITY' } },
    { label: 'Salesforce down, the run stops and the members stay pending', case: 'Salesforce is down', trigger: { schedule: { flow: 'loyalty-sync-flow' } }, expect: { logHas: 'Failure RETRY_EXHAUSTED', handled: 'RETRY_EXHAUSTED' } },
    { label: 'Salesforce answers on the third try', case: 'Salesforce fails twice, then answers', trigger: { schedule: { flow: 'loyalty-sync-flow' } }, expect: { logHas: 'attempt 2 of 4.*attempt 3 of 4|Loyalty sync run done, 2 members' } },
    { label: 'One refused member is marked failed and the run goes on', case: 'Salesforce refuses one member', trigger: { schedule: { flow: 'loyalty-sync-flow' } }, expect: { logHas: 'Member 1002 refused by Salesforce[\\s\\S]*Loyalty sync run done' } },
    { label: 'An empty table is logged and the run ends', case: 'No members in the table', trigger: { schedule: { flow: 'loyalty-sync-flow' } }, expect: { logHas: 'No pending members' } },
  ],
})

// helpers for the backends below
const ep = (method, path, body, status = 200, more = {}) => ({ method, path, respond: { status, body }, ...more })
const answers = (...endpoints) => ({ systems: { http: endpoints } })
const calls = (c) => ({ systems: { calls: c } })
const fail = (type, description) => ({ fault: { type, description } })
const dbDown = { systems: { db: down } }
const get = (label, path) => ({ label, http: { method: 'GET', path } })
const run = (label, trigger, expect, failure) => ({ label, ...(failure && { case: failure }), trigger, expect })
const tick = (flow) => ({ schedule: { flow } })

// SAP
withApi('p-e2e-sap', 'sap-order-api', [['post', '/orders', 'post-order'], ['get', '/orders/{orderId}', 'get-order-status']])
const sapOrder = { orderId: 'WEB-1001', customer: 'C-2001', items: [{ material: 'MAT-BOTTLE', qty: 2 }] }
const sapDownCall = fail('SAP:CONNECTIVITY', 'The SAP application server did not answer.')
const postOrder = call('POST', '/api/orders', { body: sapOrder })
const audit = (status) => ({ source: 'sap-document-listener', payload: { ALEAUD01: { IDOC: { E1STATE: { STAPA1: 'WEB-1001', STATUS: status } } } } })
Object.assign(PROJECT['p-e2e-sap'], {
  scenario: {
    systems: { objectStore: { Order_Status_Store: { 'WEB-0999': 'POSTED' } } },
    properties: {
      'sap.applicationServerHost': 'sap.brightmart.example',
      'sap.username': 'MULE_RFC',
      'secure::sap.password': 'changeme',
      'sap.gatewayHost': 'sap.brightmart.example',
      'sap.programId': 'MULE_ALEAUD',
    },
  },
  cases: [
    { label: 'SAP is down', patch: calls({ 'sap-send-idoc': sapDownCall }) },
    { label: 'SAP is slow on every try', patch: calls({ 'sap-send-idoc': fail('SAP:TIMEOUT', 'SAP did not answer in time.') }) },
    { label: 'SAP fails twice, then answers', patch: calls({ 'sap-send-idoc': [sapDownCall, sapDownCall, {}] }) },
  ],
  requests: [
    { label: 'Send order WEB-1001', http: { method: 'POST', path: '/api/orders', body: sapOrder } },
    get('Status of a posted order', '/api/orders/WEB-0999'),
    { label: 'Send an order without items', http: { method: 'POST', path: '/api/orders', body: { ...sapOrder, items: [] } } },
    { label: 'SAP reports WEB-1001 as not posted (51)', trigger: audit('51') },
  ],
  runs: [
    run('An order is accepted', postOrder, { status: 202, bodyHas: 'WEB-1001.*ACCEPTED', logHas: 'ORDERS05 sent for WEB-1001' }),
    run('The status of a posted order', call('GET', '/api/orders/WEB-0999'), { status: 200, bodyHas: 'POSTED' }),
    run('An order without a status answers 404', call('GET', '/api/orders/WEB-5555'), { status: 404, handled: 'OS:KEY_NOT_FOUND' }),
    run('An order without items answers 400', call('POST', '/api/orders', { body: { ...sapOrder, items: [] } }), { status: 400, bodyHas: 'not valid' }),
    run('The audit IDoc 51 is logged', audit('51'), { logHas: 'Order WEB-1001 not posted by SAP, status 51' }),
    run('SAP down answers 503', postOrder, { status: 503, bodyHas: 'SAP is not available', handled: 'RETRY_EXHAUSTED' }, 'SAP is down'),
    run('A slow SAP ends in 503 after the retries', postOrder, { status: 503, logHas: 'attempt 4 of 4. SAP:TIMEOUT' }, 'SAP is slow on every try'),
    run('The third try succeeds', postOrder, { status: 202, logHas: 'attempt 2 of 4' }, 'SAP fails twice, then answers'),
  ],
})

// Workday
withApi('p-e2e-workday', 'badge-sync-api', [['get', '/sync/status', 'get-sync-status'], ['post', '/sync/replay', 'post-sync-replay']])
const REPORT = '/ccx/service/customreport2/{tenant}/{owner}/{report}'
const worker = (id, name, email, location) => ({ Employee_ID: id, Worker: name, Email: email, Location: location, Job_Profile: 'Store Associate', Hire_Date: '2026-03-01' })
const workers = (...list) => ep('GET', REPORT, { Report_Entry: list })
const badgeRun = tick('badge-sync-flow')
Object.assign(PROJECT['p-e2e-workday'], {
  scenario: {
    systems: {
      db: { tables: { badge_holders: { key: 'employee_id', rows: [{ employee_id: 'E100', full_name: 'Maria Lopez', email: 'maria.lopez@brightmart.example', site_code: 'S101', job_title: 'Cashier', badge_status: 'ACTIVE', valid_from: '2025-01-06' }] } } },
      http: [workers(worker('E100', 'Maria Lopez', 'Maria.Lopez@brightmart.example', 'Pier 01 store'), worker('E101', 'Tom Becker', 'tom.becker@brightmart.example', 'Dock 01 warehouse'))],
    },
    properties: { 'workday.host': 'wd.brightmart.example', 'workday.username': 'badge_isu', 'secure::workday.password': 'changeme', 'db.host': 'badge-db.brightmart.example', 'db.database': 'badges', 'db.user': 'badge_svc', 'secure::db.password': 'changeme' },
  },
  cases: [
    { label: 'Workday is down', patch: answers({ method: 'GET', path: REPORT, respond: { fault: 'CONNECTIVITY' } }) },
    { label: 'Workday is slow', patch: answers(ep('GET', REPORT, {}, 200, { latencyMs: 45000 })) },
    { label: 'Workday refuses the credentials', patch: answers(ep('GET', REPORT, { error: 'invalid credentials' }, 401)) },
    { label: 'A worker has no email', patch: answers(workers(worker('E102', 'Aiko Tanaka', null, 'Pier 02 store'))) },
    { label: 'The badge database is down', patch: dbDown },
  ],
  requests: [
    { label: 'Run the badge sync now', trigger: badgeRun },
    { label: 'Replay the rejected workers', http: { method: 'POST', path: '/api/sync/replay' } },
  ],
  runs: [
    run('The sync writes the changed workers', badgeRun, { logHas: 'Badge sync finished' }),
    run('Nothing to replay answers 404', call('POST', '/api/sync/replay'), { status: 404, bodyHas: 'No rejected workers', handled: 'APP:NOTHING_TO_REPLAY' }),
    run('Workday down is caught', badgeRun, { handled: 'HTTP:CONNECTIVITY', logHas: 'Failure CONNECTIVITY' }, 'Workday is down'),
    run('A slow Workday is a timeout', badgeRun, { handled: 'HTTP:TIMEOUT', logHas: 'Failure TIMEOUT' }, 'Workday is slow'),
    run('Refused credentials are caught', badgeRun, { handled: 'HTTP:UNAUTHORIZED' }, 'Workday refuses the credentials'),
    run('A worker without email is rejected', badgeRun, { logHas: 'Worker E102 rejected[\\s\\S]*Badge sync finished' }, 'A worker has no email'),
    run('The database down is caught', badgeRun, { handled: 'DB:CONNECTIVITY' }, 'The badge database is down'),
  ],
})

// ServiceNow
withApi('p-e2e-servicenow', 'incident-api', [['post', '/incidents', 'post-incident'], ['get', '/incidents/{number}', 'get-incident']])
const TABLE = '/api/now/table/incident'
const incident = { sys_id: 'a1b2c3', number: 'INC0010001', state: '2' }
const alert = { store: 'S101', device: 'POS-3', problem: 'offline' }
const postAlert = call('POST', '/api/incidents', { body: alert })
const retryMessage = { message: { kind: 'mq', destination: '${mq.retryQueue}', payload: alert } }
Object.assign(PROJECT['p-e2e-servicenow'], {
  scenario: {
    systems: {
      http: [ep('GET', TABLE, { result: [] }), ep('POST', TABLE, { result: incident }, 201), ep('PATCH', `${TABLE}/{sysId}`, { result: incident })],
      calls: { 'mq-consume': { payload: alert } },
    },
    properties: { 'snow.instance': 'https://brightmart.service-now.com', 'snow.username': 'mule_integration', 'secure::snow.password': 'changeme', 'mq.url': 'https://mq.brightmart.example', 'secure::mq.clientId': 'client', 'secure::mq.clientSecret': 'changeme' },
  },
  cases: [
    { label: 'An open incident already exists', patch: answers(ep('GET', TABLE, { result: [incident] })) },
    { label: 'ServiceNow answers 429', patch: answers(ep('GET', TABLE, { error: 'too many requests' }, 429)) },
    { label: 'ServiceNow is down', patch: answers({ method: 'GET', path: TABLE, respond: { fault: 'CONNECTIVITY' } }) },
    { label: 'ServiceNow refuses the user', patch: answers(ep('GET', TABLE, { error: 'not authorized' }, 401)) },
  ],
  requests: [
    { label: 'Send a store alert', http: { method: 'POST', path: '/api/incidents', body: alert } },
    get('Read incident INC0010001', '/api/incidents/INC0010001'),
    { label: 'Send an alert without a device', http: { method: 'POST', path: '/api/incidents', body: { store: 'S101', problem: 'offline' } } },
    { label: 'A message arrives on the retry queue', trigger: retryMessage },
  ],
  runs: [
    run('A new alert creates an incident', postAlert, { status: 201, bodyHas: 'INC0010001', logHas: 'Alert S101:POS-3:OFFLINE handled' }),
    run('A repeated alert adds a work note', postAlert, { status: 201, logHas: 'Alert S101:POS-3:OFFLINE handled' }, 'An open incident already exists'),
    run('The incident is read', call('GET', '/api/incidents/INC0010001'), { status: 200, bodyHas: 'INC0010001' }, 'An open incident already exists'),
    run('An unknown incident answers 404', call('GET', '/api/incidents/INC9999999'), { status: 404, bodyHas: 'Incident not found' }),
    run('An alert without a device answers 400', call('POST', '/api/incidents', { body: { store: 'S101', problem: 'offline' } }), { status: 400, handled: 'APP:BAD_REQUEST' }),
    run('A throttled alert is queued', postAlert, { status: 202, bodyHas: 'kept for a retry', handled: 'HTTP:TOO_MANY_REQUESTS' }, 'ServiceNow answers 429'),
    run('ServiceNow down on a lookup answers 503', call('GET', '/api/incidents/INC0010001'), { status: 503, bodyHas: 'not available' }, 'ServiceNow is down'),
    run('A retry that fails goes back to the broker', retryMessage, { handled: 'On Error Propagate', logHas: 'Failure CONNECTIVITY' }, 'ServiceNow is down'),
    run('A refused user answers 401', postAlert, { status: 401, handled: 'HTTP:UNAUTHORIZED' }, 'ServiceNow refuses the user'),
  ],
})

// Dynamics 365
withApi('p-e2e-dynamics', 'customer-api', [['put', '/customers/{customerNo}', 'put-customer'], ['get', '/rejects', 'get-rejects']])
const CONTACT = '/api/data/v9.2/{contact}'
const customer = { firstName: 'Maria', lastName: 'Lopez', email: 'maria.lopez@brightmart.example', phone: '+34 600 000 001' }
const putCustomer = call('PUT', '/api/customers/C-1001', { body: customer })
const contact = (status, extra) => answers(ep('PATCH', CONTACT, status === 204 ? null : { error: { message: 'Dataverse error' } }, status, extra))
Object.assign(PROJECT['p-e2e-dynamics'], {
  scenario: {
    systems: { http: [ep('PATCH', CONTACT, null, 204)] },
    properties: { 'azure.clientId': 'app-client', 'azure.tenantId': 'brightmart-tenant', 'secure::azure.clientSecret': 'changeme' },
  },
  cases: [
    { label: 'Dataverse refuses the record', patch: contact(400) },
    { label: 'Dataverse answers 503', patch: contact(503) },
    { label: 'Dataverse is slow', patch: contact(204, { latencyMs: 45000 }) },
    { label: 'The token is refused', patch: contact(401) },
  ],
  requests: [
    { label: 'Upsert customer C-1001', http: { method: 'PUT', path: '/api/customers/C-1001', body: customer } },
    { label: 'Upsert a customer without an email', http: { method: 'PUT', path: '/api/customers/C-1002', body: { lastName: 'Becker' } } },
  ],
  runs: [
    run('A customer is upserted', putCustomer, { status: 200, bodyHas: 'C-1001.*SYNCED', logHas: 'Customer C-1001 upserted' }),
    run('A customer without an email answers 400', call('PUT', '/api/customers/C-1002', { body: { lastName: 'Becker' } }), { status: 400, handled: 'APP:BAD_REQUEST' }),
    run('A refused record is kept', putCustomer, { status: 400, bodyHas: 'reject store', logHas: 'Dataverse refused C-1001' }, 'Dataverse refuses the record'),
    run('Dataverse down answers 503', putCustomer, { status: 503, handled: 'HTTP:SERVICE_UNAVAILABLE' }, 'Dataverse answers 503'),
    run('A slow Dataverse answers 504', putCustomer, { status: 504, handled: 'HTTP:TIMEOUT' }, 'Dataverse is slow'),
    run('A refused token answers 401', putCustomer, { status: 401, handled: 'HTTP:UNAUTHORIZED' }, 'The token is refused'),
  ],
})

// Shopify: the signature below is the HMAC SHA256 of this exact body with the secret of the scenario
withApi('p-e2e-shopify', 'stock-api', [['put', '/stock/{sku}', 'put-stock']])
const GRAPHQL = '/admin/api/{version}/graphql.json'
const shopOrder = { id: 5001, name: '#1042', email: 'maria.lopez@brightmart.example', total_price: '37.80', currency: 'EUR', line_items: [{ sku: 'BM-BOTTLE', quantity: 2, price: '18.90' }] }
const webhook = (signature) => ({ method: 'POST', path: '/api/webhooks/orders', headers: { 'x-shopify-hmac-sha256': signature }, body: shopOrder })
const SIGNATURE = 'TNX7GEM4R29dsUrcfjXx2tJisbG5UdOnB+xLdJyrKDw='
const item = { inventoryItems: { edges: [{ node: { id: 'gid://shopify/InventoryItem/77' } }] }, inventorySetQuantities: { userErrors: [] } }
const graph = (data) => ep('POST', GRAPHQL, { data })
const throttled = { status: 429, body: { errors: 'Throttled' } }
const putStock = call('PUT', '/api/stock/BM-BOTTLE', { body: { available: 25 } })
Object.assign(PROJECT['p-e2e-shopify'], {
  scenario: {
    systems: { http: [graph(item)] },
    properties: { 'shopify.shop': 'brightmart.myshopify.com', 'secure::shopify.accessToken': 'changeme', 'secure::shopify.apiSecret': 'brightmart-webhook-secret', 'mq.url': 'https://mq.brightmart.example', 'secure::mq.clientId': 'client', 'secure::mq.clientSecret': 'changeme' },
  },
  cases: [
    { label: 'Shopify does not know the sku', patch: answers(graph({ inventoryItems: { edges: [] } })) },
    { label: 'Shopify refuses the quantity', patch: answers(graph({ ...item, inventorySetQuantities: { userErrors: [{ message: 'Quantity is too high' }] } })) },
    { label: 'Shopify throttles twice, then answers', patch: answers({ method: 'POST', path: GRAPHQL, responses: [throttled, throttled, { status: 200, body: { data: item } }] }) },
    { label: 'Shopify is slow', patch: answers(ep('POST', GRAPHQL, {}, 200, { latencyMs: 25000 })) },
    { label: 'The order queue is down', patch: { systems: { queues: { 'oms-orders': { fault: true } } } } },
  ],
  requests: [
    { label: 'Order webhook with a good signature', http: webhook(SIGNATURE) },
    { label: 'Order webhook with a wrong signature', http: webhook('not-the-signature') },
    { label: 'Set the stock of BM-BOTTLE', http: { method: 'PUT', path: '/api/stock/BM-BOTTLE', body: { available: 25 } } },
    { label: 'Set a negative stock', http: { method: 'PUT', path: '/api/stock/BM-BOTTLE', body: { available: -1 } } },
  ],
  runs: [
    run('A signed webhook is accepted', { http: webhook(SIGNATURE) }, { status: 200, bodyHas: 'accepted' }),
    run('A wrong signature answers 401', { http: webhook('not-the-signature') }, { status: 401, handled: 'APP:INVALID_SIGNATURE' }),
    run('The stock is set', putStock, { status: 200, bodyHas: 'BM-BOTTLE.*25' }),
    run('A negative stock answers 400', call('PUT', '/api/stock/BM-BOTTLE', { body: { available: -1 } }), { status: 400, handled: 'APP:BAD_REQUEST' }),
    run('An unknown sku answers 404', putStock, { status: 404, bodyHas: 'Unknown sku' }, 'Shopify does not know the sku'),
    run('A refused quantity answers 400', putStock, { status: 400, handled: 'APP:BAD_REQUEST' }, 'Shopify refuses the quantity'),
    run('Throttling is retried', putStock, { status: 200, logHas: 'attempt 2 of 6' }, 'Shopify throttles twice, then answers'),
    run('A slow Shopify ends in 503 after the retries', putStock, { status: 503, handled: 'RETRY_EXHAUSTED' }, 'Shopify is slow'),
    run('A queue that is down answers 503', { http: webhook(SIGNATURE) }, { status: 503, handled: 'ANYPOINT-MQ:CONNECTIVITY' }, 'The order queue is down'),
  ],
})

// Epic
withApi('p-e2e-epic', 'roster-api', [['get', '/patients/{mrn}', 'get-patient'], ['post', '/sync', 'post-sync']])
const patient = { entry: [{ resource: { id: 'eP1', name: [{ family: 'Lopez', given: ['Maria'] }], birthDate: '1961-04-12', gender: 'female' } }] }
const observations = { entry: [{ resource: { code: { coding: [{ code: '8867-4' }] }, effectiveDateTime: '2026-11-12T08:00:00Z', valueQuantity: { value: 72 } } }], link: [] }
const rosterRun = tick('roster-sync-flow')
const patientAnswer = (body, status = 200, more) => answers(ep('GET', '/fhir/Patient', body, status, more))
Object.assign(PROJECT['p-e2e-epic'], {
  scenario: {
    systems: {
      db: {
        tables: {
          care_enrollments: { key: 'mrn', rows: [{ mrn: 'MRN1001', status: 'ENROLLED', note: null }] },
          care_patients: { key: 'mrn', rows: [{ mrn: 'MRN0999', epic_id: 'eP0', family_name: 'Becker', given_name: 'Tom', birth_date: '1955-09-30', sex: 'M', vital_signs: 4, last_heart_rate: 66, synced_at: '2026-11-12T10:00:00Z' }] },
        },
      },
      http: [ep('POST', '/oauth2/token', { access_token: 'token-123' }), ep('GET', '/fhir/Patient', patient), ep('GET', '/fhir/Observation', observations)],
    },
    properties: { 'epic.tokenUrl': 'https://epic.brightmart.example/oauth2/token', 'epic.fhirBase': 'https://epic.brightmart.example/fhir', 'db.host': 'care-db.brightmart.example', 'db.database': 'care', 'db.user': 'care_svc', 'secure::db.password': 'changeme' },
  },
  cases: [
    { label: 'Epic does not know the MRN', patch: patientAnswer({ entry: [] }) },
    { label: 'Epic answers 503 for the patient', patch: patientAnswer({ message: 'unavailable' }, 503) },
    { label: 'Epic refuses the token', patch: answers(ep('POST', '/oauth2/token', { error: 'invalid_client' }, 401)) },
    { label: 'Epic is slow to give the token', patch: answers(ep('POST', '/oauth2/token', {}, 200, { latencyMs: 45000 })) },
    { label: 'The care database is down', patch: dbDown },
  ],
  requests: [
    { label: 'Run the roster sync', http: { method: 'POST', path: '/api/sync' } },
    get('Read patient MRN0999', '/api/patients/MRN0999'),
    get('Read an unknown patient', '/api/patients/MRN5555'),
    get('Read a bad MRN', '/api/patients/x'),
  ],
  runs: [
    run('The sync handles the enrolled patient', call('POST', '/api/sync'), { status: 202, bodyHas: 'DONE', logHas: 'Roster sync finished' }),
    run('A patient of the roster is read', call('GET', '/api/patients/MRN0999'), { status: 200, bodyHas: 'Becker' }),
    run('An unknown patient answers 404', call('GET', '/api/patients/MRN5555'), { status: 404, handled: 'APP:NOT_FOUND' }),
    run('A bad MRN answers 400', call('GET', '/api/patients/x'), { status: 400, handled: 'APP:BAD_REQUEST' }),
    run('An MRN Epic does not know is marked and the run goes on', rosterRun, { logHas: 'MRN MRN1001 not found in Epic[\\s\\S]*Roster sync finished', handled: 'APP:NOT_FOUND' }, 'Epic does not know the MRN'),
    run('A failing patient does not stop the run', rosterRun, { logHas: 'Failure SERVICE_UNAVAILABLE[\\s\\S]*Roster sync finished' }, 'Epic answers 503 for the patient'),
    run('A refused token answers 401', call('POST', '/api/sync'), { status: 401, handled: 'HTTP:UNAUTHORIZED' }, 'Epic refuses the token'),
    run('A slow Epic answers 504', call('POST', '/api/sync'), { status: 504, handled: 'HTTP:TIMEOUT' }, 'Epic is slow to give the token'),
    run('The database down answers 503', call('GET', '/api/patients/MRN0999'), { status: 503, handled: 'DB:CONNECTIVITY' }, 'The care database is down'),
  ],
})

// HL7: the simulator has no MLLP, so the runs use the two operations of the API
withApi('p-e2e-hl7', 'adt-api', [['get', '/status', 'get-status'], ['get', '/messages/{controlId}', 'get-message']])
const parkedStore = (id) => ({ systems: { objectStore: { 'error-store': { [id]: 'MSH|^~\\&|EPIC|BRIGHTMART' } } } })
const message = (id) => call('GET', `/api/messages/${id}`)
Object.assign(PROJECT['p-e2e-hl7'], {
  scenario: {
    systems: { objectStore: { 'delivered-ids': { MSG00001: true }, 'error-store': { MSG00002: 'MSH|^~\\&|EPIC|BRIGHTMART' } } },
    properties: { 'mllp.tls.keystore': 'tls/mllp.p12', 'secure::mllp.tls.keystorePassword': 'changeme', 'lis.host': 'lis.brightmart.example' },
  },
  cases: [
    { label: 'The LIS rejected message MSG00003', patch: parkedStore('MSG00003') },
    { label: 'The LIS was down for message MSG00004', patch: parkedStore('MSG00004') },
    { label: 'The standby LIS is configured', patch: { properties: { 'lis.host': 'lis-standby.brightmart.example' } } },
  ],
  requests: [get('Status of the interface', '/api/status'), get('A delivered message', '/api/messages/MSG00001'), get('A parked message', '/api/messages/MSG00002'), get('An unknown control ID', '/api/messages/MSG09999')],
  runs: [
    run('A delivered message is found', message('MSG00001'), { status: 200, bodyHas: 'DELIVERED' }),
    run('A parked message is found', message('MSG00002'), { status: 200, bodyHas: 'PARKED' }),
    run('An unknown control ID answers 404', message('MSG09999'), { status: 404, bodyHas: 'Unknown control ID', handled: 'APP:NOT_FOUND' }),
    run('A rejected message shows as parked', message('MSG00003'), { status: 200, bodyHas: 'PARKED' }, 'The LIS rejected message MSG00003'),
    run('A message the LIS never got shows as parked', message('MSG00004'), { status: 200, bodyHas: 'PARKED' }, 'The LIS was down for message MSG00004'),
    run('The status names the standby LIS', call('GET', '/api/status'), { status: 200, bodyHas: 'lis-standby' }, 'The standby LIS is configured'),
  ],
})

// AWS
withApi('p-e2e-aws', 'pod-api', [['post', '/pods', 'post-pod'], ['get', '/pods/{shipment}', 'get-pod']])
const pod = { shipment: 'SHP-7001', order: 'ORD-5001', deliveredAt: '2026-11-13T09:30:00Z', signedBy: 'M. Lopez' }
const postPod = call('POST', '/api/pods', { body: pod })
const s3Down = fail('S3:CONNECTIVITY', 'Amazon S3 did not answer.')
const podEvent = (order) => ({ message: { kind: 'sqs', destination: '${sqs.queueUrl}', payload: JSON.stringify({ type: 'PodReceived', shipment: 'SHP-7001', order, s3Key: 'pod/2026/11/13/SHP-7001.json' }) } })
Object.assign(PROJECT['p-e2e-aws'], {
  scenario: {
    systems: {
      db: { tables: { orders: { key: 'order_id', rows: [{ order_id: 'ORD-5001', shipment_id: 'SHP-7001', status: 'SHIPPED', pod_key: null }, { order_id: 'ORD-4999', shipment_id: 'SHP-6999', status: 'DELIVERED', pod_key: 'pod/2026/11/12/SHP-6999.json' }] } } },
      calls: { 's3-get': { payload: { shipment: 'SHP-6999', order: 'ORD-4999', signedBy: 'T. Becker' } } },
    },
    properties: { 'aws.accessKeyId': 'AKIAEXAMPLE', 'secure::aws.secretAccessKey': 'changeme', 'db.host': 'orders-db.brightmart.example', 'db.database': 'orders', 'db.user': 'pod_svc', 'secure::db.password': 'changeme' },
  },
  cases: [
    { label: 'S3 is down', patch: calls({ 's3-put': s3Down }) },
    { label: 'S3 fails twice, then answers', patch: calls({ 's3-put': [s3Down, s3Down, {}] }) },
    { label: 'S3 refuses access', patch: calls({ 's3-get': fail('S3:FORBIDDEN', 'Access Denied') }) },
    { label: 'The order database is down', patch: dbDown },
  ],
  requests: [
    { label: 'Upload a proof of delivery', http: { method: 'POST', path: '/api/pods', body: pod } },
    get('Read the POD of SHP-6999', '/api/pods/SHP-6999'),
    get('Read a shipment without a POD', '/api/pods/SHP-0000'),
    { label: 'The event of ORD-5001 arrives', trigger: podEvent('ORD-5001') },
  ],
  runs: [
    run('A POD is accepted', postPod, { status: 202, bodyHas: 'pod/2026/11/13/SHP-7001.json' }),
    run('The POD is read back', call('GET', '/api/pods/SHP-6999'), { status: 200, bodyHas: 'T. Becker' }),
    run('A shipment without a POD answers 404', call('GET', '/api/pods/SHP-0000'), { status: 404, handled: 'APP:NOT_FOUND' }),
    run('A POD without an order answers 400', call('POST', '/api/pods', { body: { shipment: 'SHP-7001' } }), { status: 400, handled: 'APP:BAD_REQUEST' }),
    run('The event marks the order delivered', podEvent('ORD-5001'), { logHas: 'POD of order ORD-5001 stored' }),
    run('An unknown order is not acknowledged', podEvent('ORD-0000'), { handled: 'APP:ORDER_NOT_FOUND', logHas: 'Failure ORDER_NOT_FOUND' }),
    run('S3 down answers 503', postPod, { status: 503, handled: 'RETRY_EXHAUSTED' }, 'S3 is down'),
    run('The third upload succeeds', postPod, { status: 202, logHas: 'attempt 2 of 4' }, 'S3 fails twice, then answers'),
    run('Access denied answers 403', call('GET', '/api/pods/SHP-6999'), { status: 403, handled: 'S3:FORBIDDEN' }, 'S3 refuses access'),
    run('The database down answers 503', call('GET', '/api/pods/SHP-6999'), { status: 503, handled: 'DB:CONNECTIVITY' }, 'The order database is down'),
  ],
})

// Snowflake: the simulator does not run the Snowflake script, so the failures shown are those of SQL Server
withApi('p-e2e-snowflake', 'sales-load-api', [['post', '/loads', 'post-load'], ['get', '/loads/{date}', 'get-load']])
const nightly = tick('daily-sales-flow')
const postLoad = call('POST', '/api/loads', { body: { date: '2026-11-12' } })
const sale = (order_id, total) => ({ order_id, customer_id: 'C-1001', status: 'PAID', total, created_at: '2026-11-12T14:05:00Z' })
const ordersTable = (rows) => ({ key: 'order_id', rows })
Object.assign(PROJECT['p-e2e-snowflake'], {
  scenario: {
    systems: {
      db: { tables: { orders: ordersTable([sale('ORD-5001', 37.8), sale('ORD-5002', 120)]), load_log: { rows: [{ business_date: '2026-11-11', rows_loaded: 42, status: 'LOADED', loaded_at: '2026-11-12T02:31:00Z' }] } } },
    },
    properties: { 'db.host': 'orders-db.brightmart.example', 'db.database': 'orders', 'db.user': 'load_svc', 'secure::db.password': 'changeme', 'snowflake.account': 'brightmart-eu', 'snowflake.user': 'LOADER_SVC', 'secure::snowflake.privateKey': 'changeme' },
  },
  cases: [
    { label: 'The order database is down', patch: dbDown },
    { label: 'The extract statement fails', patch: { systems: { db: { failWhen: [{ match: 'FROM dbo.orders', fault: 'QUERY_EXECUTION', description: 'The query ran past its timeout.' }] } } } },
    { label: 'No orders on that day', patch: { systems: { db: { tables: { orders: ordersTable([]) } } } } },
  ],
  requests: [
    { label: 'Run the nightly load', trigger: nightly },
    { label: 'Load 2026-11-12 again', http: { method: 'POST', path: '/api/loads', body: { date: '2026-11-12' } } },
    get('The load of 2026-11-11', '/api/loads/2026-11-11'),
    { label: 'Send a bad date', http: { method: 'POST', path: '/api/loads', body: { date: 'yesterday' } } },
  ],
  runs: [
    run('The nightly load runs', nightly, { logHas: 'Sales load for 2026-11-12 started' }),
    run('A date is loaded again', postLoad, { status: 202, bodyHas: 'LOADED' }),
    run('A load is read', call('GET', '/api/loads/2026-11-11'), { status: 200, bodyHas: '42' }),
    run('A date without a load answers 404', call('GET', '/api/loads/2026-01-01'), { status: 404, handled: 'APP:NOT_FOUND' }),
    run('A bad date answers 400', call('POST', '/api/loads', { body: { date: 'yesterday' } }), { status: 400, handled: 'APP:BAD_REQUEST' }),
    run('The database down answers 503', postLoad, { status: 503, handled: 'DB:CONNECTIVITY' }, 'The order database is down'),
    run('A failed statement answers 504', postLoad, { status: 504, handled: 'DB:QUERY_EXECUTION' }, 'The extract statement fails'),
    run('An empty day is skipped', postLoad, { status: 202, bodyHas: 'EMPTY', logHas: 'No orders on 2026-11-12, load skipped' }, 'No orders on that day'),
  ],
})
