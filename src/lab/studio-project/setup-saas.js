// Project tasks of the SaaS and enterprise-system setup labs (see ../studio-project.js).
import { chk } from './kit.js'

const r = String.raw
const URI = (p) => `http://www.mulesoft.org/schema/mule/${{ ee: 'ee/core' }[p] ?? p}`
const XSD = (p) => ({ ee: 'ee/core/current/mule-ee.xsd' }[p] ?? `${p}/current/mule-${p}.xsd`)
// a Mule file: the header with the name spaces it uses; "§{" stands for "${" so that the template strings stay plain
const mule = (uses, body) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<mule xmlns="http://www.mulesoft.org/schema/mule/core"
      xmlns:doc="http://www.mulesoft.org/schema/mule/documentation"
      ${uses.map((p) => `xmlns:${p}="${URI(p)}"`).join('\n      ')}
      xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
      xsi:schemaLocation="http://www.mulesoft.org/schema/mule/core http://www.mulesoft.org/schema/mule/core/current/mule.xsd
        ${uses.map((p) => `${URI(p)} http://www.mulesoft.org/schema/mule/${XSD(p)}`).join('\n        ')}">
${body}
</mule>
`.replaceAll('§{', '${')
const L = (level, expr) => `<logger level="${level}" message="#['[' ++ correlationId ++ '] ' ++ ${expr}]" />`
const props = '<configuration-properties file="config.yaml" />'
const secure =
  '<secure-properties:config name="Secure_Properties" file="secure-config.yaml" key="§{app.key}"><secure-properties:encrypt algorithm="Blowfish" /></secure-properties:config>'
const dw = (body, out = 'application/json') =>
  `<ee:transform><ee:message><ee:set-payload><![CDATA[%dw 2.0
output ${out}
---
${body}]]></ee:set-payload></ee:message></ee:transform>`
// Studio reads a Mule file only when it holds a flow, so the global file keeps one small sub-flow
const startup = (what) => `<sub-flow name="log-startup">
    ${L('INFO', `'${what} started, correlation id and properties loaded'`)}
  </sub-flow>`
const retries = (prefix) => `maxRetries="§{${prefix}.retryCount}" millisBetweenRetries="§{${prefix}.retryWaitMs}"`
const R = 'src/main/mule/'
const CFG = 'src/main/resources/config.yaml'

// ---------------------------------------------------------------------------------------------------------------------
// p-sf-setup: Salesforce loyalty sync
const sfGlobal = mule(
  ['ee', 'http', 'os', 'salesforce', 'secure-properties'],
  `  ${props}
  ${secure}
  <configuration defaultErrorHandler-ref="Global_Error_Handler" />
  <os:object-store name="Loyalty_Store" persistent="true" />

  <salesforce:sfdc-config name="Salesforce_Config">
    <salesforce:jwt-connection consumerKey="§{salesforce.consumerKey}" keyStore="§{salesforce.keyStore}"
        storePassword="§{secure::salesforce.keyStorePassword}" principal="§{salesforce.principal}"
        audienceUrl="§{salesforce.audienceUrl}" tokenEndpoint="§{salesforce.url}/services/oauth2/token">
      <reconnection><reconnect frequency="§{salesforce.retryWaitMs}" count="§{salesforce.retryCount}" /></reconnection>
    </salesforce:jwt-connection>
  </salesforce:sfdc-config>
  <http:request-config name="Loyalty_API_Config" responseTimeout="§{loyalty.timeoutMs}">
    <http:request-connection host="§{loyalty.host}" port="443" protocol="HTTPS" />
  </http:request-config>
  ${startup('loyalty sync')}`,
)
const sfSync = mule(
  ['ee', 'os', 'salesforce'],
  `  <flow name="loyalty-customer-sync">
    <scheduler><scheduling-strategy><fixed-frequency frequency="§{sync.frequencyMs}" /></scheduling-strategy></scheduler>
    ${L('INFO', "'loyalty sync started'")}
    <set-variable variableName="runStart" value="#[now()]" />
    <os:retrieve key="lastRun" objectStore="Loyalty_Store" target="lastRun">
      <os:default-value>#["1970-01-01T00:00:00Z"]</os:default-value>
    </os:retrieve>
    <flow-ref name="get-changed-members" />
    <flow-ref name="map-members-to-accounts" />
    <try>
      <salesforce:upsert config-ref="Salesforce_Config" objectType="Account" externalIdFieldName="Brightmart_Customer_Id__c" />
      <flow-ref name="log-upsert-result" />
      <error-handler>
        <on-error-propagate type="ANY">
          ${L('ERROR', "'Loyalty sync failed: ' ++ (error.description default '')")}
        </on-error-propagate>
      </error-handler>
    </try>
    <os:store key="lastRun" objectStore="Loyalty_Store"><os:value>#[vars.runStart]</os:value></os:store>
  </flow>

  <flow name="sf-connection-test">
    <scheduler><scheduling-strategy><fixed-frequency frequency="§{sync.testFrequencyMs}" /></scheduling-strategy></scheduler>
    <salesforce:query config-ref="Salesforce_Config">
      <salesforce:salesforce-query>SELECT Id FROM Account LIMIT 1</salesforce:salesforce-query>
    </salesforce:query>
    ${L('INFO', "'Test Connection: connection is valid'")}
  </flow>`,
)
const sfCommon = mule(
  ['ee', 'http'],
  `  <sub-flow name="get-changed-members">
    <until-successful ${retries('loyalty')}>
      <http:request config-ref="Loyalty_API_Config" method="GET" path="/members">
        <http:query-params>#[{ changedSince: vars.lastRun }]</http:query-params>
      </http:request>
    </until-successful>
  </sub-flow>

  <sub-flow name="map-members-to-accounts">
    <set-variable variableName="noId" value="#[payload filter (m) -> isEmpty(m.customerId)]" />
    <choice>
      <when expression="#[sizeOf(vars.noId) > 0]">
        ${L('WARN', "sizeOf(vars.noId) ++ ' members without customerId skipped'")}
      </when>
    </choice>
    ${dw(`(payload filter (m) -> not isEmpty(m.customerId)) map (m) -> {
  Name: m.name,
  Brightmart_Customer_Id__c: m.customerId,
  Loyalty_Tier__c: upper(m.tier default "BRONZE")
}`, 'application/java')}
  </sub-flow>

  <sub-flow name="log-upsert-result">
    <set-variable variableName="items" value="#[payload.items default []]" />
    <foreach collection="#[vars.items]">
      <choice>
        <when expression="#[payload.successful == false]">
          ${L('WARN', "'Account not saved: ' ++ write(payload.errors, 'application/json')")}
        </when>
      </choice>
    </foreach>
    ${L('INFO', "'Accounts created: ' ++ sizeOf(vars.items filter ($.created == true)) ++ ', failed: ' ++ sizeOf(vars.items filter ($.successful == false))")}
  </sub-flow>`,
)
const sfErrors = mule(
  [],
  `  <error-handler name="Global_Error_Handler">
    <on-error-continue type="SALESFORCE:LIMIT_EXCEEDED">
      <flow-ref name="log-error" />
      ${L('WARN', "'Salesforce API limit reached, the members are taken again by the next run'")}
    </on-error-continue>
    <on-error-propagate type="MULE:RETRY_EXHAUSTED, HTTP:CONNECTIVITY, HTTP:TIMEOUT">
      <flow-ref name="log-error" />
      ${L('ERROR', "'Loyalty API not reachable'")}
    </on-error-propagate>
    <on-error-propagate type="SALESFORCE:CONNECTIVITY, SALESFORCE:TIMEOUT">
      <flow-ref name="log-error" />
      ${L('ERROR', "'Salesforce login or call failed'")}
    </on-error-propagate>
    <on-error-propagate type="ANY">
      <flow-ref name="log-error" />
    </on-error-propagate>
  </error-handler>

  <sub-flow name="log-error">
    ${L('ERROR', "'Error ' ++ (error.errorType.namespace default '') ++ ':' ++ (error.errorType.identifier default '') ++ ' in ' ++ (error.failingComponent default '')")}
  </sub-flow>`,
)
const sfYaml = `http:
  port: "8081"
sync:
  frequencyMs: 300000
  testFrequencyMs: 3600000
loyalty:
  host: "api.loyalty.brightmart.example"
  timeoutMs: 15000
  retryCount: 3
  retryWaitMs: 2000
salesforce:
  consumerKey: "3MVG9-brightmart-consumer-key"
  keyStore: "keystore/brightmart.jks"
  principal: "integration@brightmart.example"
  audienceUrl: "https://login.salesforce.com"
  url: "https://login.salesforce.com"
  retryCount: 3
  retryWaitMs: 5000
`
const sf = {
  brief:
    'Brightmart starts a loyalty program and the members must become Accounts in the Brightmart Salesforce org. The team wants a project with a global configuration file, a file with the sync flows, a file with the sub-flows both flows share, a file for the error handling and a properties file. Salesforce logs in with the OAuth JWT bearer flow and the keystore password is a secure property. Every 5 minutes the sync asks the loyalty API for the members changed since the last run, maps them to Accounts with the customer id and the loyalty tier and upserts them on the customer id in one call. The run time is kept between runs. A second flow proves the login with a small query. Plan for the loyalty API being down, a Salesforce limit, a member without a customer id, records Salesforce rejects, and a call that fails as a whole.',
  checks: [
    chk('Project files', 'global.xml holds the configuration: configuration-properties for config.yaml and a global error handler reference', { in: 'global.xml', has: r`<configuration-properties[^>]*config\.yaml.*<configuration[^>]*defaultErrorHandler-ref=|<configuration[^>]*defaultErrorHandler-ref=.*<configuration-properties[^>]*config\.yaml` }),
    chk('Project files', 'loyalty-sync.xml holds the flows loyalty-customer-sync and sf-connection-test', { in: 'loyalty-sync.xml', has: r`<flow\s+name="loyalty-customer-sync".*<flow\s+name="sf-connection-test"` }),
    chk('Project files', 'common.xml holds the sub-flows get-changed-members, map-members-to-accounts and log-upsert-result', { in: 'common.xml', has: r`<sub-flow\s+name="get-changed-members".*<sub-flow\s+name="map-members-to-accounts".*<sub-flow\s+name="log-upsert-result"` }),
    chk('Project files', 'error-handling.xml holds the global error handler Global_Error_Handler', { in: 'error-handling.xml', has: r`<error-handler\s+name="Global_Error_Handler"` }),
    chk('Global configuration', 'A Salesforce config with the JWT connection: consumer key, keystore and principal from properties, keystore password as a secure property', { in: 'global.xml', has: r`<salesforce:jwt-connection[^>]*\$\{salesforce\.consumerKey\}[^>]*\$\{secure::salesforce\.keyStorePassword\}|<salesforce:jwt-connection[^>]*\$\{secure::salesforce\.keyStorePassword\}[^>]*\$\{salesforce\.consumerKey\}` }),
    chk('Global configuration', 'A reconnection strategy on the Salesforce connection', { in: 'global.xml', has: r`<salesforce:jwt-connection.*<reconnection` }),
    chk('Global configuration', 'An HTTP request config for the loyalty API with the host from the property loyalty.host and a response timeout from a property', { in: 'global.xml', has: r`<http:request-config[^>]*responseTimeout="\$\{[^}]+\}".*\$\{loyalty\.host\}|<http:request-config.*\$\{loyalty\.host\}.*responseTimeout` }),
    chk('Flow loyalty-customer-sync', 'Flow loyalty-customer-sync starts with a scheduler that fires every 5 minutes (frequency from the property sync.frequencyMs)', { flow: 'loyalty-customer-sync', has: r`<scheduler>.*<fixed-frequency` }),
    chk('Flow loyalty-customer-sync', 'It reads the time of the last run from the Object Store and keeps the time of this run in a variable', { flow: 'loyalty-customer-sync', has: r`<os:retrieve.*<set-variable[^>]*now\(\)|<set-variable[^>]*now\(\).*<os:retrieve` }),
    chk('Flow loyalty-customer-sync', 'It calls the sub-flows get-changed-members and map-members-to-accounts with flow-ref', { flow: 'loyalty-customer-sync', has: r`<flow-ref\s+name="get-changed-members".*<flow-ref\s+name="map-members-to-accounts"` }),
    chk('Flow loyalty-customer-sync', 'One Salesforce upsert on Account with the external id field Brightmart_Customer_Id__c', { flow: 'loyalty-customer-sync', has: r`<salesforce:upsert[^>]*Account[^>]*Brightmart_Customer_Id__c|<salesforce:upsert[^>]*Brightmart_Customer_Id__c[^>]*Account` }),
    chk('Flow sf-connection-test', 'Flow sf-connection-test runs a Salesforce query and logs that the connection is valid', { flow: 'sf-connection-test', has: r`<salesforce:query.*<logger` }),
    chk('Sub-flows', 'Sub-flow get-changed-members calls GET /members on the loyalty API with the changed since time as a query parameter', { flow: 'get-changed-members', has: r`<http:request[^>]*GET[^>]*/members.*changedSince|<http:request[^>]*/members[^>]*GET.*changedSince` }),
    chk('Sub-flows', 'Sub-flow map-members-to-accounts has a DataWeave transform that builds Name, Brightmart_Customer_Id__c and Loyalty_Tier__c', { flow: 'map-members-to-accounts', has: r`<ee:transform.*Brightmart_Customer_Id__c.*Loyalty_Tier__c` }),
    chk('Sub-flows', 'Sub-flow log-upsert-result goes through the result items with foreach and logs how many Accounts were created and how many failed', { flow: 'log-upsert-result', has: r`<foreach.*<logger.*created.*failed|<foreach.*<logger.*failed.*created` }),
    chk('Failure scenarios', 'Loyalty API down: the call in get-changed-members runs in until-successful with the retries and the wait from properties', { flow: 'get-changed-members', has: r`<until-successful[^>]*maxRetries=[^>]*millisBetweenRetries=|<until-successful[^>]*millisBetweenRetries=[^>]*maxRetries=` }),
    chk('Failure scenarios', 'Loyalty API still down after the retries: the global handler logs it and propagates MULE:RETRY_EXHAUSTED, HTTP:CONNECTIVITY and HTTP:TIMEOUT', { in: 'error-handling.xml', has: r`<on-error-propagate[^>]*type="[^"]*RETRY_EXHAUSTED` }),
    chk('Failure scenarios', 'Salesforce API limit reached: an on-error-continue for SALESFORCE:LIMIT_EXCEEDED logs a warning and the run ends cleanly', { in: 'error-handling.xml', has: r`<on-error-continue[^>]*SALESFORCE:LIMIT_EXCEEDED.*<logger[^>]*WARN` }),
    chk('Failure scenarios', 'A member without customerId is skipped with a WARN log and does not reach Salesforce', { flow: 'map-members-to-accounts', has: r`<logger[^>]*WARN.*customerId|isEmpty\(m\.customerId\).*<logger[^>]*WARN|<logger[^>]*WARN.*isEmpty|isEmpty.*<logger[^>]*WARN` }),
    chk('Failure scenarios', 'A record Salesforce rejects (successful is false) is logged as WARN with its errors and the run goes on', { flow: 'log-upsert-result', has: r`successful\s*==\s*false.*<logger[^>]*WARN` }),
    chk('Failure scenarios', 'The upsert call fails as a whole: the flow logs it at ERROR and propagates the error so the alert on the error count fires', { flow: 'loyalty-customer-sync', has: r`<try>.*<salesforce:upsert.*<on-error-propagate.*<logger[^>]*ERROR` }),
    chk('Properties', 'config.yaml has the loyalty settings: host, timeoutMs, retryCount and retryWaitMs', { in: 'config.yaml', has: r`loyalty:.*host:.*timeoutMs:.*retryCount:.*retryWaitMs:` }),
    chk('Properties', 'config.yaml has the sync frequency (frequencyMs: 300000) and the Salesforce settings consumerKey, keyStore, principal and url', { in: 'config.yaml', has: r`frequencyMs:\s*300000.*salesforce:.*consumerKey:.*keyStore:.*principal:.*url:` }),
    chk('Properties', 'config.yaml has the Salesforce reconnection settings retryCount and retryWaitMs', { in: 'config.yaml', has: r`salesforce:.*retryCount:.*retryWaitMs:` }),
  ],
  fixedFiles: {
    [`${R}global.xml`]: sfGlobal,
    [`${R}loyalty-sync.xml`]: sfSync,
    [`${R}common.xml`]: sfCommon,
    [`${R}error-handling.xml`]: sfErrors,
    [CFG]: sfYaml,
  },
}

// ---------------------------------------------------------------------------------------------------------------------
// p-sap-setup: orders to SAP, invoices back as IDocs
const sapGlobal = mule(
  ['ee', 'http', 'sap', 'secure-properties'],
  `  ${props}
  ${secure}
  <configuration defaultErrorHandler-ref="Global_Error_Handler" />

  <http:listener-config name="HTTP_Listener_config">
    <http:listener-connection host="0.0.0.0" port="§{http.port}" />
  </http:listener-config>
  <sap:sap-config name="SAP_Config">
    <sap:simple-connection-provider-connection applicationServerHost="§{sap.applicationServerHost}" systemNumber="§{sap.systemNumber}"
        client="§{sap.client}" username="§{sap.username}" password="§{secure::sap.password}">
      <reconnection><reconnect frequency="§{sap.retryWaitMs}" count="§{sap.retryCount}" /></reconnection>
    </sap:simple-connection-provider-connection>
  </sap:sap-config>
  <http:request-config name="Shop_API_Config" responseTimeout="§{shop.timeoutMs}">
    <http:request-connection host="§{shop.host}" port="443" protocol="HTTPS" />
  </http:request-config>
  ${startup('SAP IDoc bridge')}`,
)
const sapOrders = mule(
  ['ee', 'http', 'sap'],
  `  <flow name="send-order-idoc">
    <http:listener config-ref="HTTP_Listener_config" path="/orders" allowedMethods="POST">
      <http:response statusCode="#[vars.httpStatus default 200]" />
    </http:listener>
    ${L('INFO', "'Order of customer ' ++ (payload.customer default '')")}
    <choice>
      <when expression="#[isEmpty(payload.customer) or isEmpty(payload.material) or isEmpty(payload.qty)]">
        <raise-error type="APP:INVALID_ORDER" description="customer, material and qty are required" />
      </when>
    </choice>
    <flow-ref name="order-to-orders05" />
    <sap:send config-ref="SAP_Config" key="ORDERS05" />
    <set-payload value="#[output application/json --- { idoc: payload }]" />
  </flow>

  <sub-flow name="order-to-orders05">
    ${dw(`ORDERS05: {
  IDOC @(BEGIN: "1"): {
    EDI_DC40: { SNDPRN: p('sap.partner') },
    E1EDK01: { CURCY: p('sap.currency') },
    E1EDKA1 @(SEGMENT: "1"): { PARVW: "AG", PARTN: payload.customer },
    E1EDP01 @(SEGMENT: "1"): { MATNR: payload.material, MENGE: payload.qty }
  }
}`, 'application/xml')}
  </sub-flow>`,
)
const sapInvoices = mule(
  ['ee', 'http', 'sap'],
  `  <flow name="receive-invoice-idoc">
    <sap:document-listener config-ref="SAP_Config" gatewayHost="§{sap.gatewayHost}" gatewayService="§{sap.gatewayService}" programID="§{sap.programId}" />
    <set-variable variableName="idocNumber" value="#[payload.IDOC.EDI_DC40.DOCNUM]" />
    ${L('INFO', "'IDoc ' ++ vars.idocNumber ++ ' received'")}
    <choice>
      <when expression="#[payload.IDOC.EDI_DC40.IDOCTYP == p('sap.invoiceIdocType')]">
        <flow-ref name="map-invoice-idoc" />
        <flow-ref name="post-invoice-to-shop" />
      </when>
      <otherwise>
        ${L('WARN', "'Ignored IDoc type ' ++ payload.IDOC.EDI_DC40.IDOCTYP")}
      </otherwise>
    </choice>
  </flow>

  <sub-flow name="map-invoice-idoc">
    ${dw(`{
  idoc: vars.idocNumber,
  invoiceNo: payload.IDOC.E1EDK01.BELNR,
  currency: payload.IDOC.E1EDK01.CURCY
}`)}
  </sub-flow>

  <sub-flow name="post-invoice-to-shop">
    <try>
      <until-successful ${retries('shop')}>
        <http:request config-ref="Shop_API_Config" method="POST" path="/invoices" />
      </until-successful>
      ${L('INFO', "'INVOIC02 ' ++ vars.idocNumber ++ ' posted to the shop'")}
      <error-handler>
        <on-error-propagate type="ANY">
          ${L('ERROR', "'Invoice IDoc ' ++ vars.idocNumber ++ ' not posted: ' ++ (error.description default '')")}
        </on-error-propagate>
      </error-handler>
    </try>
  </sub-flow>`,
)
const sapErrors = mule(
  ['http'],
  `  <error-handler name="Global_Error_Handler">
    <on-error-continue type="APP:INVALID_ORDER">
      ${L('WARN', "'Order rejected: ' ++ (error.description default '')")}
      <set-variable variableName="httpStatus" value="400" />
      <set-payload value="#[output application/json --- { error: error.description }]" />
    </on-error-continue>
    <on-error-continue type="SAP:CONNECTIVITY, MULE:RETRY_EXHAUSTED">
      <flow-ref name="log-error" />
      <set-variable variableName="httpStatus" value="503" />
      <set-payload value="#[output application/json --- { error: 'SAP is not reachable, try again later' }]" />
    </on-error-continue>
    <on-error-propagate type="ANY">
      <flow-ref name="log-error" />
    </on-error-propagate>
  </error-handler>

  <sub-flow name="log-error">
    ${L('ERROR', "'Error ' ++ (error.errorType.namespace default '') ++ ':' ++ (error.errorType.identifier default '') ++ ' ' ++ (error.description default '')")}
  </sub-flow>`,
)
const sapYaml = `http:
  port: "8081"
sap:
  applicationServerHost: "sap-prd.brightmart.example"
  systemNumber: "00"
  client: "100"
  username: "MULE_RFC"
  gatewayHost: "sap-prd.brightmart.example"
  gatewayService: "sapgw00"
  programId: "MULE_INVOICES"
  partner: "BRIGHTSHOP"
  currency: "EUR"
  invoiceIdocType: "INVOIC02"
  retryCount: 3
  retryWaitMs: 5000
shop:
  host: "api.shop.brightmart.example"
  timeoutMs: 10000
  retryCount: 3
  retryWaitMs: 3000
`
const sap = {
  brief:
    'The Brightmart web shop sends orders to SAP and gets invoices back as IDocs. The team expects a project with a global file for the connector and listener configuration, a file for the order direction, a file for the invoice direction, an error handling file and a properties file. Orders arrive as POST /orders with customer, material and quantity, are mapped to an ORDERS05 IDoc for the SAP partner from a property and sent with the SAP connector, and the answer holds the IDoc number. SAP sends INVOIC02 IDocs to a registered program ID; each is mapped and posted to the shop API, and any other IDoc type only goes to the log. The SAP password is a secure property. Handle an incomplete order, SAP not reachable, an unexpected IDoc type and a shop API that fails, where SAP must see the call fail so it sends the IDoc again.',
  checks: [
    chk('Project files', 'global.xml holds the configuration: configuration-properties for config.yaml and the global error handler reference', { in: 'global.xml', has: r`<configuration-properties[^>]*config\.yaml.*defaultErrorHandler-ref=|defaultErrorHandler-ref=.*<configuration-properties[^>]*config\.yaml` }),
    chk('Project files', 'orders.xml holds the flow send-order-idoc and the sub-flow order-to-orders05', { in: 'orders.xml', has: r`<flow\s+name="send-order-idoc".*<sub-flow\s+name="order-to-orders05"` }),
    chk('Project files', 'invoices.xml holds the flow receive-invoice-idoc and the sub-flows map-invoice-idoc and post-invoice-to-shop', { in: 'invoices.xml', has: r`<flow\s+name="receive-invoice-idoc".*<sub-flow\s+name="map-invoice-idoc".*<sub-flow\s+name="post-invoice-to-shop"` }),
    chk('Project files', 'error-handling.xml holds the global error handler Global_Error_Handler', { in: 'error-handling.xml', has: r`<error-handler\s+name="Global_Error_Handler"` }),
    chk('Global configuration', 'An HTTP listener config named HTTP_Listener_config on the port from the property http.port', { in: 'global.xml', has: r`<http:listener-config\s+name="HTTP_Listener_config".*\$\{http\.port\}` }),
    chk('Global configuration', 'A SAP config with the simple connection: application server host, system number and client from properties and the password as a secure property', { in: 'global.xml', has: r`<sap:simple-connection-provider-connection[^>]*\$\{sap\.applicationServerHost\}[^>]*\$\{sap\.systemNumber\}[^>]*\$\{secure::sap\.password\}` }),
    chk('Global configuration', 'A reconnection strategy on the SAP connection', { in: 'global.xml', has: r`<sap:simple-connection-provider-connection.*<reconnection` }),
    chk('Global configuration', 'An HTTP request config for the shop API with the host from the property shop.host', { in: 'global.xml', has: r`<http:request-config.*\$\{shop\.host\}` }),
    chk('Flow send-order-idoc', 'Flow send-order-idoc has an HTTP listener on /orders for POST and logs the order', { flow: 'send-order-idoc', has: r`<http:listener[^>]*/orders.*<logger` }),
    chk('Flow send-order-idoc', 'It maps the order through the sub-flow order-to-orders05 and sends it with the SAP Send IDoc operation (sap:send, key ORDERS05)', { flow: 'send-order-idoc', has: r`<flow-ref\s+name="order-to-orders05".*<sap:send[^>]*ORDERS05` }),
    chk('Flow send-order-idoc', 'The answer is JSON with the IDoc number', { flow: 'send-order-idoc', has: r`<set-payload.*application/json.*idoc|<ee:transform.*application/json.*idoc` }),
    chk('Flow receive-invoice-idoc', 'Flow receive-invoice-idoc starts with a sap:document-listener (gateway host, gateway service and program ID from properties) and keeps the IDoc number in a variable', { flow: 'receive-invoice-idoc', has: r`<sap:document-listener[^>]*\$\{sap\.programId\}.*<set-variable[^>]*idocNumber` }),
    chk('Flow receive-invoice-idoc', 'A choice sends INVOIC02 to map-invoice-idoc and post-invoice-to-shop and every other IDoc type to the log', { flow: 'receive-invoice-idoc', has: r`<choice>.*<flow-ref\s+name="map-invoice-idoc".*<flow-ref\s+name="post-invoice-to-shop".*<otherwise>.*<logger` }),
    chk('Sub-flows', 'Sub-flow order-to-orders05 has a DataWeave transform to XML that builds ORDERS05 with the segments E1EDKA1 and E1EDP01 and the partner from the property sap.partner', { flow: 'order-to-orders05', has: r`<ee:transform.*ORDERS05.*sap\.partner.*E1EDKA1.*E1EDP01|<ee:transform.*ORDERS05.*E1EDKA1.*E1EDP01.*sap\.partner` }),
    chk('Sub-flows', 'Sub-flow map-invoice-idoc builds the invoice JSON with idoc, invoiceNo and currency', { flow: 'map-invoice-idoc', has: r`<ee:transform.*invoiceNo.*currency` }),
    chk('Sub-flows', 'Sub-flow post-invoice-to-shop posts to /invoices on the shop API with POST', { flow: 'post-invoice-to-shop', has: r`<http:request[^>]*POST[^>]*/invoices|<http:request[^>]*/invoices[^>]*POST` }),
    chk('Failure scenarios', 'Incomplete order: send-order-idoc raises APP:INVALID_ORDER when customer, material or qty is missing', { flow: 'send-order-idoc', has: r`<raise-error[^>]*APP:INVALID_ORDER` }),
    chk('Failure scenarios', 'Incomplete order: the global handler answers 400 with a log line (on-error-continue for APP:INVALID_ORDER)', { in: 'error-handling.xml', has: r`<on-error-continue[^>]*APP:INVALID_ORDER.*<logger.*400` }),
    chk('Failure scenarios', 'SAP not reachable: the global handler answers 503 for SAP:CONNECTIVITY and MULE:RETRY_EXHAUSTED', { in: 'error-handling.xml', has: r`<on-error-continue[^>]*SAP:CONNECTIVITY.*503` }),
    chk('Failure scenarios', 'Shop API down: post-invoice-to-shop retries with until-successful, then logs the IDoc number', { flow: 'post-invoice-to-shop', has: r`<until-successful.*<http:request.*<on-error-propagate.*<logger[^>]*ERROR.*idocNumber` }),
    chk('Failure scenarios', 'Shop API failed for good: an on-error-propagate inside post-invoice-to-shop so SAP sees the tRFC call fail and sends the IDoc again', { flow: 'post-invoice-to-shop', has: r`<try>.*<on-error-propagate` }),
    chk('Properties', 'config.yaml has the SAP settings: programId, partner, client and systemNumber', { in: 'config.yaml', has: r`sap:.*programId:.*partner:|sap:.*partner:.*programId:` }),
    chk('Properties', 'config.yaml has the SAP reconnection settings retryCount and retryWaitMs', { in: 'config.yaml', has: r`sap:.*retryCount:.*retryWaitMs:` }),
    chk('Properties', 'config.yaml has the shop settings: host, timeoutMs, retryCount and retryWaitMs', { in: 'config.yaml', has: r`shop:.*host:.*timeoutMs:.*retryCount:.*retryWaitMs:` }),
  ],
  fixedFiles: {
    [`${R}global.xml`]: sapGlobal,
    [`${R}orders.xml`]: sapOrders,
    [`${R}invoices.xml`]: sapInvoices,
    [`${R}error-handling.xml`]: sapErrors,
    [CFG]: sapYaml,
  },
}

// ---------------------------------------------------------------------------------------------------------------------
// p-epic-setup: Epic FHIR patient and vital signs sync
const epicGlobal = mule(
  ['ee', 'http', 'secure-properties'],
  `  ${props}
  ${secure}
  <configuration defaultErrorHandler-ref="Global_Error_Handler" />

  <http:request-config name="Epic_Token_Config" responseTimeout="§{epic.timeoutMs}">
    <http:request-connection host="§{epic.tokenHost}" port="443" protocol="HTTPS" />
  </http:request-config>
  <http:request-config name="Epic_FHIR_Config" responseTimeout="§{epic.timeoutMs}">
    <http:request-connection host="§{epic.fhirHost}" port="443" protocol="HTTPS" />
  </http:request-config>
  ${startup('Bayview patient sync')}`,
)
const epicSync = mule(
  ['ee', 'http'],
  `  <flow name="patient-sync">
    <scheduler><scheduling-strategy><fixed-frequency frequency="§{sync.frequencyMs}" /></scheduling-strategy></scheduler>
    ${L('INFO', "'patient sync started'")}
    <flow-ref name="get-epic-token" />
    <foreach collection="#[p('sync.mrns') splitBy ',']">
      <set-variable variableName="mrn" value="#[payload]" />
      <try>
        <flow-ref name="sync-patient" />
        <error-handler>
          <on-error-continue type="ANY">
            ${L('ERROR', "'Patient ' ++ vars.mrn ++ ' failed: ' ++ (error.description default '')")}
          </on-error-continue>
        </error-handler>
      </try>
    </foreach>
  </flow>

  <sub-flow name="sync-patient">
    <http:request config-ref="Epic_FHIR_Config" method="GET" path="§{epic.fhirBasePath}/Patient">
      <http:headers>#[{ Authorization: 'Bearer ' ++ vars.token, Accept: 'application/fhir+json' }]</http:headers>
      <http:query-params>#[{ identifier: p('epic.mrnSystem') ++ '|' ++ vars.mrn }]</http:query-params>
    </http:request>
    <choice>
      <when expression="#[payload.total == 0]">
        ${L('WARN', "'No patient for MRN ' ++ vars.mrn")}
      </when>
      <otherwise>
        <set-variable variableName="patientId" value="#[payload.entry[0].resource.id]" />
        <set-variable variableName="vitals" value="#[[]]" />
        <set-variable variableName="pageUrl" value="#['https://' ++ p('epic.fhirHost') ++ p('epic.fhirBasePath') ++ '/Observation?patient=' ++ vars.patientId ++ '&amp;category=vital-signs&amp;_count=' ++ p('epic.pageSize')]" />
        <flow-ref name="read-observations-page" />
        ${L('INFO', "'MRN ' ++ vars.mrn ++ ': ' ++ sizeOf(vars.vitals) ++ ' vital signs synced'")}
      </otherwise>
    </choice>
  </sub-flow>`,
)
const epicFhir = mule(
  ['ee', 'http'],
  `  <sub-flow name="read-observations-page">
    <try>
      <http:request config-ref="Epic_FHIR_Config" method="GET" url="#[vars.pageUrl]">
        <http:headers>#[{ Authorization: 'Bearer ' ++ vars.token, Accept: 'application/fhir+json' }]</http:headers>
      </http:request>
      <error-handler>
        <on-error-continue type="HTTP:UNAUTHORIZED">
          ${L('WARN', "'Epic token expired, getting a new one'")}
          <flow-ref name="get-epic-token" />
          <http:request config-ref="Epic_FHIR_Config" method="GET" url="#[vars.pageUrl]">
            <http:headers>#[{ Authorization: 'Bearer ' ++ vars.token, Accept: 'application/fhir+json' }]</http:headers>
          </http:request>
        </on-error-continue>
        <on-error-continue type="HTTP:TOO_MANY_REQUESTS">
          ${L('WARN', "'Epic rate limit, waiting before the next try'")}
          <until-successful ${retries('epic')}>
            <http:request config-ref="Epic_FHIR_Config" method="GET" url="#[vars.pageUrl]">
              <http:headers>#[{ Authorization: 'Bearer ' ++ vars.token, Accept: 'application/fhir+json' }]</http:headers>
            </http:request>
          </until-successful>
        </on-error-continue>
      </error-handler>
    </try>
    <set-variable variableName="nextLink" value="#[(payload.link default [] filter ($.relation == 'next'))[0].url]" />
    <flow-ref name="map-observations" />
    <choice>
      <when expression="#[not isEmpty(vars.nextLink)]">
        <set-variable variableName="pageUrl" value="#[vars.nextLink]" />
        <flow-ref name="read-observations-page" />
      </when>
    </choice>
  </sub-flow>

  <sub-flow name="map-observations">
    ${dw(`vars.vitals ++ ((payload.entry default []) map (e) -> {
  code: e.resource.code.coding[0].code,
  value: e.resource.valueQuantity.value,
  at: e.resource.effectiveDateTime
})`)}
    <set-variable variableName="vitals" value="#[payload]" />
  </sub-flow>`,
)
const epicAuth = mule(
  ['ee', 'http', 'java'],
  `  <sub-flow name="get-epic-token">
    <try>
      <flow-ref name="build-jwt-claims" />
      <java:invoke-static class="com.brightmart.care.JwtSigner" method="sign(Map,String,String,String)">
        <java:args>#[{ claims: payload, alias: p('epic.jwt.keyAlias'), alg: p('epic.jwt.alg'), keyStorePassword: p('secure::epic.keyStorePassword') }]</java:args>
      </java:invoke-static>
      <http:request config-ref="Epic_Token_Config" method="POST" path="/oauth2/token">
        <http:body>#[{ grant_type: 'client_credentials', client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: payload }]</http:body>
      </http:request>
      <set-variable variableName="token" value="#[payload.access_token]" />
      <error-handler>
        <on-error-propagate type="ANY">
          ${L('ERROR', "'Epic token call failed: ' ++ (error.description default '')")}
        </on-error-propagate>
      </error-handler>
    </try>
  </sub-flow>

  <sub-flow name="build-jwt-claims">
    ${dw(`{
  iss: p('epic.clientId'),
  sub: p('epic.clientId'),
  aud: p('epic.tokenUrl'),
  kid: p('epic.jwt.kid'),
  jti: uuid(),
  exp: (now() as Number {unit: "seconds"}) + (p('epic.jwt.expirySeconds') as Number)
}`, 'application/java')}
  </sub-flow>`,
)
const epicErrors = mule(
  ['http'],
  `  <error-handler name="Global_Error_Handler">
    <on-error-propagate type="HTTP:CONNECTIVITY, HTTP:TIMEOUT">
      <flow-ref name="log-error" />
    </on-error-propagate>
    <on-error-propagate type="ANY">
      <flow-ref name="log-error" />
    </on-error-propagate>
  </error-handler>

  <sub-flow name="log-error">
    ${L('ERROR', "'Error ' ++ (error.errorType.namespace default '') ++ ':' ++ (error.errorType.identifier default '') ++ ' ' ++ (error.description default '')")}
  </sub-flow>`,
)
const epicYaml = `http:
  port: "8081"
sync:
  frequencyMs: 900000
  mrns: "E1001,E1002,E1003"
epic:
  tokenHost: "fhir.bayview.example"
  tokenUrl: "https://fhir.bayview.example/oauth2/token"
  fhirHost: "fhir.bayview.example"
  fhirBasePath: "/api/FHIR/R4"
  mrnSystem: "urn:oid:1.2.840.114350.1.13.0.1.7.5.737384.14"
  clientId: "brightmart-care-backend"
  timeoutMs: 20000
  pageSize: 100
  retryCount: 3
  retryWaitMs: 4000
  jwt:
    keyAlias: "brightmart-epic"
    kid: "brightmart-epic-2026"
    alg: "RS384"
    expirySeconds: 300
`
const epic = {
  brief:
    'Brightmart Care syncs demographics and vital signs of the enrolled patients from the Epic FHIR API of Bayview Health. The team expects a project with a global configuration file, a file with the sync flow, a file for the FHIR reads, a file for the token handling and an error handling file, plus a properties file. Epic uses the backend services flow: a signed JWT (RS384, 300 seconds, a new jti each time) is posted to the token URL and the access token is kept for the run. On a schedule the flow goes through the MRNs from a property, searches the Patient, reads the vital sign Observations page by page and maps them to the sync format. Plan for an MRN Epic does not know, one patient that fails while the others go on, a failed token call, an expired token, and Epic answering 429.',
  checks: [
    chk('Project files', 'global.xml holds the configuration: configuration-properties for config.yaml, the global error handler reference and the Epic HTTP configs', { in: 'global.xml', has: r`<configuration-properties[^>]*config\.yaml.*defaultErrorHandler-ref=.*<http:request-config|defaultErrorHandler-ref=.*<configuration-properties[^>]*config\.yaml.*<http:request-config` }),
    chk('Project files', 'patient-sync.xml holds the flow patient-sync and the sub-flow sync-patient', { in: 'patient-sync.xml', has: r`<flow\s+name="patient-sync".*<sub-flow\s+name="sync-patient"` }),
    chk('Project files', 'fhir.xml holds the sub-flows read-observations-page and map-observations', { in: 'fhir.xml', has: r`<sub-flow\s+name="read-observations-page".*<sub-flow\s+name="map-observations"` }),
    chk('Project files', 'auth.xml holds the sub-flows get-epic-token and build-jwt-claims', { in: 'auth.xml', has: r`<sub-flow\s+name="get-epic-token".*<sub-flow\s+name="build-jwt-claims"` }),
    chk('Project files', 'error-handling.xml holds the global error handler Global_Error_Handler', { in: 'error-handling.xml', has: r`<error-handler\s+name="Global_Error_Handler"` }),
    chk('Global configuration', 'Two HTTP request configs: Epic_Token_Config on the property epic.tokenHost and Epic_FHIR_Config on epic.fhirHost, both with a response timeout from a property', { in: 'global.xml', has: r`<http:request-config\s+name="Epic_Token_Config"[^>]*responseTimeout=.*\$\{epic\.tokenHost\}.*<http:request-config\s+name="Epic_FHIR_Config"[^>]*responseTimeout=.*\$\{epic\.fhirHost\}` }),
    chk('Flow patient-sync', 'Flow patient-sync starts with a scheduler every 15 minutes (frequency from the property sync.frequencyMs) and gets the token with get-epic-token', { flow: 'patient-sync', has: r`<scheduler>.*<flow-ref\s+name="get-epic-token"` }),
    chk('Flow patient-sync', 'It goes through the MRNs of the property sync.mrns with foreach and calls sync-patient for each one', { flow: 'patient-sync', has: r`<foreach[^>]*sync\.mrns.*<flow-ref\s+name="sync-patient"` }),
    chk('Sub-flows', 'Sub-flow sync-patient searches the Patient by identifier with the access token as a Bearer header', { flow: 'sync-patient', has: r`<http:request[^>]*/Patient.*Bearer.*identifier|<http:request[^>]*/Patient.*identifier.*Bearer` }),
    chk('Sub-flows', 'Sub-flow sync-patient then calls read-observations-page and logs how many vital signs were synced for the MRN', { flow: 'sync-patient', has: r`<flow-ref\s+name="read-observations-page".*<logger` }),
    chk('Sub-flows', 'Sub-flow read-observations-page follows the next link of the Bundle: it calls itself with flow-ref while a next link is there', { flow: 'read-observations-page', has: r`next.*<choice>.*<flow-ref\s+name="read-observations-page"` }),
    chk('Sub-flows', 'Sub-flow map-observations maps each Observation to code, value and at', { flow: 'map-observations', has: r`<ee:transform.*code:.*value:.*at:` }),
    chk('Sub-flows', 'Sub-flow get-epic-token signs the JWT, posts it to /oauth2/token as client_assertion and keeps the access token in the variable token', { flow: 'get-epic-token', has: r`<java:invoke-static.*<http:request[^>]*/oauth2/token.*client_assertion.*<set-variable[^>]*token` }),
    chk('Sub-flows', 'Sub-flow build-jwt-claims builds the claims iss, sub, aud, jti with uuid() and exp 300 seconds ahead (the lifetime from the property epic.jwt.expirySeconds)', { flow: 'build-jwt-claims', has: r`iss:.*sub:.*aud:.*jti:\s*uuid\(\).*exp:` }),
    chk('Failure scenarios', 'Unknown MRN: when Epic answers total 0 a choice logs a WARN line and the run goes on with the next MRN', { flow: 'sync-patient', has: r`<when[^>]*payload\.total\s*==\s*0.*<logger[^>]*WARN` }),
    chk('Failure scenarios', 'One patient fails: a try with on-error-continue inside the foreach logs the MRN and the next patient is read', { flow: 'patient-sync', has: r`<foreach.*<try>.*<on-error-continue.*<logger[^>]*ERROR` }),
    chk('Failure scenarios', 'Token call fails: get-epic-token logs it and propagates the error (on-error-propagate) so the alert fires', { flow: 'get-epic-token', has: r`<on-error-propagate.*<logger[^>]*ERROR` }),
    chk('Failure scenarios', 'Token expired: on HTTP:UNAUTHORIZED the sub-flow read-observations-page gets a new token with get-epic-token and calls Epic once more', { flow: 'read-observations-page', has: r`<on-error-continue[^>]*HTTP:UNAUTHORIZED.*<flow-ref\s+name="get-epic-token".*<http:request` }),
    chk('Failure scenarios', 'Rate limit: on HTTP:TOO_MANY_REQUESTS the call is repeated in until-successful with a wait between the tries', { flow: 'read-observations-page', has: r`<on-error-continue[^>]*HTTP:TOO_MANY_REQUESTS.*<until-successful[^>]*millisBetweenRetries` }),
    chk('Properties', 'config.yaml has the sync settings: frequencyMs 900000 and the list of MRNs in mrns', { in: 'config.yaml', has: r`sync:.*frequencyMs:\s*900000.*mrns:` }),
    chk('Properties', 'config.yaml has the Epic hosts and token settings: tokenHost, tokenUrl, fhirHost, fhirBasePath and clientId', { in: 'config.yaml', has: r`epic:.*tokenHost:.*tokenUrl:.*fhirHost:.*fhirBasePath:.*clientId:` }),
    chk('Properties', 'config.yaml has the JWT settings under epic: keyAlias, kid, alg RS384 and expirySeconds 300', { in: 'config.yaml', has: r`jwt:.*keyAlias:.*kid:.*alg:\s*"?RS384.*expirySeconds:\s*300` }),
    chk('Properties', 'config.yaml has timeoutMs, pageSize, retryCount and retryWaitMs for the FHIR calls', { in: 'config.yaml', has: r`timeoutMs:.*pageSize:.*retryCount:.*retryWaitMs:|pageSize:.*timeoutMs:` }),
  ],
  fixedFiles: {
    [`${R}global.xml`]: epicGlobal,
    [`${R}patient-sync.xml`]: epicSync,
    [`${R}fhir.xml`]: epicFhir,
    [`${R}auth.xml`]: epicAuth,
    [`${R}error-handling.xml`]: epicErrors,
    [CFG]: epicYaml,
  },
}

// ---------------------------------------------------------------------------------------------------------------------
// p-hl7-setup: HL7 ADT intake over MLLP
const hl7Global = mule(
  ['ee', 'mllp', 'os', 'tls', 'secure-properties'],
  `  ${props}
  ${secure}
  <configuration defaultErrorHandler-ref="Global_Error_Handler" />
  <os:object-store name="Control_Id_Store" persistent="true" entryTtl="§{hl7.dedupeDays}" entryTtlUnit="DAYS" />
  <os:object-store name="Rejected_Store" persistent="true" />

  <tls:context name="TLS_Config">
    <tls:key-store type="jks" path="§{mllp.tls.keystore}" password="§{secure::mllp.tls.keystorePassword}" />
  </tls:context>
  <mllp:mllp-listener-config name="MLLP_Listener_Config">
    <mllp:mllp-listener-connection host="§{mllp.host}" port="§{mllp.port}" tlsContext="TLS_Config" />
  </mllp:mllp-listener-config>
  <mllp:request-config name="LIS_Sender_Config">
    <mllp:mllp-requester-connection host="§{lis.host}" port="§{lis.port}">
      <reconnection><reconnect frequency="§{lis.retryWaitMs}" count="§{lis.retryCount}" /></reconnection>
    </mllp:mllp-requester-connection>
  </mllp:request-config>
  ${startup('ADT intake')}`,
)
const hl7Intake = mule(
  ['ee', 'mllp', 'os'],
  `  <flow name="adt-intake">
    <mllp:mllp-listener config-ref="MLLP_Listener_Config" />
    <flow-ref name="read-hl7-header" />
    ${L('INFO', "'ADT ' ++ vars.event ++ ' control ID ' ++ vars.controlId")}
    <os:contains key="#[vars.controlId]" objectStore="Control_Id_Store" target="seen" />
    <choice>
      <when expression="#[vars.seen == true]">
        ${L('INFO', "'Control ID ' ++ vars.controlId ++ ' was already taken, answering AA again'")}
        <set-variable variableName="ackCode" value="AA" />
        <flow-ref name="build-ack" />
      </when>
      <when expression="#[not ((p('hl7.allowedEvents') splitBy ',') contains vars.event)]">
        <set-variable variableName="ackCode" value="AR" />
        <flow-ref name="build-ack" />
      </when>
      <when expression="#[isEmpty(vars.mrn)]">
        ${L('WARN', "'Message ' ++ vars.controlId ++ ' has no PID-3'")}
        <flow-ref name="store-rejected" />
        <set-variable variableName="ackCode" value="AE" />
        <set-variable variableName="ackError" value="ERR||PID^1^3|101^Required field missing^HL70357" />
        <flow-ref name="build-ack" />
      </when>
      <otherwise>
        <flow-ref name="send-to-lis" />
      </otherwise>
    </choice>
  </flow>

  <sub-flow name="read-hl7-header">
    <set-variable variableName="raw" value="#[payload]" />
    <ee:transform doc:name="Read the HL7 header">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/hl7
output application/java
---
{
  controlId: payload.root.MSH.'MSH-10',
  event: payload.root.MSH.'MSH-9'.'MSG-2',
  mrn: payload.root.PID.'PID-3'.'CX-1' default null
}]]></ee:set-payload></ee:message>
      <ee:variables>
        <ee:set-variable variableName="controlId">#[payload.controlId]</ee:set-variable>
        <ee:set-variable variableName="event">#[payload.event]</ee:set-variable>
        <ee:set-variable variableName="mrn">#[payload.mrn]</ee:set-variable>
      </ee:variables>
    </ee:transform>
  </sub-flow>

  <sub-flow name="send-to-lis">
    <try>
      <set-payload value="#[vars.raw]" />
      <mllp:send config-ref="LIS_Sender_Config" />
      <os:store key="#[vars.controlId]" objectStore="Control_Id_Store"><os:value>#[true]</os:value></os:store>
      <set-variable variableName="ackCode" value="AA" />
      <flow-ref name="build-ack" />
      <error-handler>
        <on-error-continue type="ANY">
          ${L('ERROR', "'LIS did not take ' ++ vars.controlId ++ ': ' ++ (error.description default '')")}
          <set-variable variableName="ackCode" value="AE" />
          <flow-ref name="build-ack" />
        </on-error-continue>
      </error-handler>
    </try>
  </sub-flow>`,
)
const hl7Ack = mule(
  ['ee', 'os'],
  `  <sub-flow name="build-ack">
    <set-payload value="#['MSH|^~\\\\&amp;|MULE|BVH|EPIC|BVH|||ACK|' ++ vars.controlId ++ '|P|2.5\\rMSA|' ++ vars.ackCode ++ '|' ++ vars.controlId ++ (if (isEmpty(vars.ackError)) '' else ('\\r' ++ vars.ackError))]" />
  </sub-flow>

  <sub-flow name="store-rejected">
    <os:store key="#[vars.controlId]" objectStore="Rejected_Store"><os:value>#[vars.raw]</os:value></os:store>
    ${L('WARN', "'Message ' ++ vars.controlId ++ ' kept in the error store'")}
  </sub-flow>`,
)
const hl7Errors = mule(
  [],
  `  <error-handler name="Global_Error_Handler">
    <on-error-continue type="MULE:EXPRESSION, MULE:TRANSFORMATION">
      <flow-ref name="log-error" />
      <set-variable variableName="controlId" value="#[vars.controlId default 'UNKNOWN']" />
      <set-variable variableName="ackCode" value="AR" />
      <flow-ref name="build-ack" />
    </on-error-continue>
    <on-error-propagate type="ANY">
      <flow-ref name="log-error" />
    </on-error-propagate>
  </error-handler>

  <sub-flow name="log-error">
    ${L('ERROR', "'Control ID ' ++ (vars.controlId default 'n/a') ++ ': ' ++ (error.description default '')")}
  </sub-flow>`,
)
const hl7Yaml = `http:
  port: "8081"
mllp:
  host: "0.0.0.0"
  port: 6661
  tls:
    keystore: "keystore/mllp.jks"
lis:
  host: "lis.bayview.example"
  port: 6662
  retryCount: 2
  retryWaitMs: 3000
  timeoutMs: 10000
hl7:
  allowedEvents: "A01,A03,A04,A08"
  dedupeDays: 7
`
const hl7 = {
  brief:
    'Epic sends ADT messages to MuleSoft and the Bayview LIS must get them. The team expects a project with a global file for the MLLP listener, the sender and the TLS context, a file with the intake flow, a file for building ACK messages and an error handling file, plus a properties file. The listener is secured with TLS and its keystore password is a secure property. Only A01, A03, A04 and A08 are accepted. A message without PID-3 (the MRN) is answered with an AE ACK, error 101, and kept in an error store. Valid messages are sent to the LIS and its AA goes back to Epic. The receiver must be safe when Epic sends the same control ID twice, and an error or timeout of the LIS must make Epic send the message again.',
  checks: [
    chk('Project files', 'global.xml holds the configuration: configuration-properties for config.yaml and the global error handler reference', { in: 'global.xml', has: r`<configuration-properties[^>]*config\.yaml.*defaultErrorHandler-ref=|defaultErrorHandler-ref=.*<configuration-properties[^>]*config\.yaml` }),
    chk('Project files', 'adt-intake.xml holds the flow adt-intake and the sub-flows read-hl7-header and send-to-lis', { in: 'adt-intake.xml', has: r`<flow\s+name="adt-intake".*<sub-flow\s+name="read-hl7-header".*<sub-flow\s+name="send-to-lis"` }),
    chk('Project files', 'ack.xml holds the sub-flows build-ack and store-rejected', { in: 'ack.xml', has: r`<sub-flow\s+name="build-ack".*<sub-flow\s+name="store-rejected"` }),
    chk('Project files', 'error-handling.xml holds the global error handler Global_Error_Handler', { in: 'error-handling.xml', has: r`<error-handler\s+name="Global_Error_Handler"` }),
    chk('Global configuration', 'An MLLP listener config MLLP_Listener_Config on host and port from the properties mllp.host and mllp.port, with a tlsContext', { in: 'global.xml', has: r`<mllp:mllp-listener-connection[^>]*\$\{mllp\.host\}[^>]*\$\{mllp\.port\}[^>]*tlsContext=` }),
    chk('Global configuration', 'A TLS context with a key-store whose password is the secure property mllp.tls.keystorePassword', { in: 'global.xml', has: r`<tls:key-store[^>]*\$\{secure::mllp\.tls\.keystorePassword\}` }),
    chk('Global configuration', 'An MLLP sender config LIS_Sender_Config for the LIS (properties lis.host and lis.port) with a reconnection strategy', { in: 'global.xml', has: r`<mllp:mllp-requester-connection[^>]*\$\{lis\.host\}[^>]*\$\{lis\.port\}.*<reconnection` }),
    chk('Global configuration', 'Object stores for the processed control IDs (Control_Id_Store) and the rejected messages (Rejected_Store)', { in: 'global.xml', has: r`<os:object-store\s+name="Control_Id_Store".*<os:object-store\s+name="Rejected_Store"` }),
    chk('Flow adt-intake', 'Flow adt-intake starts with an MLLP listener (mllp:mllp-listener), reads the header with read-hl7-header and logs the control ID', { flow: 'adt-intake', has: r`<mllp:mllp-listener.*<flow-ref\s+name="read-hl7-header".*<logger` }),
    chk('Flow adt-intake', 'A choice decides: a message of an event that is not allowed, a message without MRN, and every other message goes to send-to-lis', { flow: 'adt-intake', has: r`<choice>.*<when.*<when.*<otherwise>.*<flow-ref\s+name="send-to-lis"` }),
    chk('Flow adt-intake', 'The accepted events come from a property: the list hl7.allowedEvents is checked with contains', { flow: 'adt-intake', has: r`hl7\.allowedEvents.*contains` }),
    chk('Sub-flows', 'Sub-flow read-hl7-header reads MSH-10 (control ID), the event of MSH-9 and PID-3 (MRN) with DataWeave and keeps the control ID in a variable', { flow: 'read-hl7-header', has: r`<ee:transform.*MSH-10.*MSH-9.*PID-3.*controlId` }),
    chk('Sub-flows', 'Sub-flow send-to-lis sends the message with mllp:send on LIS_Sender_Config', { flow: 'send-to-lis', has: r`<mllp:send[^>]*LIS_Sender_Config` }),
    chk('Sub-flows', 'Sub-flow build-ack builds the ACK text with an MSA segment and the ack code from a variable', { flow: 'build-ack', has: r`MSA\|.*ackCode` }),
    chk('Failure scenarios', 'Event not allowed: the answer is an ACK with the code AR (a variable set to AR before build-ack)', { flow: 'adt-intake', has: r`<set-variable[^>]*"AR".*<flow-ref\s+name="build-ack"|<set-variable[^>]*value="AR".*build-ack` }),
    chk('Failure scenarios', 'PID-3 missing: a WARN log, the message goes to the error store with store-rejected and the answer is AE with error 101 Required field missing at PID^1^3', { flow: 'adt-intake', has: r`<logger[^>]*WARN.*<flow-ref\s+name="store-rejected".*"AE".*101\^Required field missing.*PID\^1\^3|<logger[^>]*WARN.*<flow-ref\s+name="store-rejected".*"AE".*PID\^1\^3.*101\^Required field missing` }),
    chk('Failure scenarios', 'LIS error or timeout: send-to-lis logs the control ID, answers AE with on-error-continue so Epic holds the order and sends again', { flow: 'send-to-lis', has: r`<on-error-continue.*<logger[^>]*ERROR.*controlId.*"AE"` }),
    chk('Failure scenarios', 'Same control ID twice: the flow checks the object store with os:contains and answers AA without sending to the LIS again', { flow: 'adt-intake', has: r`<os:contains[^>]*Control_Id_Store.*"AA"` }),
    chk('Failure scenarios', 'Control ID stored only after the LIS took the message (os:store in send-to-lis, so a failed message is not seen as a duplicate)', { flow: 'send-to-lis', has: r`<mllp:send.*<os:store[^>]*Control_Id_Store` }),
    chk('Properties', 'config.yaml has the listener settings under mllp: host, port and tls keystore', { in: 'config.yaml', has: r`mllp:.*host:.*port:.*tls:.*keystore:` }),
    chk('Properties', 'config.yaml has the LIS settings: host, port, retryCount, retryWaitMs and timeoutMs', { in: 'config.yaml', has: r`lis:.*host:.*port:.*retryCount:.*retryWaitMs:.*timeoutMs:` }),
    chk('Properties', 'config.yaml has hl7: allowedEvents with A01, A03, A04 and A08 and the days to keep control IDs (dedupeDays)', { in: 'config.yaml', has: r`hl7:.*allowedEvents:.*A01.*A03.*A04.*A08.*dedupeDays:` }),
  ],
  fixedFiles: {
    [`${R}global.xml`]: hl7Global,
    [`${R}adt-intake.xml`]: hl7Intake,
    [`${R}ack.xml`]: hl7Ack,
    [`${R}error-handling.xml`]: hl7Errors,
    [CFG]: hl7Yaml,
  },
}

// ---------------------------------------------------------------------------------------------------------------------
// p-wd-setup: Workday RaaS worker feed
const wdGlobal = mule(
  ['ee', 'http', 'os', 'secure-properties'],
  `  ${props}
  ${secure}
  <configuration defaultErrorHandler-ref="Global_Error_Handler" />
  <os:object-store name="Worker_Store" persistent="true" />

  <http:request-config name="Workday_RaaS_Config" responseTimeout="§{workday.timeoutMs}">
    <http:request-connection host="§{workday.host}" protocol="HTTPS" port="443">
      <http:authentication>
        <http:basic-authentication username="§{workday.username}@§{workday.tenant}" password="§{secure::workday.password}" />
      </http:authentication>
    </http:request-connection>
  </http:request-config>
  <http:request-config name="Identity_Hub_Config" responseTimeout="§{hub.timeoutMs}">
    <http:request-connection host="§{hub.host}" protocol="HTTPS" port="443" />
  </http:request-config>
  ${startup('worker feed')}`,
)
const wdFeed = mule(
  ['ee', 'os'],
  `  <flow name="worker-feed-flow">
    <scheduler><scheduling-strategy><fixed-frequency frequency="§{feed.frequencyMinutes}" timeUnit="MINUTES" /></scheduling-strategy></scheduler>
    ${L('INFO', "'worker feed started'")}
    <os:retrieve key="watermark" objectStore="Worker_Store" target="since">
      <os:default-value>#["1970-01-01T00:00:00Z"]</os:default-value>
    </os:retrieve>
    <set-variable variableName="runStart" value="#[now()]" />
    <flow-ref name="read-worker-report" />
    <flow-ref name="map-workers" />
    <foreach>
      <choice>
        <when expression="#[isEmpty(payload.email)]">
          <flow-ref name="reject-worker" />
        </when>
        <otherwise>
          <flow-ref name="send-worker-to-hub" />
        </otherwise>
      </choice>
    </foreach>
    <os:store key="watermark" objectStore="Worker_Store"><os:value>#[vars.runStart]</os:value></os:store>
    ${L('INFO', "'Worker feed finished, watermark ' ++ (vars.runStart as String)")}
    <error-handler>
      <on-error-propagate type="ANY">
        ${L('ERROR', "'Worker feed failed: ' ++ (error.description default '')")}
      </on-error-propagate>
    </error-handler>
  </flow>`,
)
const wdCommon = mule(
  ['ee', 'http', 'os'],
  `  <sub-flow name="read-worker-report">
    <until-successful ${retries('workday')}>
      <http:request config-ref="Workday_RaaS_Config" method="GET" path="/ccx/service/customreport2/§{workday.tenant}/§{raas.owner}/§{raas.report}">
        <http:query-params>#[{ format: 'json', Updated_From: vars.since, Updated_To: vars.runStart }]</http:query-params>
      </http:request>
    </until-successful>
  </sub-flow>

  <sub-flow name="map-workers">
    ${dw(`(payload.Report_Entry default []) map (w) -> {
  employeeId: w.Employee_ID,
  name: w.Worker,
  email: w.Email default "",
  location: w.Location
}`)}
  </sub-flow>

  <sub-flow name="reject-worker">
    ${L('WARN', "'Worker ' ++ payload.employeeId ++ ' has no Email, rejected'")}
    <os:store key="#['rejected-' ++ payload.employeeId]" objectStore="Worker_Store"><os:value>#[payload]</os:value></os:store>
  </sub-flow>

  <sub-flow name="send-worker-to-hub">
    <try>
      <http:request config-ref="Identity_Hub_Config" method="PUT" path="/workers/{id}">
        <http:uri-params>#[{ id: payload.employeeId }]</http:uri-params>
      </http:request>
      <error-handler>
        <on-error-continue type="ANY">
          ${L('WARN', "'Worker ' ++ payload.employeeId ++ ' not sent to the hub, parked: ' ++ (error.description default '')")}
          <os:store key="#['failed-' ++ payload.employeeId]" objectStore="Worker_Store"><os:value>#[payload]</os:value></os:store>
        </on-error-continue>
      </error-handler>
    </try>
  </sub-flow>`,
)
const wdErrors = mule(
  [],
  `  <error-handler name="Global_Error_Handler">
    <on-error-propagate type="HTTP:UNAUTHORIZED, HTTP:FORBIDDEN">
      <flow-ref name="log-error" />
      ${L('ERROR', "'Workday rejected the integration system user, the watermark stays where it was'")}
    </on-error-propagate>
    <on-error-propagate type="MULE:RETRY_EXHAUSTED, HTTP:CONNECTIVITY, HTTP:TIMEOUT">
      <flow-ref name="log-error" />
    </on-error-propagate>
    <on-error-propagate type="ANY">
      <flow-ref name="log-error" />
    </on-error-propagate>
  </error-handler>

  <sub-flow name="log-error">
    ${L('ERROR', "'Error ' ++ (error.errorType.namespace default '') ++ ':' ++ (error.errorType.identifier default '') ++ ' ' ++ (error.description default '')")}
  </sub-flow>`,
)
const wdYaml = `http:
  port: "8081"
feed:
  frequencyMinutes: 15
workday:
  host: "wd2-impl-services1.workday.com"
  tenant: "brightmart"
  username: "ISU_BRIGHTMART_FEED"
  timeoutMs: 60000
  retryCount: 3
  retryWaitMs: 5000
raas:
  owner: "isu_brightmart_feed"
  report: "INT_Worker_Feed"
hub:
  host: "hub.brightmart.example"
  timeoutMs: 10000
`
const wd = {
  brief:
    'HR systems want every active worker of Workday in the identity hub: first in full, then the changes every 15 minutes. The team expects a project with a global file for the Workday and hub connections and the Object Store, a file with the feed flow, a file for the sub-flows that read, map, reject and send workers, an error handling file and a properties file. The feed reads the custom report over RaaS as JSON with an updated from and an updated to prompt, using the integration system user with secure credentials. Each worker is mapped to employee id, name, email and location. A worker without a work email is rejected, kept in the Object Store and logged. The watermark moves only after a good run. Plan for rejected credentials, a slow report, a hub that refuses one worker, and a failed run.',
  checks: [
    chk('Project files', 'global.xml holds the configuration: configuration-properties for config.yaml and the global error handler reference', { in: 'global.xml', has: r`<configuration-properties[^>]*config\.yaml.*defaultErrorHandler-ref=|defaultErrorHandler-ref=.*<configuration-properties[^>]*config\.yaml` }),
    chk('Project files', 'worker-feed.xml holds the flow worker-feed-flow', { in: 'worker-feed.xml', has: r`<flow\s+name="worker-feed-flow"` }),
    chk('Project files', 'workers-common.xml holds the sub-flows read-worker-report, map-workers, reject-worker and send-worker-to-hub', { in: 'workers-common.xml', has: r`<sub-flow\s+name="read-worker-report".*<sub-flow\s+name="map-workers".*<sub-flow\s+name="reject-worker".*<sub-flow\s+name="send-worker-to-hub"` }),
    chk('Project files', 'error-handling.xml holds the global error handler Global_Error_Handler', { in: 'error-handling.xml', has: r`<error-handler\s+name="Global_Error_Handler"` }),
    chk('Global configuration', 'An HTTP request config for Workday with basic authentication: user, tenant from properties and the password as the secure property workday.password', { in: 'global.xml', has: r`<http:basic-authentication[^>]*\$\{workday\.username\}[^>]*\$\{secure::workday\.password\}` }),
    chk('Global configuration', 'An HTTP request config for the identity hub with the host from the property hub.host', { in: 'global.xml', has: r`<http:request-config.*\$\{hub\.host\}` }),
    chk('Global configuration', 'A persistent Object Store config (os:object-store) for the watermark and the rejected workers', { in: 'global.xml', has: r`<os:object-store[^>]*persistent="true"` }),
    chk('Flow worker-feed-flow', 'Flow worker-feed-flow starts with a scheduler every 15 minutes (timeUnit MINUTES, the number from the property feed.frequencyMinutes)', { flow: 'worker-feed-flow', has: r`<scheduler>.*<fixed-frequency[^>]*MINUTES` }),
    chk('Flow worker-feed-flow', 'It reads the watermark with os:retrieve (default 1970-01-01T00:00:00Z) and keeps the start of the run in a variable', { flow: 'worker-feed-flow', has: r`<os:retrieve.*1970-01-01T00:00:00Z.*<set-variable[^>]*now\(\)` }),
    chk('Flow worker-feed-flow', 'It calls read-worker-report and map-workers, then goes through the workers with foreach and a choice on the email', { flow: 'worker-feed-flow', has: r`<flow-ref\s+name="read-worker-report".*<flow-ref\s+name="map-workers".*<foreach.*<choice>.*isEmpty\(payload\.email\)` }),
    chk('Flow worker-feed-flow', 'After the foreach it saves the new watermark with os:store', { flow: 'worker-feed-flow', has: r`</foreach>.*<os:store[^>]*watermark` }),
    chk('Sub-flows', 'Sub-flow read-worker-report calls the RaaS report (the properties raas.report and workday.tenant in the path) with format json and the prompts Updated_From and Updated_To', { flow: 'read-worker-report', has: r`<http:request[^>]*\$\{raas\.report\}.*Updated_From.*Updated_To` }),
    chk('Sub-flows', 'Sub-flow map-workers maps each worker to Employee_ID, Worker, Email and Location', { flow: 'map-workers', has: r`<ee:transform.*Employee_ID.*Worker.*Email.*Location` }),
    chk('Sub-flows', 'Sub-flow send-worker-to-hub sends one worker to the identity hub with PUT /workers/{id}', { flow: 'send-worker-to-hub', has: r`<http:request[^>]*PUT[^>]*/workers/\{id\}|<http:request[^>]*/workers/\{id\}[^>]*PUT` }),
    chk('Failure scenarios', 'Worker without work email: reject-worker logs a WARN line and writes the worker to the rejected list with os:store', { flow: 'reject-worker', has: r`<logger[^>]*WARN.*<os:store[^>]*rejected` }),
    chk('Failure scenarios', 'Workday slow or not reachable: the RaaS call in read-worker-report runs in until-successful with the retries from properties', { flow: 'read-worker-report', has: r`<until-successful[^>]*maxRetries=.*<http:request` }),
    chk('Failure scenarios', 'Credentials of the integration user rejected: the global handler propagates HTTP:UNAUTHORIZED with an ERROR log', { in: 'error-handling.xml', has: r`<on-error-propagate[^>]*HTTP:UNAUTHORIZED.*<logger[^>]*ERROR` }),
    chk('Failure scenarios', 'The hub refuses one worker: send-worker-to-hub catches it with on-error-continue, parks the worker in the Object Store and the feed goes on', { flow: 'send-worker-to-hub', has: r`<on-error-continue.*<logger[^>]*WARN.*<os:store` }),
    chk('Failure scenarios', 'The run fails: worker-feed-flow logs it at ERROR and raises it with on-error-propagate so the alert fires, and the watermark is not moved', { flow: 'worker-feed-flow', has: r`<error-handler>.*<on-error-propagate.*<logger[^>]*ERROR` }),
    chk('Properties', 'config.yaml has feed: frequencyMinutes 15', { in: 'config.yaml', has: r`feed:\s*frequencyMinutes:\s*15` }),
    chk('Properties', 'config.yaml has the Workday settings: host, tenant, username, timeoutMs, retryCount and retryWaitMs', { in: 'config.yaml', has: r`workday:.*host:.*tenant:.*username:.*timeoutMs:.*retryCount:.*retryWaitMs:` }),
    chk('Properties', 'config.yaml has raas: owner and report INT_Worker_Feed, and the hub host', { in: 'config.yaml', has: r`raas:.*owner:.*report:\s*"?INT_Worker_Feed.*hub:.*host:` }),
  ],
  fixedFiles: {
    [`${R}global.xml`]: wdGlobal,
    [`${R}worker-feed.xml`]: wdFeed,
    [`${R}workers-common.xml`]: wdCommon,
    [`${R}error-handling.xml`]: wdErrors,
    [CFG]: wdYaml,
  },
}

// ---------------------------------------------------------------------------------------------------------------------
// p-snow-setup: warehouse alerts to ServiceNow incidents
const snowGlobal = mule(
  ['ee', 'http', 'secure-properties'],
  `  ${props}
  ${secure}
  <configuration defaultErrorHandler-ref="Global_Error_Handler" />

  <http:listener-config name="Alerts_Listener">
    <http:listener-connection host="0.0.0.0" port="§{http.port}" />
  </http:listener-config>
  <http:request-config name="ServiceNow_Config" responseTimeout="§{snow.timeoutMs}">
    <http:request-connection host="§{snow.instance}" protocol="HTTPS" port="443">
      <http:authentication>
        <http:basic-authentication username="§{snow.username}" password="§{secure::snow.password}" />
      </http:authentication>
    </http:request-connection>
  </http:request-config>
  ${startup('incident bridge')}`,
)
const snowAlerts = mule(
  ['ee', 'http'],
  `  <flow name="post-alert-flow">
    <http:listener config-ref="Alerts_Listener" path="/alerts" allowedMethods="POST">
      <http:response statusCode="#[vars.httpStatus default 200]" />
      <http:error-response statusCode="#[vars.httpStatus default 500]" />
    </http:listener>
    <set-variable variableName="alert" value="#[payload]" />
    ${L('INFO', "'Alert ' ++ (vars.alert.key default 'without key')")}
    <flow-ref name="validate-alert" />
    <flow-ref name="find-open-incident" />
    <choice>
      <when expression="#[sizeOf(vars.open.result default []) > 0]">
        <flow-ref name="add-work-note" />
      </when>
      <otherwise>
        <flow-ref name="create-incident" />
      </otherwise>
    </choice>
  </flow>`,
)
const snowIncidents = mule(
  ['ee', 'http'],
  `  <sub-flow name="validate-alert">
    <choice>
      <when expression="#[isEmpty(vars.alert.key) or isEmpty(vars.alert.summary)]">
        <raise-error type="APP:INVALID_ALERT" description="key and summary are required" />
      </when>
    </choice>
  </sub-flow>

  <sub-flow name="find-open-incident">
    <until-successful ${retries('snow')}>
      <http:request config-ref="ServiceNow_Config" method="GET" path="/api/now/table/incident">
        <http:query-params>#[{ sysparm_query: 'active=true^correlation_id=' ++ vars.alert.key, sysparm_limit: 1 }]</http:query-params>
      </http:request>
    </until-successful>
    <set-variable variableName="open" value="#[payload]" />
  </sub-flow>

  <sub-flow name="add-work-note">
    <try>
      <http:request config-ref="ServiceNow_Config" method="PATCH" path="/api/now/table/incident/{id}">
        <http:body>#[output application/json --- { work_notes: vars.alert.summary }]</http:body>
        <http:uri-params>#[{ id: vars.open.result[0].sys_id }]</http:uri-params>
      </http:request>
      <error-handler>
        <on-error-continue type="HTTP:NOT_FOUND">
          ${L('WARN', "'Incident closed in the meantime, opening a new one for ' ++ vars.alert.key")}
          <flow-ref name="create-incident" />
        </on-error-continue>
      </error-handler>
    </try>
  </sub-flow>

  <sub-flow name="create-incident">
    <http:request config-ref="ServiceNow_Config" method="POST" path="/api/now/table/incident">
      <http:body><![CDATA[#[output application/json --- {
  short_description: vars.alert.summary,
  correlation_id: vars.alert.key,
  assignment_group: p('snow.assignmentGroup')
}]]]></http:body>
    </http:request>
    ${L('INFO', "'Incident created for ' ++ vars.alert.key")}
  </sub-flow>`,
)
const snowErrors = mule(
  ['ee'],
  `  <error-handler name="Global_Error_Handler">
    <on-error-continue type="APP:INVALID_ALERT">
      ${L('WARN', "'Alert rejected: ' ++ (error.description default '')")}
      <set-variable variableName="httpStatus" value="400" />
      <flow-ref name="build-error-response" />
    </on-error-continue>
    <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT, MULE:RETRY_EXHAUSTED, HTTP:UNAUTHORIZED, HTTP:FORBIDDEN, HTTP:TOO_MANY_REQUESTS, HTTP:SERVICE_UNAVAILABLE">
      ${L('ERROR', "'ServiceNow call failed: ' ++ (error.description default '')")}
      <set-variable variableName="httpStatus" value="502" />
      <flow-ref name="build-error-response" />
    </on-error-continue>
    <on-error-propagate type="ANY">
      ${L('ERROR', "'Unexpected error: ' ++ (error.description default '')")}
    </on-error-propagate>
  </error-handler>

  <sub-flow name="build-error-response">
    ${dw(`{ error: error.description default "error", status: vars.httpStatus }`)}
  </sub-flow>`,
)
const snowYaml = `http:
  port: "8081"
snow:
  instance: "brightmart.service-now.example"
  username: "svc_wms_alerts"
  assignmentGroup: "Warehouse Systems"
  timeoutMs: 15000
  retryCount: 3
  retryWaitMs: 3000
`
const snow = {
  brief:
    'The alerts of warehouse monitoring must open incidents in ServiceNow instead of mails to a shared mailbox. The team expects a project with a global file for the listener and the ServiceNow connection, a file with the alert flow, a file with the sub-flows for validating the alert and for the incident calls, an error handling file and a properties file. Monitoring posts each alert as JSON to /alerts. An alert without a key or a summary never becomes a ticket. For a valid alert the flow looks for an open incident with the same correlation id: if there is one it adds a work note, otherwise it creates a new incident for the assignment group Warehouse Systems. The user and the secret come from properties. Plan for ServiceNow being down, rejected credentials, rate limits and an incident closed between the lookup and the update.',
  checks: [
    chk('Project files', 'global.xml holds the configuration: configuration-properties for config.yaml and the global error handler reference', { in: 'global.xml', has: r`<configuration-properties[^>]*config\.yaml.*defaultErrorHandler-ref=|defaultErrorHandler-ref=.*<configuration-properties[^>]*config\.yaml` }),
    chk('Project files', 'alerts.xml holds the flow post-alert-flow', { in: 'alerts.xml', has: r`<flow\s+name="post-alert-flow"` }),
    chk('Project files', 'incidents.xml holds the sub-flows validate-alert, find-open-incident, add-work-note and create-incident', { in: 'incidents.xml', has: r`<sub-flow\s+name="validate-alert".*<sub-flow\s+name="find-open-incident".*<sub-flow\s+name="add-work-note".*<sub-flow\s+name="create-incident"` }),
    chk('Project files', 'error-handling.xml holds the global error handler Global_Error_Handler', { in: 'error-handling.xml', has: r`<error-handler\s+name="Global_Error_Handler"` }),
    chk('Global configuration', 'An HTTP listener config Alerts_Listener on the port from the property http.port', { in: 'global.xml', has: r`<http:listener-config\s+name="Alerts_Listener".*\$\{http\.port\}` }),
    chk('Global configuration', 'A ServiceNow HTTP request config with basic authentication: user from a property, password as the secure property snow.password, host from snow.instance', { in: 'global.xml', has: r`<http:request-config.*\$\{snow\.instance\}.*<http:basic-authentication[^>]*\$\{snow\.username\}[^>]*\$\{secure::snow\.password\}` }),
    chk('Flow post-alert-flow', 'Flow post-alert-flow has an HTTP listener on /alerts for POST whose response status comes from the variable httpStatus', { flow: 'post-alert-flow', has: r`<http:listener[^>]*/alerts.*<http:response[^>]*httpStatus` }),
    chk('Flow post-alert-flow', 'It keeps the alert in a variable and calls validate-alert and find-open-incident', { flow: 'post-alert-flow', has: r`<set-variable[^>]*alert.*<flow-ref\s+name="validate-alert".*<flow-ref\s+name="find-open-incident"` }),
    chk('Flow post-alert-flow', 'A choice adds a work note with add-work-note when an open incident exists and calls create-incident when there is none', { flow: 'post-alert-flow', has: r`<choice>.*<flow-ref\s+name="add-work-note".*<otherwise>.*<flow-ref\s+name="create-incident"` }),
    chk('Sub-flows', 'Sub-flow find-open-incident looks in the Table API (GET /api/now/table/incident) for an active incident with the same correlation_id', { flow: 'find-open-incident', has: r`<http:request[^>]*/api/now/table/incident.*correlation_id` }),
    chk('Sub-flows', 'Sub-flow add-work-note sends PATCH to /api/now/table/incident/{id} with a work_notes field', { flow: 'add-work-note', has: r`<http:request[^>]*PATCH[^>]*/api/now/table/incident/\{id\}.*work_notes|<http:request[^>]*/api/now/table/incident/\{id\}[^>]*PATCH.*work_notes` }),
    chk('Sub-flows', 'Sub-flow create-incident posts a new incident with short_description, correlation_id and the assignment_group from the property snow.assignmentGroup', { flow: 'create-incident', has: r`<http:request[^>]*POST.*short_description.*correlation_id.*assignment_group.*snow\.assignmentGroup` }),
    chk('Failure scenarios', 'Alert without key or summary: validate-alert raises the error APP:INVALID_ALERT', { flow: 'validate-alert', has: r`<raise-error[^>]*APP:INVALID_ALERT` }),
    chk('Failure scenarios', 'Alert without key or summary: the global handler logs a WARN line and answers 400 (on-error-continue for APP:INVALID_ALERT)', { in: 'error-handling.xml', has: r`<on-error-continue[^>]*APP:INVALID_ALERT.*<logger[^>]*WARN.*400` }),
    chk('Failure scenarios', 'ServiceNow down, credentials rejected or rate limited: the global handler logs it at ERROR and answers 502 (HTTP:CONNECTIVITY, HTTP:UNAUTHORIZED, HTTP:TOO_MANY_REQUESTS among the types)', { in: 'error-handling.xml', has: r`<on-error-continue[^>]*HTTP:CONNECTIVITY[^>]*HTTP:UNAUTHORIZED[^>]*>.*<logger[^>]*ERROR.*502|<on-error-continue[^>]*HTTP:UNAUTHORIZED[^>]*HTTP:CONNECTIVITY[^>]*>.*<logger[^>]*ERROR.*502` }),
    chk('Failure scenarios', 'Rate limit or slow answers: the lookup in find-open-incident runs in until-successful with retries and a wait from properties', { flow: 'find-open-incident', has: r`<until-successful[^>]*maxRetries=.*<http:request` }),
    chk('Failure scenarios', 'Incident closed between lookup and update: add-work-note catches HTTP:NOT_FOUND and opens a new incident with create-incident', { flow: 'add-work-note', has: r`<on-error-continue[^>]*HTTP:NOT_FOUND.*<flow-ref\s+name="create-incident"` }),
    chk('Properties', 'config.yaml has snow: instance, username and assignmentGroup Warehouse Systems', { in: 'config.yaml', has: r`snow:.*instance:.*username:.*assignmentGroup:\s*"?Warehouse Systems` }),
    chk('Properties', 'config.yaml has timeoutMs, retryCount and retryWaitMs for ServiceNow', { in: 'config.yaml', has: r`snow:.*timeoutMs:.*retryCount:.*retryWaitMs:` }),
  ],
  fixedFiles: {
    [`${R}global.xml`]: snowGlobal,
    [`${R}alerts.xml`]: snowAlerts,
    [`${R}incidents.xml`]: snowIncidents,
    [`${R}error-handling.xml`]: snowErrors,
    [CFG]: snowYaml,
  },
}

// ---------------------------------------------------------------------------------------------------------------------
// p-snowflake-setup: WMS stock to Snowflake
const sflGlobal = mule(
  ['ee', 'http', 'db', 'os', 'secure-properties'],
  `  ${props}
  ${secure}
  <configuration defaultErrorHandler-ref="Global_Error_Handler" />
  <os:object-store name="Load_Reject_Store" persistent="true" />

  <db:config name="Snowflake_Config">
    <db:generic-connection url="jdbc:snowflake://§{snowflake.account}.snowflakecomputing.com/?warehouse=§{snowflake.warehouse}&amp;db=§{snowflake.database}&amp;schema=§{snowflake.schema}&amp;role=§{snowflake.role}"
        driverClassName="net.snowflake.client.jdbc.SnowflakeDriver" user="§{snowflake.user}">
      <reconnection><reconnect frequency="§{snowflake.retryWaitMs}" count="§{snowflake.retryCount}" /></reconnection>
      <db:connection-properties>
        <db:connection-property key="private_key_base64" value="§{secure::snowflake.privateKey}" />
      </db:connection-properties>
    </db:generic-connection>
  </db:config>
  <http:request-config name="WMS_Config" responseTimeout="§{wms.timeoutMs}">
    <http:request-connection host="§{wms.host}" protocol="HTTPS" port="443" />
  </http:request-config>
  ${startup('stock loader')}`,
)
const sflLoad = mule(
  ['ee'],
  `  <flow name="stock-snapshot-flow">
    <scheduler><scheduling-strategy><fixed-frequency frequency="§{snapshot.frequencyMinutes}" timeUnit="MINUTES" /></scheduling-strategy></scheduler>
    ${L('INFO', "'stock snapshot started'")}
    <flow-ref name="read-wms-stock" />
    <choice>
      <when expression="#[isEmpty(payload.levels)]">
        ${L('WARN', "'WMS returned no stock levels, nothing is loaded'")}
      </when>
      <otherwise>
        <flow-ref name="build-csv-snapshot" />
        <flow-ref name="put-to-stage" />
        <flow-ref name="copy-into-stock-levels" />
        <flow-ref name="check-load-result" />
      </otherwise>
    </choice>
    <error-handler>
      <on-error-propagate type="ANY">
        ${L('ERROR', "'Stock load failed: ' ++ (error.description default '')")}
      </on-error-propagate>
    </error-handler>
  </flow>`,
)
const sflSteps = mule(
  ['ee', 'http', 'db', 'os'],
  `  <sub-flow name="read-wms-stock">
    <until-successful ${retries('wms')}>
      <http:request config-ref="WMS_Config" method="GET" path="/stock-levels" />
    </until-successful>
  </sub-flow>

  <sub-flow name="build-csv-snapshot">
    ${dw(`payload.levels map (l) -> {
  SKU: l.sku,
  WAREHOUSE_CODE: l.site,
  QTY: l.onHand as Number,
  SNAPSHOT_AT: now() as String { format: "yyyy-MM-dd HH:mm:ss" }
}`, 'application/csv header=true')}
    <set-variable variableName="fileName" value="#['stock-' ++ (now() as Number) ++ '.csv']" />
  </sub-flow>

  <sub-flow name="put-to-stage">
    <db:execute-script config-ref="Snowflake_Config" doc:name="PUT to stage">
      <db:sql>PUT file:///tmp/#[vars.fileName] @§{snowflake.database}.§{snowflake.schema}.STOCK_STAGE AUTO_COMPRESS = TRUE</db:sql>
    </db:execute-script>
  </sub-flow>

  <sub-flow name="copy-into-stock-levels">
    <db:select config-ref="Snowflake_Config" doc:name="COPY INTO">
      <db:sql>COPY INTO STOCK_LEVELS FROM @STOCK_STAGE ON_ERROR = CONTINUE</db:sql>
    </db:select>
  </sub-flow>

  <sub-flow name="check-load-result">
    ${L('INFO', "'Stock snapshot loaded: ' ++ (payload[0].rows_loaded default 0) ++ ' rows'")}
    <choice>
      <when expression="#[(payload[0].errors_seen default 0) > 0]">
        <flow-ref name="keep-rejected-rows" />
        <raise-error type="APP:ROWS_REJECTED" description="Rows of the snapshot were rejected by COPY INTO" />
      </when>
    </choice>
  </sub-flow>

  <sub-flow name="keep-rejected-rows">
    <db:select config-ref="Snowflake_Config" doc:name="VALIDATE">
      <db:sql>SELECT * FROM TABLE(VALIDATE(STOCK_LEVELS, JOB_ID => '_last'))</db:sql>
    </db:select>
    <os:store key="#['rejected-' ++ vars.fileName]" objectStore="Load_Reject_Store"><os:value>#[payload]</os:value></os:store>
    ${L('WARN', "'Rejected rows of ' ++ vars.fileName ++ ' kept for review'")}
  </sub-flow>`,
)
const sflErrors = mule(
  [],
  `  <error-handler name="Global_Error_Handler">
    <on-error-propagate type="APP:ROWS_REJECTED">
      <flow-ref name="log-error" />
    </on-error-propagate>
    <on-error-propagate type="DB:CONNECTIVITY, DB:QUERY_EXECUTION">
      <flow-ref name="log-error" />
      ${L('ERROR', "'Snowflake not reachable or the statement failed'")}
    </on-error-propagate>
    <on-error-propagate type="MULE:RETRY_EXHAUSTED, HTTP:CONNECTIVITY, HTTP:TIMEOUT">
      <flow-ref name="log-error" />
      ${L('ERROR', "'WMS not reachable'")}
    </on-error-propagate>
    <on-error-propagate type="ANY">
      <flow-ref name="log-error" />
    </on-error-propagate>
  </error-handler>

  <sub-flow name="log-error">
    ${L('ERROR', "'Error ' ++ (error.errorType.namespace default '') ++ ':' ++ (error.errorType.identifier default '') ++ ' ' ++ (error.description default '')")}
  </sub-flow>`,
)
const sflYaml = `http:
  port: "8081"
snapshot:
  frequencyMinutes: 15
  stage: "STOCK_STAGE"
  table: "STOCK_LEVELS"
wms:
  host: "wms.brightmart.example"
  timeoutMs: 30000
  retryCount: 3
  retryWaitMs: 5000
snowflake:
  account: "brightmart-eu1"
  warehouse: "STOCK_WH"
  database: "BRIGHTMART_DW"
  schema: "SUPPLY"
  role: "STOCK_LOADER"
  user: "MULE_STOCK_SVC"
  retryCount: 3
  retryWaitMs: 5000
`
const sfl = {
  brief:
    'Supply chain wants the stock of the two distribution centres in Snowflake every 15 minutes for the replenishment dashboards. The team expects a project with a global file for the Snowflake and WMS connections, a file with the snapshot flow, a file with the sub-flows for each step of the load, an error handling file and a properties file. The flow reads the stock from the WMS, writes a CSV with the columns SKU, WAREHOUSE_CODE, QTY and SNAPSHOT_AT, puts it into the internal stage STOCK_STAGE and runs COPY INTO STOCK_LEVELS. The service user logs in with a private key held as a secure property. The number of loaded rows is logged. Plan for the WMS being down, an empty answer, Snowflake being unreachable, and a file with bad rows: the good rows stay loaded and the rejected rows are kept.',
  checks: [
    chk('Project files', 'global.xml holds the configuration: configuration-properties for config.yaml and the global error handler reference', { in: 'global.xml', has: r`<configuration-properties[^>]*config\.yaml.*defaultErrorHandler-ref=|defaultErrorHandler-ref=.*<configuration-properties[^>]*config\.yaml` }),
    chk('Project files', 'stock-load.xml holds the flow stock-snapshot-flow', { in: 'stock-load.xml', has: r`<flow\s+name="stock-snapshot-flow"` }),
    chk('Project files', 'snowflake-steps.xml holds the sub-flows read-wms-stock, build-csv-snapshot, put-to-stage, copy-into-stock-levels, check-load-result and keep-rejected-rows', { in: 'snowflake-steps.xml', has: r`<sub-flow\s+name="read-wms-stock".*<sub-flow\s+name="build-csv-snapshot".*<sub-flow\s+name="put-to-stage".*<sub-flow\s+name="copy-into-stock-levels".*<sub-flow\s+name="check-load-result".*<sub-flow\s+name="keep-rejected-rows"` }),
    chk('Project files', 'error-handling.xml holds the global error handler Global_Error_Handler', { in: 'error-handling.xml', has: r`<error-handler\s+name="Global_Error_Handler"` }),
    chk('Global configuration', 'A database config Snowflake_Config with a generic connection to the Snowflake JDBC URL (account, warehouse, database, schema and role from properties) and the private key as the secure property snowflake.privateKey', { in: 'global.xml', has: r`<db:generic-connection[^>]*jdbc:snowflake://.*\$\{secure::snowflake\.privateKey\}` }),
    chk('Global configuration', 'A reconnection strategy on the Snowflake connection', { in: 'global.xml', has: r`<db:generic-connection.*<reconnection` }),
    chk('Global configuration', 'An HTTP request config WMS_Config with the host from the property wms.host', { in: 'global.xml', has: r`<http:request-config\s+name="WMS_Config".*\$\{wms\.host\}` }),
    chk('Flow stock-snapshot-flow', 'Flow stock-snapshot-flow starts with a scheduler every 15 minutes (timeUnit MINUTES, the number from the property snapshot.frequencyMinutes)', { flow: 'stock-snapshot-flow', has: r`<scheduler>.*<fixed-frequency[^>]*MINUTES` }),
    chk('Flow stock-snapshot-flow', 'It runs read-wms-stock, build-csv-snapshot, put-to-stage, copy-into-stock-levels and check-load-result in this order with flow-ref', { flow: 'stock-snapshot-flow', has: r`<flow-ref\s+name="read-wms-stock".*<flow-ref\s+name="build-csv-snapshot".*<flow-ref\s+name="put-to-stage".*<flow-ref\s+name="copy-into-stock-levels".*<flow-ref\s+name="check-load-result"` }),
    chk('Sub-flows', 'Sub-flow read-wms-stock reads GET /stock-levels from the WMS', { flow: 'read-wms-stock', has: r`<http:request[^>]*/stock-levels` }),
    chk('Sub-flows', 'Sub-flow build-csv-snapshot writes CSV with a header and the columns SKU, WAREHOUSE_CODE, QTY and SNAPSHOT_AT', { flow: 'build-csv-snapshot', has: r`application/csv.*SKU.*WAREHOUSE_CODE.*QTY.*SNAPSHOT_AT` }),
    chk('Sub-flows', 'Sub-flow put-to-stage runs a PUT statement for the stage STOCK_STAGE', { flow: 'put-to-stage', has: r`<db:sql>\s*PUT .*STOCK_STAGE` }),
    chk('Sub-flows', 'Sub-flow copy-into-stock-levels runs COPY INTO STOCK_LEVELS from the stage with ON_ERROR = CONTINUE', { flow: 'copy-into-stock-levels', has: r`COPY INTO STOCK_LEVELS FROM @STOCK_STAGE.*ON_ERROR\s*=\s*CONTINUE` }),
    chk('Sub-flows', 'Sub-flow check-load-result logs the number of rows loaded', { flow: 'check-load-result', has: r`<logger.*rows_loaded` }),
    chk('Failure scenarios', 'WMS down: the call in read-wms-stock runs in until-successful with retries and a wait from properties', { flow: 'read-wms-stock', has: r`<until-successful[^>]*maxRetries=.*<http:request` }),
    chk('Failure scenarios', 'WMS answers with no stock levels: the flow logs a WARN line and does not build or load a file', { flow: 'stock-snapshot-flow', has: r`<when[^>]*isEmpty\(payload\.levels\).*<logger[^>]*WARN.*<otherwise>.*<flow-ref\s+name="build-csv-snapshot"` }),
    chk('Failure scenarios', 'Bad rows: keep-rejected-rows reads the rejected rows with VALIDATE and keeps them in the Object Store', { flow: 'keep-rejected-rows', has: r`VALIDATE\(STOCK_LEVELS.*<os:store` }),
    chk('Failure scenarios', 'Bad rows: when errors_seen is above 0 the run keeps the rows and raises the error APP:ROWS_REJECTED', { flow: 'check-load-result', has: r`errors_seen.*<flow-ref\s+name="keep-rejected-rows".*<raise-error[^>]*APP:ROWS_REJECTED` }),
    chk('Failure scenarios', 'Snowflake not reachable: the global handler logs it at ERROR and propagates DB:CONNECTIVITY', { in: 'error-handling.xml', has: r`<on-error-propagate[^>]*DB:CONNECTIVITY.*<logger[^>]*ERROR` }),
    chk('Failure scenarios', 'Any failure of the run is logged at ERROR and raised by on-error-propagate in stock-snapshot-flow so the alert fires', { flow: 'stock-snapshot-flow', has: r`<error-handler>.*<on-error-propagate.*<logger[^>]*ERROR` }),
    chk('Properties', 'config.yaml has snapshot: frequencyMinutes 15, the stage STOCK_STAGE and the table STOCK_LEVELS', { in: 'config.yaml', has: r`snapshot:.*frequencyMinutes:\s*15.*stage:\s*"?STOCK_STAGE.*table:\s*"?STOCK_LEVELS` }),
    chk('Properties', 'config.yaml has the Snowflake settings: account, warehouse, database, schema, role and user', { in: 'config.yaml', has: r`snowflake:.*account:.*warehouse:.*database:.*schema:.*role:.*user:` }),
    chk('Properties', 'config.yaml has wms: host, timeoutMs, retryCount and retryWaitMs', { in: 'config.yaml', has: r`wms:.*host:.*timeoutMs:.*retryCount:.*retryWaitMs:` }),
  ],
  fixedFiles: {
    [`${R}global.xml`]: sflGlobal,
    [`${R}stock-load.xml`]: sflLoad,
    [`${R}snowflake-steps.xml`]: sflSteps,
    [`${R}error-handling.xml`]: sflErrors,
    [CFG]: sflYaml,
  },
}

// ---------------------------------------------------------------------------------------------------------------------
// p-aws-setup: proof of delivery to S3 and SQS
const awsGlobal = mule(
  ['ee', 'http', 's3', 'sqs', 'secure-properties'],
  `  ${props}
  ${secure}
  <configuration defaultErrorHandler-ref="Global_Error_Handler" />

  <http:listener-config name="Pod_Listener">
    <http:listener-connection host="0.0.0.0" port="§{http.port}" />
  </http:listener-config>
  <s3:config name="S3_Config">
    <s3:connection accessKey="§{aws.accessKeyId}" secretKey="§{secure::aws.secretAccessKey}" region="§{aws.region}" />
  </s3:config>
  <sqs:config name="SQS_Config">
    <sqs:basic-connection accessKey="§{aws.accessKeyId}" secretKey="§{secure::aws.secretAccessKey}" region="§{aws.region}" />
  </sqs:config>
  <http:request-config name="Order_System_Config" responseTimeout="§{orders.timeoutMs}">
    <http:request-connection host="§{orders.host}" protocol="HTTPS" port="443" />
  </http:request-config>
  ${startup('POD bridge')}`,
)
const awsReceive = mule(
  ['ee', 'http', 's3', 'sqs'],
  `  <flow name="pod-receive-flow">
    <http:listener config-ref="Pod_Listener" path="/pod" allowedMethods="POST">
      <http:response statusCode="#[vars.httpStatus default 201]" />
    </http:listener>
    <set-variable variableName="shipment" value="#[payload.shipment]" />
    <set-variable variableName="pod" value="#[payload]" />
    ${L('INFO', "'POD received for ' ++ (vars.shipment default 'unknown shipment')")}
    <choice>
      <when expression="#[isEmpty(vars.shipment)]">
        <raise-error type="APP:INVALID_POD" description="shipment is required" />
      </when>
    </choice>
    <flow-ref name="store-pod-in-s3" />
    <flow-ref name="publish-pod-event" />
    ${L('INFO', "'POD stored for ' ++ vars.shipment")}
    ${dw(`{ status: "stored", shipment: vars.shipment }`)}
    <set-variable variableName="httpStatus" value="201" />
  </flow>

  <sub-flow name="store-pod-in-s3">
    <s3:put-object config-ref="S3_Config" bucketName="§{s3.bucket}" key="#['pod/' ++ (now() as String { format: 'yyyy/MM/dd' }) ++ '/' ++ vars.shipment ++ '.json']"
        serverSideEncryption="aws:kms">
      <s3:content>#[vars.pod]</s3:content>
    </s3:put-object>
  </sub-flow>

  <sub-flow name="publish-pod-event">
    ${dw(`{ "type": "PodReceived", "shipment": vars.shipment, "at": now() }`)}
    <sqs:send-message config-ref="SQS_Config" queueUrl="§{sqs.queueUrl}" />
  </sub-flow>`,
)
const awsDelivered = mule(
  ['ee', 'http', 'sqs'],
  `  <flow name="pod-delivered-flow">
    <sqs:receivemessages config-ref="SQS_Config" queueUrl="§{sqs.queueUrl}" visibilityTimeout="§{sqs.visibilityTimeout}" numberOfMessages="§{sqs.numberOfMessages}" preserveMessages="true" />
    <set-variable variableName="receiptHandle" value="#[attributes.receiptHandle]" />
    <flow-ref name="read-pod-event" />
    <flow-ref name="mark-order-delivered" />
    <sqs:delete-message config-ref="SQS_Config" queueUrl="§{sqs.queueUrl}" receiptHandle="#[vars.receiptHandle]" />
    ${L('INFO', "'Order ' ++ vars.shipment ++ ' marked delivered, message removed'")}
    <error-handler>
      <on-error-propagate type="ANY">
        ${L('ERROR', "'Event left on the queue: ' ++ (error.description default '')")}
      </on-error-propagate>
    </error-handler>
  </flow>

  <sub-flow name="read-pod-event">
    ${dw(`if (payload.type == "PodReceived") payload else fail("Not a PodReceived event")`)}
  </sub-flow>

  <sub-flow name="mark-order-delivered">
    <set-variable variableName="shipment" value="#[payload.shipment]" />
    <try>
      <http:request config-ref="Order_System_Config" method="PUT" path="/orders/{shipment}/delivered">
        <http:uri-params>#[{ shipment: vars.shipment }]</http:uri-params>
      </http:request>
      <error-handler>
        <on-error-propagate type="HTTP:NOT_FOUND">
          ${L('ERROR', "'Order of shipment ' ++ vars.shipment ++ ' is unknown, the message stays for the dead-letter queue'")}
        </on-error-propagate>
      </error-handler>
    </try>
  </sub-flow>`,
)
const awsErrors = mule(
  ['ee'],
  `  <error-handler name="Global_Error_Handler">
    <on-error-continue type="APP:INVALID_POD">
      ${L('WARN', "'POD rejected: ' ++ (error.description default '')")}
      <set-variable variableName="httpStatus" value="400" />
      ${dw(`{ error: error.description }`)}
    </on-error-continue>
    <on-error-continue type="S3:CONNECTIVITY, MULE:RETRY_EXHAUSTED">
      ${L('ERROR', "'S3 not reachable, nothing is queued for ' ++ (vars.shipment default 'n/a')")}
      <set-variable variableName="httpStatus" value="503" />
      ${dw(`{ error: "storage not available, send the POD again" }`)}
    </on-error-continue>
    <on-error-continue type="SQS:CONNECTIVITY">
      ${L('ERROR', "'POD of ' ++ vars.shipment ++ ' is in S3 but the event was not sent'")}
      <set-variable variableName="httpStatus" value="502" />
      ${dw(`{ error: "event not queued" }`)}
    </on-error-continue>
    <on-error-propagate type="ANY">
      ${L('ERROR', "'Unexpected error: ' ++ (error.description default '')")}
      <flow-ref name="log-error-type" />
    </on-error-propagate>
  </error-handler>

  <sub-flow name="log-error-type">
    ${L('ERROR', "'Error type ' ++ (error.errorType.namespace default '') ++ ':' ++ (error.errorType.identifier default '')")}
  </sub-flow>`,
)
const awsYaml = `http:
  port: "8081"
aws:
  region: "us-east-2"
  accessKeyId: "AKIABRIGHTMARTPOD"
s3:
  bucket: "brightmart-pod-archive"
sqs:
  queueUrl: "https://sqs.us-east-2.amazonaws.com/210987654321/brightmart-pod-events"
  visibilityTimeout: 60
  numberOfMessages: 5
  maxReceives: 3
orders:
  host: "orders.brightmart.example"
  timeoutMs: 10000
`
const aws = {
  brief:
    'The carrier Swiftline Freight posts a proof of delivery for every parcel. The bridge stores each one in S3 and puts an event on SQS, and a listener in the same app marks the order delivered. The team expects a project with a global file for the listener, S3, SQS and order system configuration, a file for the receiving flow and its sub-flows, a file for the delivered flow, an error handling file and a properties file. POST /pod writes the document to the bucket under pod/ with the date and the shipment number in the key, sends a PodReceived event and answers 201. The queue listener marks the order delivered and only then removes the message. Plan for a missing shipment number, S3 or SQS being down, an event that cannot be read, and an order the system does not know: those messages stay on the queue so the redrive policy can move them to the dead-letter queue after 3 receives.',
  checks: [
    chk('Project files', 'global.xml holds the configuration: configuration-properties for config.yaml and the global error handler reference', { in: 'global.xml', has: r`<configuration-properties[^>]*config\.yaml.*defaultErrorHandler-ref=|defaultErrorHandler-ref=.*<configuration-properties[^>]*config\.yaml` }),
    chk('Project files', 'pod-receive.xml holds the flow pod-receive-flow and the sub-flows store-pod-in-s3 and publish-pod-event', { in: 'pod-receive.xml', has: r`<flow\s+name="pod-receive-flow".*<sub-flow\s+name="store-pod-in-s3".*<sub-flow\s+name="publish-pod-event"` }),
    chk('Project files', 'pod-delivered.xml holds the flow pod-delivered-flow and the sub-flows read-pod-event and mark-order-delivered', { in: 'pod-delivered.xml', has: r`<flow\s+name="pod-delivered-flow".*<sub-flow\s+name="read-pod-event".*<sub-flow\s+name="mark-order-delivered"` }),
    chk('Project files', 'error-handling.xml holds the global error handler Global_Error_Handler', { in: 'error-handling.xml', has: r`<error-handler\s+name="Global_Error_Handler"` }),
    chk('Global configuration', 'An HTTP listener config Pod_Listener on the port from the property http.port', { in: 'global.xml', has: r`<http:listener-config\s+name="Pod_Listener".*\$\{http\.port\}` }),
    chk('Global configuration', 'An S3 config and an SQS config with the access key from a property and the secret key as the secure property aws.secretAccessKey', { in: 'global.xml', has: r`<s3:connection[^>]*\$\{secure::aws\.secretAccessKey\}.*<sqs:basic-connection[^>]*\$\{secure::aws\.secretAccessKey\}` }),
    chk('Global configuration', 'An HTTP request config Order_System_Config with the host from the property orders.host', { in: 'global.xml', has: r`<http:request-config\s+name="Order_System_Config".*\$\{orders\.host\}` }),
    chk('Flow pod-receive-flow', 'Flow pod-receive-flow has an HTTP listener on /pod for POST and answers 201 by default (the status from the variable httpStatus)', { flow: 'pod-receive-flow', has: r`<http:listener[^>]*/pod.*<http:response[^>]*httpStatus default 201` }),
    chk('Flow pod-receive-flow', 'It keeps the shipment number from the body in a variable, then calls store-pod-in-s3 and publish-pod-event in this order', { flow: 'pod-receive-flow', has: r`<set-variable[^>]*shipment.*<flow-ref\s+name="store-pod-in-s3".*<flow-ref\s+name="publish-pod-event"` }),
    chk('Flow pod-delivered-flow', 'Flow pod-delivered-flow starts with the SQS source sqs:receivemessages (preserveMessages true, so only the delete removes a message) on the queue from the property sqs.queueUrl and keeps the receipt handle in a variable', { flow: 'pod-delivered-flow', has: r`<sqs:receivemessages[^>]*sqs\.queueUrl.*<set-variable[^>]*receiptHandle` }),
    chk('Flow pod-delivered-flow', 'It reads the event, marks the order delivered and only then removes the message with sqs:delete-message', { flow: 'pod-delivered-flow', has: r`<flow-ref\s+name="read-pod-event".*<flow-ref\s+name="mark-order-delivered".*<sqs:delete-message` }),
    chk('Sub-flows', 'Sub-flow store-pod-in-s3 writes the document with s3:put-object to the bucket from s3.bucket under a key that starts with pod/', { flow: 'store-pod-in-s3', has: r`<s3:put-object[^>]*s3\.bucket[^>]*pod/|<s3:put-object[^>]*pod/[^>]*s3\.bucket` }),
    chk('Sub-flows', 'Sub-flow publish-pod-event builds the PodReceived event with DataWeave and sends it with sqs:send-message', { flow: 'publish-pod-event', has: r`<ee:transform.*PodReceived.*<sqs:send-message` }),
    chk('Sub-flows', 'Sub-flow read-pod-event accepts only the type PodReceived and fails for any other message', { flow: 'read-pod-event', has: r`PodReceived.*fail\(` }),
    chk('Sub-flows', 'Sub-flow mark-order-delivered calls PUT /orders/{shipment}/delivered on the order system', { flow: 'mark-order-delivered', has: r`<http:request[^>]*PUT[^>]*/orders/\{shipment\}/delivered|<http:request[^>]*/orders/\{shipment\}/delivered[^>]*PUT` }),
    chk('Failure scenarios', 'POD without shipment number: pod-receive-flow raises APP:INVALID_POD and the global handler answers 400 with a WARN log', { in: 'error-handling.xml', has: r`<on-error-continue[^>]*APP:INVALID_POD.*<logger[^>]*WARN.*400` }),
    chk('Failure scenarios', 'S3 not reachable: the global handler logs it at ERROR and answers 503, and nothing is put on the queue', { in: 'error-handling.xml', has: r`<on-error-continue[^>]*S3:CONNECTIVITY.*<logger[^>]*ERROR.*503` }),
    chk('Failure scenarios', 'SQS not reachable after the document is stored: the global handler logs it with the shipment and answers 502', { in: 'error-handling.xml', has: r`<on-error-continue[^>]*SQS:CONNECTIVITY.*<logger[^>]*ERROR.*502` }),
    chk('Failure scenarios', 'Event that is not a PodReceived: pod-delivered-flow has an on-error-propagate that logs the error and does not remove the message, so the redrive policy takes over', { flow: 'pod-delivered-flow', has: r`<error-handler>.*<on-error-propagate.*<logger[^>]*ERROR` }),
    chk('Failure scenarios', 'Order unknown to the order system: mark-order-delivered catches HTTP:NOT_FOUND, logs it and propagates', { flow: 'mark-order-delivered', has: r`<on-error-propagate[^>]*HTTP:NOT_FOUND.*<logger[^>]*ERROR` }),
    chk('Properties', 'config.yaml has aws: region and accessKeyId, and s3: bucket', { in: 'config.yaml', has: r`aws:.*region:.*accessKeyId:.*s3:.*bucket:` }),
    chk('Properties', 'config.yaml has the queue settings under sqs: queueUrl, visibilityTimeout, numberOfMessages and maxReceives 3', { in: 'config.yaml', has: r`sqs:.*queueUrl:.*visibilityTimeout:.*numberOfMessages:.*maxReceives:\s*3` }),
    chk('Properties', 'config.yaml has orders: host and timeoutMs', { in: 'config.yaml', has: r`orders:.*host:.*timeoutMs:` }),
  ],
  fixedFiles: {
    [`${R}global.xml`]: awsGlobal,
    [`${R}pod-receive.xml`]: awsReceive,
    [`${R}pod-delivered.xml`]: awsDelivered,
    [`${R}error-handling.xml`]: awsErrors,
    [CFG]: awsYaml,
  },
}

// ---------------------------------------------------------------------------------------------------------------------
// p-graph-setup: customers to Dataverse, contracts to SharePoint
const grGlobal = mule(
  ['ee', 'http', 'os', 'oauth', 'secure-properties'],
  `  ${props}
  ${secure}
  <configuration defaultErrorHandler-ref="Global_Error_Handler" />
  <os:object-store name="Rejected_Store" persistent="true" />

  <http:listener-config name="Bridge_Listener">
    <http:listener-connection host="0.0.0.0" port="§{http.port}" />
  </http:listener-config>
  <http:request-config name="Dataverse_Config" responseTimeout="§{dataverse.timeoutMs}">
    <http:request-connection host="§{dataverse.host}" protocol="HTTPS" port="443">
      <http:authentication>
        <oauth:client-credentials-grant-type tokenUrl="https://login.microsoftonline.com/§{azure.tenantId}/oauth2/v2.0/token"
            clientId="§{azure.clientId}" clientSecret="§{secure::azure.clientSecret}" scopes="§{dataverse.url}/.default" />
      </http:authentication>
    </http:request-connection>
  </http:request-config>
  <http:request-config name="Graph_Config" responseTimeout="§{graph.timeoutMs}">
    <http:request-connection host="graph.microsoft.com" protocol="HTTPS" port="443">
      <http:authentication>
        <oauth:client-credentials-grant-type tokenUrl="https://login.microsoftonline.com/§{azure.tenantId}/oauth2/v2.0/token"
            clientId="§{azure.clientId}" clientSecret="§{secure::azure.clientSecret}" scopes="https://graph.microsoft.com/.default" />
      </http:authentication>
    </http:request-connection>
  </http:request-config>
  ${startup('D365 customer bridge')}`,
)
const grCustomers = mule(
  ['ee', 'http', 'os'],
  `  <flow name="customer-upsert-flow">
    <http:listener config-ref="Bridge_Listener" path="/customers" allowedMethods="POST">
      <http:response statusCode="#[vars.httpStatus default 200]" />
    </http:listener>
    <set-variable variableName="customer" value="#[payload]" />
    ${L('INFO', "'Customer ' ++ (vars.customer.accountNumber default 'without number')")}
    <flow-ref name="validate-customer" />
    <flow-ref name="map-customer-to-account" />
    <flow-ref name="upsert-account" />
    ${L('INFO', "'Account upserted: ' ++ vars.customer.accountNumber")}
  </flow>

  <sub-flow name="validate-customer">
    <choice>
      <when expression="#[isEmpty(vars.customer.accountNumber) or sizeOf(vars.customer.accountNumber) > p('dataverse.maxAccountNumberLength') as Number]">
        <raise-error type="APP:INVALID_ACCOUNT_NUMBER" description="accountNumber is missing or longer than 20 characters" />
      </when>
    </choice>
  </sub-flow>

  <sub-flow name="map-customer-to-account">
    ${dw(`{ name: payload.name, address1_city: payload.city, accountnumber: payload.accountNumber }`)}
  </sub-flow>

  <sub-flow name="upsert-account">
    <try>
      <http:request config-ref="Dataverse_Config" method="PATCH" path="#['/api/data/v9.2/accounts(accountnumber=%27' ++ vars.customer.accountNumber ++ '%27)']" />
      <error-handler>
        <on-error-continue type="HTTP:TOO_MANY_REQUESTS">
          ${L('WARN', "'Dataverse limit reached, backing off before the next try'")}
          <until-successful ${retries('dataverse')}>
            <http:request config-ref="Dataverse_Config" method="PATCH" path="#['/api/data/v9.2/accounts(accountnumber=%27' ++ vars.customer.accountNumber ++ '%27)']" />
          </until-successful>
        </on-error-continue>
      </error-handler>
    </try>
  </sub-flow>`,
)
const grContracts = mule(
  ['ee', 'http'],
  `  <flow name="contract-upload-flow">
    <http:listener config-ref="Bridge_Listener" path="/customers/{accountNumber}/contract" allowedMethods="POST">
      <http:response statusCode="#[vars.httpStatus default 201]" />
    </http:listener>
    <set-variable variableName="accountNumber" value="#[attributes.uriParams.accountNumber]" />
    <set-variable variableName="file" value="#[payload.file]" />
    <set-variable variableName="size" value="#[sizeOf(payload.content default '')]" />
    <choice>
      <when expression="#[vars.size > (p('graph.maxUploadBytes') as Number)]">
        <raise-error type="APP:FILE_TOO_LARGE" description="the contract is larger than a simple Graph upload allows" />
      </when>
    </choice>
    <flow-ref name="upload-contract-to-sharepoint" />
    ${L('INFO', "'Contract filed: ' ++ vars.file")}
    <set-variable variableName="httpStatus" value="201" />
  </flow>

  <sub-flow name="upload-contract-to-sharepoint">
    <http:request config-ref="Graph_Config" method="PUT" path="#['/v1.0/sites/' ++ p('sharepoint.siteId') ++ '/drives/' ++ p('sharepoint.driveId') ++ '/root:/' ++ vars.accountNumber ++ '/' ++ vars.file ++ ':/content']" />
  </sub-flow>`,
)
const grErrors = mule(
  ['ee', 'os'],
  `  <error-handler name="Global_Error_Handler">
    <on-error-continue type="APP:INVALID_ACCOUNT_NUMBER">
      ${L('WARN', "'Customer rejected: ' ++ (error.description default '')")}
      <os:store key="#['rejected-' ++ (vars.customer.accountNumber default 'unknown')]" objectStore="Rejected_Store"><os:value>#[vars.customer]</os:value></os:store>
      <set-variable variableName="httpStatus" value="400" />
      ${dw(`{ error: error.description }`)}
    </on-error-continue>
    <on-error-continue type="APP:FILE_TOO_LARGE">
      ${L('WARN', "'Contract too large for ' ++ vars.accountNumber")}
      <set-variable variableName="httpStatus" value="413" />
      ${dw(`{ error: error.description }`)}
    </on-error-continue>
    <on-error-continue type="HTTP:UNAUTHORIZED, HTTP:FORBIDDEN, HTTP:CONNECTIVITY, HTTP:TIMEOUT, MULE:RETRY_EXHAUSTED">
      ${L('ERROR', "'Dataverse or Graph call failed: ' ++ (error.description default '')")}
      <set-variable variableName="httpStatus" value="502" />
      ${dw(`{ error: "downstream system not available" }`)}
    </on-error-continue>
    <on-error-continue type="HTTP:NOT_FOUND">
      ${L('ERROR', "'Site, library or folder not found: ' ++ (error.description default '')")}
      <set-variable variableName="httpStatus" value="404" />
      ${dw(`{ error: "site or library not found" }`)}
    </on-error-continue>
    <on-error-propagate type="ANY">
      ${L('ERROR', "'Unexpected error: ' ++ (error.description default '')")}
      <flow-ref name="log-error-type" />
    </on-error-propagate>
  </error-handler>

  <sub-flow name="log-error-type">
    ${L('ERROR', "'Error type ' ++ (error.errorType.namespace default '') ++ ':' ++ (error.errorType.identifier default '')")}
  </sub-flow>`,
)
const grYaml = `http:
  port: "8081"
azure:
  tenantId: "11111111-2222-3333-4444-555555555555"
  clientId: "6f1c1c60-brightmart-d365"
dataverse:
  host: "brightmart.crm4.dynamics.com"
  url: "https://brightmart.crm4.dynamics.com"
  timeoutMs: 15000
  retryCount: 3
  retryWaitMs: 5000
  maxAccountNumberLength: 20
graph:
  timeoutMs: 20000
  maxUploadBytes: 4194304
sharepoint:
  site: "Sales"
  library: "Contracts"
  siteId: "brightmart.sharepoint.com,site-guid,web-guid"
  driveId: "b!contractsdrive"
`
const graph = {
  brief:
    'The CRM team wants the customers of the web shop in Dynamics 365 and their signed contracts in SharePoint. The team expects a project with a global file for the listener, the Dataverse and Graph connections and the Object Store, a file with the customer flow and its sub-flows, a file with the contract flow, an error handling file and a properties file. POST /customers writes the account to Dataverse with a PATCH on the alternate key accountnumber, so the same customer sent twice changes nothing. POST /customers/{accountNumber}/contract files the contract in the library Contracts of the site Sales through Microsoft Graph. Both systems use the client credentials grant with their own scope, with the secret as a secure property. Plan for an account number that is too long, Dataverse throttling, expired or refused tokens, a missing site, and a contract too large for a simple upload.',
  checks: [
    chk('Project files', 'global.xml holds the configuration: configuration-properties for config.yaml and the global error handler reference', { in: 'global.xml', has: r`<configuration-properties[^>]*config\.yaml.*defaultErrorHandler-ref=|defaultErrorHandler-ref=.*<configuration-properties[^>]*config\.yaml` }),
    chk('Project files', 'customers.xml holds the flow customer-upsert-flow and the sub-flows validate-customer, map-customer-to-account and upsert-account', { in: 'customers.xml', has: r`<flow\s+name="customer-upsert-flow".*<sub-flow\s+name="validate-customer".*<sub-flow\s+name="map-customer-to-account".*<sub-flow\s+name="upsert-account"` }),
    chk('Project files', 'contracts.xml holds the flow contract-upload-flow and the sub-flow upload-contract-to-sharepoint', { in: 'contracts.xml', has: r`<flow\s+name="contract-upload-flow".*<sub-flow\s+name="upload-contract-to-sharepoint"` }),
    chk('Project files', 'error-handling.xml holds the global error handler Global_Error_Handler', { in: 'error-handling.xml', has: r`<error-handler\s+name="Global_Error_Handler"` }),
    chk('Global configuration', 'An HTTP listener config Bridge_Listener on the port from the property http.port', { in: 'global.xml', has: r`<http:listener-config\s+name="Bridge_Listener".*\$\{http\.port\}` }),
    chk('Global configuration', 'Dataverse_Config with the client credentials grant: client id from a property, client secret as the secure property azure.clientSecret and the scope of the Dataverse URL', { in: 'global.xml', has: r`<http:request-config\s+name="Dataverse_Config".*<oauth:client-credentials-grant-type[^>]*\$\{secure::azure\.clientSecret\}[^>]*\$\{dataverse\.url\}` }),
    chk('Global configuration', 'Graph_Config with its own client credentials grant with the scope https://graph.microsoft.com/.default', { in: 'global.xml', has: r`<http:request-config\s+name="Graph_Config".*<oauth:client-credentials-grant-type[^>]*graph\.microsoft\.com/\.default` }),
    chk('Global configuration', 'A persistent Object Store config for the rejected customers', { in: 'global.xml', has: r`<os:object-store[^>]*persistent="true"` }),
    chk('Flow customer-upsert-flow', 'Flow customer-upsert-flow has an HTTP listener on /customers for POST and keeps the customer in a variable', { flow: 'customer-upsert-flow', has: r`<http:listener[^>]*/customers.*<set-variable[^>]*customer` }),
    chk('Flow customer-upsert-flow', 'It calls validate-customer, map-customer-to-account and upsert-account in this order', { flow: 'customer-upsert-flow', has: r`<flow-ref\s+name="validate-customer".*<flow-ref\s+name="map-customer-to-account".*<flow-ref\s+name="upsert-account"` }),
    chk('Flow contract-upload-flow', 'Flow contract-upload-flow has an HTTP listener on /customers/{accountNumber}/contract for POST and calls upload-contract-to-sharepoint', { flow: 'contract-upload-flow', has: r`<http:listener[^>]*/customers/\{accountNumber\}/contract.*<flow-ref\s+name="upload-contract-to-sharepoint"` }),
    chk('Sub-flows', 'Sub-flow map-customer-to-account maps the customer to name, address1_city and accountnumber', { flow: 'map-customer-to-account', has: r`<ee:transform.*name:.*address1_city:.*accountnumber:` }),
    chk('Sub-flows', 'Sub-flow upsert-account sends PATCH to /api/data/v9.2/accounts with the alternate key accountnumber in the URL', { flow: 'upsert-account', has: r`<http:request[^>]*PATCH[^>]*accounts\(accountnumber=|<http:request[^>]*accounts\(accountnumber=[^>]*PATCH` }),
    chk('Sub-flows', 'Sub-flow upload-contract-to-sharepoint puts the file with PUT through Graph under /v1.0/sites/ and /drives/ using the properties sharepoint.siteId and sharepoint.driveId', { flow: 'upload-contract-to-sharepoint', has: r`<http:request[^>]*Graph_Config[^>]*PUT[^>]*sharepoint\.siteId[^>]*sharepoint\.driveId|<http:request[^>]*PUT[^>]*Graph_Config[^>]*sharepoint\.siteId[^>]*sharepoint\.driveId|<http:request[^>]*PUT[^>]*sharepoint\.siteId[^>]*sharepoint\.driveId[^>]*Graph_Config|<http:request[^>]*Graph_Config[^>]*method="PUT"` }),
    chk('Failure scenarios', 'Account number longer than 20 characters: validate-customer raises the error APP:INVALID_ACCOUNT_NUMBER', { flow: 'validate-customer', has: r`<raise-error[^>]*APP:INVALID_ACCOUNT_NUMBER` }),
    chk('Failure scenarios', 'Account number too long: the global handler logs a WARN line, keeps the customer in the Object Store and answers 400', { in: 'error-handling.xml', has: r`<on-error-continue[^>]*APP:INVALID_ACCOUNT_NUMBER.*<logger[^>]*WARN.*<os:store.*400` }),
    chk('Failure scenarios', 'Dataverse throttling (429): upsert-account catches HTTP:TOO_MANY_REQUESTS and repeats the PATCH in until-successful with a wait', { flow: 'upsert-account', has: r`<on-error-continue[^>]*HTTP:TOO_MANY_REQUESTS.*<until-successful[^>]*millisBetweenRetries.*<http:request` }),
    chk('Failure scenarios', 'Token refused or system down: the global handler logs it at ERROR and answers 502 for HTTP:UNAUTHORIZED, HTTP:FORBIDDEN and HTTP:CONNECTIVITY', { in: 'error-handling.xml', has: r`<on-error-continue[^>]*HTTP:UNAUTHORIZED[^>]*HTTP:CONNECTIVITY[^>]*>.*<logger[^>]*ERROR.*502|<on-error-continue[^>]*HTTP:UNAUTHORIZED[^>]*HTTP:FORBIDDEN[^>]*>.*<logger[^>]*ERROR.*502` }),
    chk('Failure scenarios', 'Site or library not found in Graph: the global handler answers 404 for HTTP:NOT_FOUND with an ERROR log', { in: 'error-handling.xml', has: r`<on-error-continue[^>]*HTTP:NOT_FOUND.*<logger[^>]*ERROR.*404` }),
    chk('Failure scenarios', 'Contract too large for a simple upload: contract-upload-flow raises APP:FILE_TOO_LARGE and the global handler answers 413', { in: 'error-handling.xml', has: r`<on-error-continue[^>]*APP:FILE_TOO_LARGE.*413` }),
    chk('Properties', 'config.yaml has azure: tenantId and clientId', { in: 'config.yaml', has: r`azure:.*tenantId:.*clientId:` }),
    chk('Properties', 'config.yaml has the Dataverse settings: host, url, timeoutMs, retryCount, retryWaitMs and maxAccountNumberLength 20', { in: 'config.yaml', has: r`dataverse:.*host:.*url:.*timeoutMs:.*retryCount:.*retryWaitMs:.*maxAccountNumberLength:\s*20` }),
    chk('Properties', 'config.yaml has sharepoint: site Sales, library Contracts, siteId and driveId, and graph: maxUploadBytes', { in: 'config.yaml', has: r`graph:.*maxUploadBytes:.*sharepoint:.*site:\s*"?Sales.*library:\s*"?Contracts.*siteId:.*driveId:` }),
  ],
  fixedFiles: {
    [`${R}global.xml`]: grGlobal,
    [`${R}customers.xml`]: grCustomers,
    [`${R}contracts.xml`]: grContracts,
    [`${R}error-handling.xml`]: grErrors,
    [CFG]: grYaml,
  },
}

// ---------------------------------------------------------------------------------------------------------------------
// p-shopify-setup: Shopify order webhooks to a queue
const shGlobal = mule(
  ['ee', 'http', 'os', 'anypoint-mq', 'secure-properties'],
  `  ${props}
  ${secure}
  <configuration defaultErrorHandler-ref="Global_Error_Handler" />
  <os:object-store name="Webhook_Id_Store" persistent="true" entryTtl="§{shopify.dedupeHours}" entryTtlUnit="HOURS" />

  <http:listener-config name="Bridge_Listener">
    <http:listener-connection host="0.0.0.0" port="§{http.port}" />
  </http:listener-config>
  <http:request-config name="Shopify_Admin_Config" responseTimeout="§{shopify.timeoutMs}">
    <http:request-connection host="§{shopify.shop}" protocol="HTTPS" port="443" />
  </http:request-config>
  <anypoint-mq:config name="MQ_Config">
    <anypoint-mq:connection url="§{mq.url}" clientId="§{mq.clientId}" clientSecret="§{secure::mq.clientSecret}" />
  </anypoint-mq:config>
  ${startup('Shopify bridge')}`,
)
const shWebhook = mule(
  ['ee', 'http', 'os', 'anypoint-mq'],
  `  <flow name="shopify-orders-webhook">
    <http:listener config-ref="Bridge_Listener" path="/webhooks/shopify/orders-create" allowedMethods="POST">
      <http:response statusCode="#[vars.httpStatus default 200]" />
      <http:error-response statusCode="#[vars.httpStatus default 500]" />
    </http:listener>
    <flow-ref name="verify-signature" />
    <set-variable variableName="webhookId" value="#[attributes.headers['x-shopify-webhook-id']]" />
    <os:contains key="#[vars.webhookId]" objectStore="Webhook_Id_Store" target="seen" />
    <choice>
      <when expression="#[vars.seen == true]">
        ${L('INFO', "'Webhook ' ++ vars.webhookId ++ ' was already queued'")}
        ${dw(`{ status: "duplicate" }`)}
      </when>
      <otherwise>
        <flow-ref name="order-to-message" />
        <flow-ref name="publish-order" />
        <os:store key="#[vars.webhookId]" objectStore="Webhook_Id_Store"><os:value>#[true]</os:value></os:store>
        ${dw(`{ status: "queued" }`)}
      </otherwise>
    </choice>
  </flow>

  <sub-flow name="verify-signature">
    <set-variable variableName="signature" value="#[attributes.headers['x-shopify-hmac-sha256']]" />
    <set-variable variableName="expected" value="#[import toBase64 from dw::core::Binaries import dw::Crypto --- toBase64(Crypto::HMACBinary(p('secure::shopify.apiSecret') as Binary, payload.^raw, 'HmacSHA256'))]" />
    <choice>
      <when expression="#[vars.signature != vars.expected]">
        <raise-error type="APP:INVALID_SIGNATURE" description="the signature does not match" />
      </when>
    </choice>
  </sub-flow>

  <sub-flow name="order-to-message">
    ${dw(`{ order: payload.name, id: payload.id, total: payload.total_price, lines: payload.line_items map { sku: $.sku, qty: $.quantity } }`)}
  </sub-flow>

  <sub-flow name="publish-order">
    <anypoint-mq:publish config-ref="MQ_Config" destination="shopify-orders" />
    ${L('INFO', "'Order ' ++ (payload.order default '') ++ ' queued'")}
  </sub-flow>`,
)
const shHealth = mule(
  ['ee', 'http'],
  `  <flow name="shopify-health-flow">
    <http:listener config-ref="Bridge_Listener" path="/health" allowedMethods="GET">
      <http:response statusCode="#[vars.httpStatus default 200]" />
    </http:listener>
    <flow-ref name="query-shop-name" />
    ${dw(`{ status: "UP", shop: payload.data.shop.name }`)}
  </flow>

  <sub-flow name="query-shop-name">
    <http:request config-ref="Shopify_Admin_Config" method="POST" path="/admin/api/§{shopify.apiVersion}/graphql.json">
      <http:body>#[output application/json --- { query: "{ shop { name } }" }]</http:body>
      <http:headers>#[{ 'X-Shopify-Access-Token': p('secure::shopify.accessToken') }]</http:headers>
    </http:request>
  </sub-flow>`,
)
const shErrors = mule(
  ['ee'],
  `  <error-handler name="Global_Error_Handler">
    <on-error-continue type="APP:INVALID_SIGNATURE">
      ${L('WARN', "'Webhook refused: ' ++ (error.description default '')")}
      <set-variable variableName="httpStatus" value="401" />
      ${dw(`{ error: "invalid signature" }`)}
    </on-error-continue>
    <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:UNAUTHORIZED, HTTP:SERVICE_UNAVAILABLE">
      ${L('ERROR', "'Shopify Admin API check failed: ' ++ (error.description default '')")}
      <set-variable variableName="httpStatus" value="503" />
      ${dw(`{ status: "DOWN" }`)}
    </on-error-continue>
    <on-error-propagate type="ANYPOINT-MQ:CONNECTIVITY, MULE:RETRY_EXHAUSTED">
      ${L('ERROR', "'Queue not available, Shopify will send the webhook again: ' ++ (error.description default '')")}
      <set-variable variableName="httpStatus" value="500" />
    </on-error-propagate>
    <on-error-propagate type="ANY">
      ${L('ERROR', "'Webhook failed: ' ++ (error.description default '')")}
      <flow-ref name="log-error-type" />
    </on-error-propagate>
  </error-handler>

  <sub-flow name="log-error-type">
    ${L('ERROR', "'Error type ' ++ (error.errorType.namespace default '') ++ ':' ++ (error.errorType.identifier default '')")}
  </sub-flow>`,
)
const shYaml = `http:
  port: "8081"
shopify:
  shop: "brightmart-store.myshopify.com"
  apiVersion: "2024-10"
  timeoutMs: 4000
  dedupeHours: 72
mq:
  url: "https://mq-eu-central-1.anypoint.mulesoft.com/api/v1"
  clientId: "brightmart-mq-client"
  destination: "shopify-orders"
`
const shopify = {
  brief:
    'Each web order of the Shopify store must reach the Brightmart order API within a minute, and Shopify waits only 5 seconds for an answer. The team expects a project with a global file for the listener, the Shopify and queue connections and the Object Store, a file with the webhook flow and its sub-flows, a file with the health flow, an error handling file and a properties file. The webhook at /webhooks/shopify/orders-create first checks the signature: the HMAC SHA256 of the raw body with the API secret, in base64, must equal the signature header. A valid order goes on the queue shopify-orders and Shopify gets 200 at once, and the order API is never called here. GET /health asks the Admin API for the shop name with a GraphQL query. The token and the secret are secure properties. Plan for forged webhooks, the same webhook sent twice, the queue being down, and Shopify not answering the health check.',
  checks: [
    chk('Project files', 'global.xml holds the configuration: configuration-properties for config.yaml and the global error handler reference', { in: 'global.xml', has: r`<configuration-properties[^>]*config\.yaml.*defaultErrorHandler-ref=|defaultErrorHandler-ref=.*<configuration-properties[^>]*config\.yaml` }),
    chk('Project files', 'webhook.xml holds the flow shopify-orders-webhook and the sub-flows verify-signature, order-to-message and publish-order', { in: 'webhook.xml', has: r`<flow\s+name="shopify-orders-webhook".*<sub-flow\s+name="verify-signature".*<sub-flow\s+name="order-to-message".*<sub-flow\s+name="publish-order"` }),
    chk('Project files', 'health.xml holds the flow shopify-health-flow and the sub-flow query-shop-name', { in: 'health.xml', has: r`<flow\s+name="shopify-health-flow".*<sub-flow\s+name="query-shop-name"` }),
    chk('Project files', 'error-handling.xml holds the global error handler Global_Error_Handler', { in: 'error-handling.xml', has: r`<error-handler\s+name="Global_Error_Handler"` }),
    chk('Global configuration', 'An HTTP listener config Bridge_Listener on the port from the property http.port', { in: 'global.xml', has: r`<http:listener-config\s+name="Bridge_Listener".*\$\{http\.port\}` }),
    chk('Global configuration', 'Shopify_Admin_Config with the host from the property shopify.shop and a response timeout from a property', { in: 'global.xml', has: r`<http:request-config\s+name="Shopify_Admin_Config"[^>]*responseTimeout=.*\$\{shopify\.shop\}` }),
    chk('Global configuration', 'An Anypoint MQ config MQ_Config with the client secret as the secure property mq.clientSecret', { in: 'global.xml', has: r`<anypoint-mq:config\s+name="MQ_Config".*\$\{secure::mq\.clientSecret\}` }),
    chk('Global configuration', 'An Object Store (os:object-store) named Webhook_Id_Store for the webhook ids', { in: 'global.xml', has: r`<os:object-store\s+name="Webhook_Id_Store"` }),
    chk('Flow shopify-orders-webhook', 'Flow shopify-orders-webhook has an HTTP listener on /webhooks/shopify/orders-create for POST and checks the signature first with verify-signature', { flow: 'shopify-orders-webhook', has: r`<http:listener[^>]*/webhooks/shopify/orders-create.*<flow-ref\s+name="verify-signature"` }),
    chk('Flow shopify-orders-webhook', 'It converts the order with order-to-message and queues it with publish-order, and never calls the order API', { flow: 'shopify-orders-webhook', has: r`<flow-ref\s+name="order-to-message".*<flow-ref\s+name="publish-order"`, not: r`brightmart-orders|<http:request` }),
    chk('Flow shopify-health-flow', 'Flow shopify-health-flow has an HTTP listener on /health for GET, calls query-shop-name and answers status UP with the shop name', { flow: 'shopify-health-flow', has: r`<http:listener[^>]*/health.*<flow-ref\s+name="query-shop-name".*UP.*shop` }),
    chk('Sub-flows', 'Sub-flow verify-signature computes the HMAC SHA256 of the payload with the secure property shopify.apiSecret, in base64, and compares it with the header x-shopify-hmac-sha256', { flow: 'verify-signature', has: r`x-shopify-hmac-sha256.*HMAC.*shopify\.apiSecret.*toBase64|x-shopify-hmac-sha256.*toBase64.*HMAC.*shopify\.apiSecret` }),
    chk('Sub-flows', 'Sub-flow publish-order publishes to the queue shopify-orders with anypoint-mq:publish', { flow: 'publish-order', has: r`<anypoint-mq:publish[^>]*shopify-orders` }),
    chk('Sub-flows', 'Sub-flow query-shop-name posts the GraphQL query { shop { name } } to the Admin API with the secure property shopify.accessToken in the header X-Shopify-Access-Token', { flow: 'query-shop-name', has: r`<http:request[^>]*graphql.*shop \{ name \}.*X-Shopify-Access-Token.*shopify\.accessToken` }),
    chk('Failure scenarios', 'Forged webhook: verify-signature raises APP:INVALID_SIGNATURE when the signatures differ, so nothing reaches the queue', { flow: 'verify-signature', has: r`<choice>.*!=.*<raise-error[^>]*APP:INVALID_SIGNATURE` }),
    chk('Failure scenarios', 'Forged webhook: the global handler logs a WARN line and answers 401', { in: 'error-handling.xml', has: r`<on-error-continue[^>]*APP:INVALID_SIGNATURE.*<logger[^>]*WARN.*401` }),
    chk('Failure scenarios', 'Same webhook sent twice: the flow checks the webhook id with os:contains and answers 200 without queueing again', { flow: 'shopify-orders-webhook', has: r`<os:contains[^>]*Webhook_Id_Store.*<otherwise>.*<flow-ref\s+name="publish-order"` }),
    chk('Failure scenarios', 'Queue not available: the global handler logs it at ERROR and propagates a 500, so Shopify sends the webhook again', { in: 'error-handling.xml', has: r`<on-error-propagate[^>]*(ANYPOINT-MQ:CONNECTIVITY|MULE:RETRY_EXHAUSTED).*<logger[^>]*ERROR.*500` }),
    chk('Failure scenarios', 'Shopify Admin API not answering the health check: the global handler logs it and answers 503 with status DOWN', { in: 'error-handling.xml', has: r`<on-error-continue[^>]*HTTP:CONNECTIVITY.*<logger[^>]*ERROR.*503.*DOWN` }),
    chk('Properties', 'config.yaml has shopify: shop, apiVersion, timeoutMs and dedupeHours', { in: 'config.yaml', has: r`shopify:.*shop:.*apiVersion:.*timeoutMs:.*dedupeHours:` }),
    chk('Properties', 'config.yaml has mq: url, clientId and destination shopify-orders', { in: 'config.yaml', has: r`mq:.*url:.*clientId:.*destination:\s*"?shopify-orders` }),
  ],
  fixedFiles: {
    [`${R}global.xml`]: shGlobal,
    [`${R}webhook.xml`]: shWebhook,
    [`${R}health.xml`]: shHealth,
    [`${R}error-handling.xml`]: shErrors,
    [CFG]: shYaml,
  },
}

// ---------------------------------------------------------------------------------------------------------------------
// Run and Debug: the backend of each lab, the failure cases, the suggested requests and the runs the model answer must pass
const down = { fault: 'CONNECTIVITY' }
const sfRun = { schedule: { flow: 'loyalty-customer-sync' } }
Object.assign(sf, {
  scenario: {
    systems: {
      http: [
        {
          method: 'GET',
          path: '/members',
          respond: {
            status: 200,
            body: [
              { customerId: 'C-1001', name: 'Mira Okafor', tier: 'gold' },
              { customerId: 'C-1002', name: 'Jonas Weber', tier: 'silver' },
              { customerId: '', name: 'Walk-in guest', tier: 'bronze' },
            ],
          },
        },
      ],
      calls: {
        'sf-upsert': { payload: { items: [{ id: '001RS000000AAA1', successful: true, created: true }, { id: '001RS000000AAA2', successful: true, created: true }] } },
      },
    },
    properties: {
      'app.key': 'brightmart-demo-key',
      'secure::salesforce.keyStorePassword': 'demo-secret',
    },
  },
  cases: [
    { label: 'The loyalty API is down', patch: { systems: { http: [{ method: 'GET', path: '/members', respond: down }] } } },
    {
      label: 'The loyalty API fails twice and then answers',
      patch: {
        systems: {
          http: [{ method: 'GET', path: '/members', responses: [{ fault: 'CONNECTIVITY' }, { fault: 'CONNECTIVITY' }, { status: 200, body: [{ customerId: 'C-1001', name: 'Mira Okafor', tier: 'gold' }] }] }],
        },
      },
    },
    { label: 'Salesforce API limit reached', patch: { systems: { calls: { 'sf-upsert': { fault: { type: 'SALESFORCE:LIMIT_EXCEEDED', description: 'REQUEST_LIMIT_EXCEEDED' } } } } } },
    {
      label: 'Salesforce rejects one record',
      patch: {
        systems: {
          calls: {
            'sf-upsert': {
              payload: {
                items: [
                  { id: '001RS000000AAA1', successful: true, created: true },
                  { successful: false, created: false, errors: [{ statusCode: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: 'Loyalty tier is not valid' }] },
                ],
              },
            },
          },
        },
      },
    },
    { label: 'The Salesforce login fails', patch: { systems: { calls: { 'sf-upsert': { fault: { type: 'SALESFORCE:CONNECTIVITY', description: 'Login failed' } } } } } },
  ],
  requests: [
    { label: 'Run the loyalty sync now', trigger: sfRun },
    { label: 'Run the Salesforce connection test', trigger: { schedule: { flow: 'sf-connection-test' } } },
  ],
  runs: [
    { label: 'The sync loads the members and skips the one without id', trigger: sfRun, expect: { logHas: 'Accounts created: 2, failed: 0' } },
    { label: 'The connection test logs a valid connection', trigger: { schedule: { flow: 'sf-connection-test' } }, expect: { logHas: 'connection is valid' } },
    { label: 'The loyalty API is down', case: 'The loyalty API is down', trigger: sfRun, expect: { logHas: 'Loyalty API not reachable', handled: 'RETRY_EXHAUSTED|CONNECTIVITY' } },
    { label: 'The loyalty API recovers on the third try', case: 'The loyalty API fails twice and then answers', trigger: sfRun, expect: { logHas: 'Accounts created' } },
    { label: 'The Salesforce limit ends the run cleanly', case: 'Salesforce API limit reached', trigger: sfRun, expect: { logHas: 'API limit reached', handled: 'LIMIT_EXCEEDED' } },
    { label: 'A rejected record is logged and the run goes on', case: 'Salesforce rejects one record', trigger: sfRun, expect: { logHas: 'Account not saved' } },
    { label: 'The Salesforce login fails', case: 'The Salesforce login fails', trigger: sfRun, expect: { logHas: 'Salesforce login or call failed|Loyalty sync failed' } },
  ],
})

const orderOk = { customer: 'C-1001', material: 'M-2040', qty: 12 }
const idoc = (type, no, belnr) => ({ IDOC: { EDI_DC40: { DOCNUM: no, IDOCTYP: type }, E1EDK01: { BELNR: belnr, CURCY: 'EUR' } } })
const sapListener = (payload) => ({ source: 'sap-document-listener', payload })
Object.assign(sap, {
  scenario: {
    systems: {
      http: [{ method: 'POST', path: '/invoices', respond: { status: 201, body: { status: 'stored' } } }],
      calls: { 'sap-send-idoc': { payload: '0000000000047110' } },
    },
  },
  cases: [
    { label: 'SAP is not reachable', patch: { systems: { calls: { 'sap-send-idoc': { fault: { type: 'SAP:CONNECTIVITY', description: 'Could not connect to the SAP gateway' } } } } } },
    { label: 'The shop API is down', patch: { systems: { http: [{ method: 'POST', path: '/invoices', respond: down }] } } },
    { label: 'The shop API answers 503', patch: { systems: { http: [{ method: 'POST', path: '/invoices', respond: { status: 503, body: { error: 'maintenance' } } }] } } },
    {
      label: 'The shop API fails twice and then answers',
      patch: { systems: { http: [{ method: 'POST', path: '/invoices', responses: [{ status: 503, body: {} }, { status: 503, body: {} }, { status: 201, body: { status: 'stored' } }] }] } },
    },
  ],
  requests: [
    { label: 'A complete order', http: { method: 'POST', path: '/orders', headers: { 'Content-Type': 'application/json' }, body: orderOk } },
    { label: 'An order without quantity', http: { method: 'POST', path: '/orders', headers: { 'Content-Type': 'application/json' }, body: { customer: 'C-1001', material: 'M-2040' } } },
    { label: 'An invoice IDoc from SAP', trigger: sapListener(idoc('INVOIC02', '0000000000099001', 'INV-90001')) },
    { label: 'An IDoc of another type', trigger: sapListener(idoc('DESADV01', '0000000000099002', 'DEL-1')) },
  ],
  runs: [
    { label: 'An order becomes an ORDERS05 IDoc', trigger: { http: { method: 'POST', path: '/orders', body: orderOk } }, expect: { status: 200, bodyHas: '0000000000047110' } },
    { label: 'An order without quantity is refused', trigger: { http: { method: 'POST', path: '/orders', body: { customer: 'C-1001', material: 'M-2040' } } }, expect: { status: 400, bodyHas: 'required', handled: 'APP:INVALID_ORDER' } },
    { label: 'SAP is not reachable', case: 'SAP is not reachable', trigger: { http: { method: 'POST', path: '/orders', body: orderOk } }, expect: { status: 503, bodyHas: 'not reachable', handled: 'SAP:CONNECTIVITY' } },
    { label: 'An invoice IDoc is posted to the shop', trigger: sapListener(idoc('INVOIC02', '0000000000099001', 'INV-90001')), expect: { logHas: 'INVOIC02 0000000000099001 posted to the shop' } },
    { label: 'An IDoc of another type only goes to the log', trigger: sapListener(idoc('DESADV01', '0000000000099002', 'DEL-1')), expect: { logHas: 'Ignored IDoc type DESADV01' } },
    { label: 'The shop API is down', case: 'The shop API is down', trigger: sapListener(idoc('INVOIC02', '0000000000099001', 'INV-90001')), expect: { logHas: 'not posted', handled: 'RETRY_EXHAUSTED' } },
    { label: 'The shop API answers 503', case: 'The shop API answers 503', trigger: sapListener(idoc('INVOIC02', '0000000000099001', 'INV-90001')), expect: { logHas: 'Invoice IDoc 0000000000099001 not posted', handled: 'RETRY_EXHAUSTED' } },
    { label: 'The shop API recovers on the third try', case: 'The shop API fails twice and then answers', trigger: sapListener(idoc('INVOIC02', '0000000000099001', 'INV-90001')), expect: { logHas: 'posted to the shop' } },
  ],
})

const EPIC = '/api/FHIR/R4'
const epicNext = `https://fhir.bayview.example${EPIC}/Observation?patient=pat-1&category=vital-signs&_count=100&page=2`
const obs = (id, code, value, at) => ({ resource: { id, code: { coding: [{ code }] }, valueQuantity: { value }, effectiveDateTime: at } })
const patientBundle = (id) => ({ status: 200, body: { total: 1, entry: [{ resource: { id, resourceType: 'Patient' } }] } })
const epicPatient = (responses) => ({ method: 'GET', path: `${EPIC}/Patient`, responses })
const epicObs = (responses) => ({ method: 'GET', path: `${EPIC}/Observation`, responses })
const epicPage1 = { status: 200, body: { entry: [obs('o1', '8867-4', 72, '2026-11-12T08:00:00Z'), obs('o2', '8480-6', 118, '2026-11-12T08:00:00Z')], link: [{ relation: 'next', url: epicNext }] } }
const epicPage2 = { status: 200, body: { entry: [obs('o3', '2708-6', 97, '2026-11-12T08:05:00Z')], link: [{ relation: 'self', url: epicNext }] } }
const epicPage3 = { status: 200, body: { entry: [obs('o4', '8867-4', 80, '2026-11-12T08:10:00Z')] } }
const epicRun = { schedule: { flow: 'patient-sync' } }
Object.assign(epic, {
  scenario: {
    systems: {
      http: [
        { method: 'POST', path: '/oauth2/token', respond: { status: 200, body: { access_token: 'epic-token-1', token_type: 'bearer', expires_in: 300 } } },
        epicPatient([patientBundle('pat-1'), { status: 200, body: { total: 0, entry: [] } }, patientBundle('pat-3')]),
        epicObs([epicPage1, epicPage2, epicPage3]),
      ],
    },
  },
  cases: [
    { label: 'Epic does not know the MRNs', patch: { systems: { http: [epicPatient([{ status: 200, body: { total: 0, entry: [] } }])] } } },
    { label: 'One patient fails and the others go on', patch: { systems: { http: [epicObs([{ status: 500, body: { issue: 'internal error' } }, epicPage3])] } } },
    { label: 'The token call fails', patch: { systems: { http: [{ method: 'POST', path: '/oauth2/token', respond: { status: 401, body: { error: 'invalid_client' } } }] } } },
    { label: 'The token expires during the run', patch: { systems: { http: [epicObs([{ status: 401, body: { issue: 'token expired' } }, epicPage3])] } } },
    { label: 'Epic answers 429', patch: { systems: { http: [epicObs([{ status: 429, body: {} }, { status: 429, body: {} }, epicPage3])] } } },
  ],
  requests: [
    { label: 'Run the patient sync now', trigger: epicRun },
    { label: 'Run the sync for the next scheduled time', trigger: { schedule: {} } },
  ],
  runs: [
    { label: 'The sync reads three MRNs and follows the next link', trigger: epicRun, expect: { logHas: 'MRN E1001: 3 vital signs synced[\\s\\S]*No patient for MRN E1002[\\s\\S]*MRN E1003: 1 vital signs synced' } },
    { label: 'Epic does not know the MRNs', case: 'Epic does not know the MRNs', trigger: epicRun, expect: { logHas: 'No patient for MRN E1001' } },
    { label: 'One patient fails and the others go on', case: 'One patient fails and the others go on', trigger: epicRun, expect: { logHas: 'Patient E1001 failed[\\s\\S]*MRN E1003' } },
    { label: 'The token call fails', case: 'The token call fails', trigger: epicRun, expect: { logHas: 'Epic token call failed', handled: 'HTTP:UNAUTHORIZED' } },
    { label: 'An expired token is renewed and the page read again', case: 'The token expires during the run', trigger: epicRun, expect: { logHas: 'Epic token expired, getting a new one[\\s\\S]*MRN E1001: 1 vital signs synced' } },
    { label: 'Epic answers 429 and the read is tried again', case: 'Epic answers 429', trigger: epicRun, expect: { logHas: 'Epic rate limit, waiting before the next try[\\s\\S]*MRN E1001: 1 vital signs synced' } },
  ],
})

const ok = (body, status = 200) => ({ status, body })
const endpoint = (method, path, respond) => ({ method, path, respond })
const inTurn = (method, path, responses) => ({ method, path, responses })
const web = (...http) => ({ systems: { http } })
const post = (path, body, headers = {}) => ({ http: { method: 'POST', path, headers: { 'Content-Type': 'application/json', ...headers }, body } })

const REPORT = '/ccx/service/customreport2/brightmart/isu_brightmart_feed/INT_Worker_Feed'
const workers = ok({
  Report_Entry: [
    { Employee_ID: 'E-2001', Worker: 'Ana Silva', Email: 'ana.silva@brightmart.example', Location: 'Leeds DC' },
    { Employee_ID: 'E-2002', Worker: 'Tom Becker', Location: 'Hamburg DC' },
    { Employee_ID: 'E-2003', Worker: 'Priya Nair', Email: 'priya.nair@brightmart.example', Location: 'Head office' },
  ],
})
const wdRun = { schedule: { flow: 'worker-feed-flow' } }
Object.assign(wd, {
  scenario: {
    systems: { http: [endpoint('GET', REPORT, workers), endpoint('PUT', '/workers/{id}', ok({ saved: true }))] },
    properties: { 'app.key': 'brightmart-demo-key', 'secure::workday.password': 'demo-secret' },
  },
  cases: [
    { label: 'Workday rejects the integration user', patch: web(endpoint('GET', REPORT, ok({ error: 'invalid credentials' }, 401))) },
    { label: 'The report is too slow', patch: web({ method: 'GET', path: REPORT, latencyMs: 90000, respond: workers }) },
    { label: 'The report fails twice and then answers', patch: web(inTurn('GET', REPORT, [ok({}, 503), ok({}, 503), workers])) },
    { label: 'The identity hub refuses one worker', patch: web(inTurn('PUT', '/workers/{id}', [ok({ error: 'duplicate email' }, 409), ok({ saved: true })])) },
  ],
  requests: [
    { label: 'Run the worker feed now', trigger: wdRun },
    { label: 'Run the next scheduled feed', trigger: { schedule: {} } },
  ],
  runs: [
    { label: 'The feed sends the workers and rejects the one without email', trigger: wdRun, expect: { logHas: 'Worker E-2002 has no Email[\\s\\S]*Worker feed finished' } },
    { label: 'Rejected credentials fail the run', case: 'Workday rejects the integration user', trigger: wdRun, expect: { logHas: 'Worker feed failed', handled: 'RETRY_EXHAUSTED|UNAUTHORIZED' } },
    { label: 'A slow report fails after the retries', case: 'The report is too slow', trigger: wdRun, expect: { logHas: 'HTTP:TIMEOUT[\\s\\S]*Worker feed failed' } },
    { label: 'The report answers on the third try', case: 'The report fails twice and then answers', trigger: wdRun, expect: { logHas: 'Worker feed finished' } },
    { label: 'One refused worker is parked and the feed goes on', case: 'The identity hub refuses one worker', trigger: wdRun, expect: { logHas: 'Worker E-2001 not sent to the hub[\\s\\S]*Worker feed finished' } },
  ],
})

const INCIDENT = '/api/now/table/incident'
const alert = { key: 'CONVEYOR-7-JAM', summary: 'Conveyor 7 is jammed in the Leeds warehouse' }
const noIncident = ok({ result: [] })
const openIncident = ok({ result: [{ sys_id: 'a1b2c3', number: 'INC0012001' }] })
Object.assign(snow, {
  scenario: {
    systems: {
      http: [
        endpoint('GET', INCIDENT, noIncident),
        endpoint('POST', INCIDENT, ok({ result: { sys_id: 'd4e5f6', number: 'INC0012002' } }, 201)),
        endpoint('PATCH', INCIDENT + '/{id}', ok({ result: { sys_id: 'a1b2c3', number: 'INC0012001' } })),
      ],
    },
    properties: { 'app.key': 'brightmart-demo-key', 'secure::snow.password': 'demo-secret' },
  },
  cases: [
    { label: 'An incident is already open', patch: web(endpoint('GET', INCIDENT, openIncident)) },
    { label: 'ServiceNow is down', patch: web(endpoint('GET', INCIDENT, down)) },
    { label: 'ServiceNow rejects the credentials', patch: web(endpoint('GET', INCIDENT, ok({ error: 'User Not Authenticated' }, 401))) },
    { label: 'ServiceNow limits the rate and then answers', patch: web(inTurn('GET', INCIDENT, [ok({}, 429), ok({}, 429), noIncident])) },
    { label: 'The incident is closed before the update', patch: web(endpoint('GET', INCIDENT, openIncident), endpoint('PATCH', INCIDENT + '/{id}', ok({ error: 'No Record found' }, 404))) },
  ],
  requests: [
    { label: 'A warehouse alert', ...post('/alerts', alert) },
    { label: 'An alert without a summary', ...post('/alerts', { key: 'CONVEYOR-7-JAM' }) },
  ],
  runs: [
    { label: 'A new alert opens an incident', trigger: post('/alerts', alert), expect: { status: 200, bodyHas: 'INC0012002', logHas: 'Incident created for CONVEYOR-7-JAM' } },
    { label: 'An alert without a summary is refused', trigger: post('/alerts', { key: 'CONVEYOR-7-JAM' }), expect: { status: 400, bodyHas: 'required', handled: 'APP:INVALID_ALERT' } },
    { label: 'An open incident gets a work note', case: 'An incident is already open', trigger: post('/alerts', alert), expect: { status: 200, bodyHas: 'INC0012001' } },
    { label: 'ServiceNow down answers 502', case: 'ServiceNow is down', trigger: post('/alerts', alert), expect: { status: 502, logHas: 'ServiceNow call failed' } },
    { label: 'Rejected credentials answer 502', case: 'ServiceNow rejects the credentials', trigger: post('/alerts', alert), expect: { status: 502, logHas: 'ServiceNow call failed' } },
    { label: 'The lookup is tried again after 429', case: 'ServiceNow limits the rate and then answers', trigger: post('/alerts', alert), expect: { status: 200, logHas: 'Incident created' } },
    { label: 'A closed incident becomes a new one', case: 'The incident is closed before the update', trigger: post('/alerts', alert), expect: { status: 200, logHas: 'Incident closed in the meantime[\\s\\S]*Incident created', handled: 'HTTP:NOT_FOUND' } },
  ],
})

// The simulator has no Snowflake COPY INTO, so the runs end at that statement: they cover the WMS and the connection
const stock = ok({ levels: [{ sku: 'SKU-1001', site: 'DC-LEEDS', onHand: '42' }, { sku: 'SKU-1002', site: 'DC-HAMBURG', onHand: '7' }] })
const sflRun = { schedule: { flow: 'stock-snapshot-flow' } }
Object.assign(sfl, {
  scenario: {
    systems: { http: [endpoint('GET', '/stock-levels', stock)], db: { tables: {} } },
    properties: { 'app.key': 'brightmart-demo-key', 'secure::snowflake.privateKey': 'demo-private-key' },
  },
  cases: [
    { label: 'The WMS has no stock levels', patch: web(endpoint('GET', '/stock-levels', ok({ levels: [] }))) },
    { label: 'The WMS is down', patch: web(endpoint('GET', '/stock-levels', down)) },
    { label: 'Snowflake is not reachable', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } },
    { label: 'The COPY statement fails', patch: { systems: { db: { failWhen: [{ match: 'COPY INTO', fault: 'QUERY_EXECUTION', description: 'Stage STOCK_STAGE does not exist' }] } } } },
  ],
  requests: [
    { label: 'Run the stock snapshot now', trigger: sflRun },
    { label: 'Run the next scheduled snapshot', trigger: { schedule: {} } },
  ],
  runs: [
    { label: 'An empty answer loads nothing', case: 'The WMS has no stock levels', trigger: sflRun, expect: { logHas: 'nothing is loaded' } },
    { label: 'The WMS down fails the run', case: 'The WMS is down', trigger: sflRun, expect: { logHas: 'Stock load failed', handled: 'RETRY_EXHAUSTED' } },
    { label: 'Snowflake down fails the run', case: 'Snowflake is not reachable', trigger: sflRun, expect: { logHas: 'Stock load failed', handled: 'DB:CONNECTIVITY' } },
    { label: 'A failed COPY fails the run', case: 'The COPY statement fails', trigger: sflRun, expect: { logHas: 'Stage STOCK_STAGE does not exist', handled: 'DB:QUERY_EXECUTION' } },
  ],
})

const QUEUE = 'https://sqs.us-east-2.amazonaws.com/210987654321/brightmart-pod-events'
const pod = { shipment: 'SHP-7001', signedBy: 'M. Okafor', deliveredAt: '2026-11-13T09:40:00Z' }
const DELIVERED = '/orders/{shipment}/delivered'
const event = (payload) => ({ source: 'sqs-receive', payload, attributes: { receiptHandle: 'rh-7001' } })
const podEvent = event({ type: 'PodReceived', shipment: 'SHP-7001' })
Object.assign(aws, {
  scenario: {
    systems: { http: [endpoint('PUT', DELIVERED, ok({ status: 'DELIVERED' }))] },
    properties: { 'app.key': 'brightmart-demo-key', 'secure::aws.secretAccessKey': 'demo-secret' },
  },
  cases: [
    { label: 'S3 is not reachable', patch: { systems: { calls: { 's3-put': { fault: { type: 'S3:CONNECTIVITY', description: 'Unable to reach the S3 endpoint' } } } } } },
    { label: 'SQS is not reachable', patch: { systems: { queues: { [QUEUE]: { fault: 'CONNECTIVITY' } } } } },
    { label: 'The order system does not know the shipment', patch: web(endpoint('PUT', DELIVERED, ok({ error: 'unknown order' }, 404))) },
    { label: 'The order system is down', patch: web(endpoint('PUT', DELIVERED, down)) },
  ],
  requests: [
    { label: 'A proof of delivery', ...post('/pod', pod) },
    { label: 'A POD without shipment number', ...post('/pod', { signedBy: 'M. Okafor' }) },
    { label: 'A PodReceived event from the queue', trigger: podEvent },
    { label: 'A message that is not a PodReceived event', trigger: event({ type: 'Other', shipment: 'SHP-7001' }) },
  ],
  runs: [
    { label: 'A POD is stored and queued', trigger: post('/pod', pod), expect: { status: 201, bodyHas: 'stored', logHas: 'POD stored for SHP-7001' } },
    { label: 'A POD without shipment is refused', trigger: post('/pod', { signedBy: 'M. Okafor' }), expect: { status: 400, bodyHas: 'shipment is required', handled: 'APP:INVALID_POD' } },
    { label: 'The queue event marks the order delivered', trigger: podEvent, expect: { logHas: 'Order SHP-7001 marked delivered' } },
    { label: 'Another event stays on the queue', trigger: event({ type: 'Other', shipment: 'SHP-7001' }), expect: { logHas: 'Event left on the queue' } },
    { label: 'S3 down answers 503', case: 'S3 is not reachable', trigger: post('/pod', pod), expect: { status: 503, bodyHas: 'send the POD again', handled: 'S3:CONNECTIVITY' } },
    { label: 'SQS down answers 502', case: 'SQS is not reachable', trigger: post('/pod', pod), expect: { status: 502, bodyHas: 'event not queued', handled: 'SQS:CONNECTIVITY' } },
    { label: 'An unknown order keeps the message', case: 'The order system does not know the shipment', trigger: podEvent, expect: { logHas: 'is unknown[\\s\\S]*Event left on the queue', handled: 'HTTP:NOT_FOUND' } },
    { label: 'The order system down keeps the message', case: 'The order system is down', trigger: podEvent, expect: { logHas: 'Event left on the queue' } },
  ],
})

const ACCOUNT = '/api/data/v9.2/{account}'
const CONTRACT = '/v1.0/sites/{site}/drives/{drive}/root:/{folder}/{file}/content'
const customer = { accountNumber: 'C-1001', name: 'Mira Okafor', city: 'Leeds' }
const contract = post('/customers/C-1001/contract', { file: 'contract-2026.pdf', content: 'signed contract of Mira Okafor' })
Object.assign(graph, {
  scenario: {
    systems: { http: [endpoint('PATCH', ACCOUNT, ok({ accountnumber: 'C-1001' })), endpoint('PUT', CONTRACT, ok({ id: 'file-01', name: 'contract-2026.pdf' }, 201))] },
    properties: { 'app.key': 'brightmart-demo-key', 'secure::azure.clientSecret': 'demo-secret' },
  },
  cases: [
    { label: 'Dataverse throttles and then accepts', patch: web(inTurn('PATCH', ACCOUNT, [ok({}, 429), ok({ accountnumber: 'C-1001' })])) },
    { label: 'Dataverse refuses the token', patch: web(endpoint('PATCH', ACCOUNT, ok({ error: 'token refused' }, 401))) },
    { label: 'The SharePoint site is not found', patch: web(endpoint('PUT', CONTRACT, ok({ error: 'itemNotFound' }, 404))) },
    { label: 'The upload limit is only 10 bytes', patch: { properties: { 'graph.maxUploadBytes': '10' } } },
  ],
  requests: [
    { label: 'A new customer', ...post('/customers', customer) },
    { label: 'An account number that is too long', ...post('/customers', { ...customer, accountNumber: 'C-100100100100100100100' }) },
    { label: 'A signed contract', ...contract },
  ],
  runs: [
    { label: 'The customer is written to Dataverse', trigger: post('/customers', customer), expect: { status: 200, logHas: 'Account upserted: C-1001' } },
    { label: 'A long account number is refused', trigger: post('/customers', { ...customer, accountNumber: 'C-100100100100100100100' }), expect: { status: 400, bodyHas: 'longer than 20', handled: 'APP:INVALID_ACCOUNT_NUMBER' } },
    { label: 'The contract is filed in SharePoint', trigger: contract, expect: { status: 201, logHas: 'Contract filed: contract-2026.pdf' } },
    { label: 'Throttling is waited out', case: 'Dataverse throttles and then accepts', trigger: post('/customers', customer), expect: { status: 200, logHas: 'limit reached[\\s\\S]*Account upserted', handled: 'TOO_MANY_REQUESTS' } },
    { label: 'A refused token answers 502', case: 'Dataverse refuses the token', trigger: post('/customers', customer), expect: { status: 502, bodyHas: 'not available', handled: 'HTTP:UNAUTHORIZED' } },
    { label: 'A missing site answers 404', case: 'The SharePoint site is not found', trigger: contract, expect: { status: 404, bodyHas: 'not found', handled: 'HTTP:NOT_FOUND' } },
    { label: 'A contract over the limit answers 413', case: 'The upload limit is only 10 bytes', trigger: contract, expect: { status: 413, handled: 'APP:FILE_TOO_LARGE' } },
  ],
})

const HOOK = '/webhooks/shopify/orders-create'
const order = { id: 450789469, name: '#1001', total_price: '59.90', line_items: [{ sku: 'SKU-2001', quantity: 2 }] }
// the HMAC SHA256 of the order above with the demo secret, in base64
const SIGNATURE = '0LQtXVhnsxjVyFl5kfzqocRzQ9AMNUxO0/V9/RpQOAw='
const hook = (signature) => post(HOOK, order, { 'x-shopify-hmac-sha256': signature, 'x-shopify-webhook-id': 'wh-1001' })
const GRAPHQL = '/admin/api/2024-10/graphql.json'
const health = { http: { method: 'GET', path: '/health' } }
Object.assign(shopify, {
  scenario: {
    systems: { http: [endpoint('POST', GRAPHQL, ok({ data: { shop: { name: 'Brightmart Store' } } }))] },
    properties: { 'app.key': 'brightmart-demo-key', 'secure::shopify.apiSecret': 'demo-shopify-secret', 'secure::shopify.accessToken': 'demo-token', 'secure::mq.clientSecret': 'demo-secret' },
  },
  cases: [
    { label: 'The queue is not available', patch: { systems: { queues: { 'shopify-orders': { fault: 'CONNECTIVITY' } } } } },
    { label: 'Shopify does not answer the health check', patch: web(endpoint('POST', GRAPHQL, down)) },
    { label: 'Shopify is slower than the timeout', patch: web({ method: 'POST', path: GRAPHQL, latencyMs: 12000, respond: ok({}) }) },
  ],
  requests: [
    { label: 'A signed order webhook', ...hook(SIGNATURE) },
    { label: 'A forged webhook', ...hook('forged-signature') },
    { label: 'Health check', ...health },
  ],
  runs: [
    { label: 'A signed order is queued', trigger: hook(SIGNATURE), expect: { status: 200, bodyHas: 'queued', logHas: 'Order #1001 queued' } },
    { label: 'A forged webhook is refused', trigger: hook('forged-signature'), expect: { status: 401, bodyHas: 'invalid signature', handled: 'APP:INVALID_SIGNATURE' } },
    { label: 'The health check answers UP', trigger: health, expect: { status: 200, bodyHas: 'Brightmart Store' } },
    { label: 'A queue failure answers 500', case: 'The queue is not available', trigger: hook(SIGNATURE), expect: { status: 500, logHas: 'send the webhook again', handled: 'CONNECTIVITY' } },
    { label: 'Shopify down answers DOWN', case: 'Shopify does not answer the health check', trigger: health, expect: { status: 503, bodyHas: 'DOWN' } },
    { label: 'A slow Shopify answers DOWN', case: 'Shopify is slower than the timeout', trigger: health, expect: { status: 503, bodyHas: 'DOWN', handled: 'HTTP:TIMEOUT' } },
  ],
})

export const PROJECT = {
  'p-sf-setup': sf,
  'p-sap-setup': sap,
  'p-epic-setup': epic,
  'p-hl7-setup': hl7,
  'p-wd-setup': wd,
  'p-snow-setup': snow,
  'p-snowflake-setup': sfl,
  'p-aws-setup': aws,
  'p-graph-setup': graph,
  'p-shopify-setup': shopify,
}
