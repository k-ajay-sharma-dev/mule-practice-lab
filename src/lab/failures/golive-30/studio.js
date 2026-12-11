// The six Studio projects of go-live part 20. Each project starts with its listener and empty flows; the Task tab lists
// what the learner builds (configuration files, flows, error handling, logging and one MUnit test) and holds the model
// answer. The step also needs the MUnit tests of the project to pass.
import { fromXml } from '../../../flow/import.js'
import { runSuites } from '../../../studio/munit.js'
import { chk, GLOBAL, MAIN, projectOf, solveProject, taskOf, withProject, wrapMule, YAML } from '../../studio-kit-lifecycle.js'
import { versionOf } from './base.js'

const open = (s) => s.replaceAll('@{', '${')
const xml = (body) => wrapMule(open(body))
const suitePath = (app) => `src/test/munit/${app}-test-suite.xml`
const SBX_YAML = 'src/main/resources/config-sbx.yaml'
const PRD_YAML = 'src/main/resources/config-prd.yaml'
const flowName = (app, method, path) => `${method}:${path.replace(/\//g, '\\').replace(/\{(\w+)\}/g, '($1)')}:${app}-config`
const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// inside the flow of one operation
const inFlow = (app, method, path, pattern) => `<flow name="${rx(flowName(app, method, path))}"(?:(?!</flow>).)*?${pattern}`
const holder = (key) => `\\$\\{${rx(key)}\\}`

// ---------- what every project has ----------

const COMMON = (app, asset = app) => `  <configuration-properties file="config.yaml"/>
  <configuration-properties file="config-@{mule.env}.yaml"/>

  <http:listener-config name="httpListenerConfig">
    <http:listener-connection host="0.0.0.0" port="@{http.port}"/>
  </http:listener-config>

  <apikit:config name="${app}-config" api="resource::com.brightmart:${asset}:${versionOf(app)}:raml:zip:${asset}.raml" outboundHeadersMapName="outboundHeaders" httpStatusVarName="httpStatus"/>`

const MAIN_FLOW = (app) => `  <api-gateway:autodiscovery apiId="@{api.id}" flowRef="${app}-main"/>

  <flow name="${app}-main">
    <http:listener config-ref="httpListenerConfig" path="/api/*">
      <http:error-response statusCode="#[vars.httpStatus default 500]"><http:body>#[payload]</http:body></http:error-response>
    </http:listener>
    <apikit:router config-ref="${app}-config"/>
    <error-handler>
      <on-error-propagate type="APIKIT:BAD_REQUEST">
        <set-variable variableName="httpStatus" value="400"/>
        <set-payload value='#[{ message: "Bad request" }]'/>
      </on-error-propagate>
      <on-error-propagate type="APIKIT:NOT_FOUND">
        <set-variable variableName="httpStatus" value="404"/>
        <set-payload value='#[{ message: "Resource not found" }]'/>
      </on-error-propagate>
    </error-handler>
  </flow>`

const log = (text) => `<logger level="INFO" message="#['[' ++ correlationId ++ '] ${text}]"/>`
const fail = (status, message) => `        <logger level="ERROR" message="#['[' ++ correlationId ++ '] ' ++ error.description]"/>
        <set-variable variableName="httpStatus" value="${status}"/>
        <set-payload value='#[{ message: "${message}" }]'/>`

const suite = (app, tests) => xml(`  <munit:config name="${app}-test-suite.xml"/>

${tests}`)

const test = ({ name, flow, mocks = '', event = '', asserts = '', errorType }) => `  <munit:test name="${name}"${errorType ? ` expectedErrorType="${errorType}"` : ''}>
${mocks ? `    <munit:behavior>\n${mocks}\n    </munit:behavior>\n` : ''}    <munit:execution>
${event ? `      <munit:set-event>\n${event}\n      </munit:set-event>\n` : ''}      <flow-ref name="${flow}"/>
    </munit:execution>
    <munit:validation>
${asserts}
    </munit:validation>
  </munit:test>`
const mock = (processor, then, where) => `      <munit-tools:mock-when processor="${processor}">${where ? `\n        <munit-tools:with-attributes>\n          <munit-tools:with-attribute attributeName="config-ref" whereValue="${where}"/>\n        </munit-tools:with-attributes>` : ''}
        <munit-tools:then-return>
          ${then}
        </munit-tools:then-return>
      </munit-tools:mock-when>`
const gives = (value) => `<munit-tools:payload value="#[${value}]"/>`
const fails = (type) => `<munit-tools:error typeId="${type}"/>`
const attributes = (value) => `        <munit:attributes value="#[${value}]"/>`
const eventPayload = (value) => `        <munit:payload value="#[${value}]"/>`
const equals = (expression, value) => `      <munit-tools:assert-that expression="#[${expression}]" is="#[MunitTools::equalTo(${value})]"/>`

// ---------- customers-sys-api: Salesforce ----------

const CUS = 'customers-sys-api'
const cusGet = flowName(CUS, 'get', '/customers/{customerId}')
const cusList = flowName(CUS, 'get', '/customers')
const cus = {
  app: CUS,
  global: `${COMMON(CUS)}

  <salesforce:sfdc-config name="Salesforce_Config">
    <salesforce:basic-connection username="@{crm.username}" password="@{crm.password}" url="https://@{crm.host}/services/Soap/u/61.0"/>
  </salesforce:sfdc-config>`,
  main: `${MAIN_FLOW(CUS)}

  <flow name="${cusGet}">
    ${log("GET customer ' ++ attributes.uriParams.customerId")}
    <salesforce:query config-ref="Salesforce_Config">
      <salesforce:salesforce-query>SELECT Id, Name, Loyalty_Tier__c, (SELECT Email FROM Contacts) FROM Account WHERE Brightmart_Customer_Id__c = ':id'</salesforce:salesforce-query>
      <salesforce:parameters>#[{ id: attributes.uriParams.customerId }]</salesforce:parameters>
    </salesforce:query>
    <choice>
      <when expression="#[isEmpty(payload)]">
        <raise-error type="CUSTOMER:NOT_FOUND" description="#['No customer ' ++ attributes.uriParams.customerId]"/>
      </when>
    </choice>
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  customerId: attributes.uriParams.customerId,
  name: payload[0].Name,
  email: payload[0].Contacts.records[0].Email default null,
  segment: upper(payload[0].Loyalty_Tier__c default "Standard"),
  salesforceId: payload[0].Id
}]]></ee:set-payload>
      </ee:message>
    </ee:transform>
    <error-handler>
      <on-error-propagate type="CUSTOMER:NOT_FOUND">
        <set-variable variableName="httpStatus" value="404"/>
        <set-payload value='#[{ message: "Customer not found" }]'/>
      </on-error-propagate>
      <on-error-propagate type="SALESFORCE:CONNECTIVITY">
${fail(503, 'Salesforce cannot be reached')}
      </on-error-propagate>
    </error-handler>
  </flow>

  <flow name="${cusList}">
    ${log("GET customers'")}
    <salesforce:query config-ref="Salesforce_Config">
      <salesforce:salesforce-query>SELECT Brightmart_Customer_Id__c FROM Account</salesforce:salesforce-query>
    </salesforce:query>
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ items: payload map { customerId: $.Brightmart_Customer_Id__c }, page: 1 }]]></ee:set-payload>
      </ee:message>
    </ee:transform>
  </flow>`,
  yaml: { sbx: 'crm:\n  username: "mule.integration@brightmart.example.uat"\n', prd: 'crm:\n  username: "mule.integration@brightmart.example"\n' },
  suite: suite(CUS, `${test({
    name: 'get-customer-found',
    flow: cusGet,
    mocks: mock('salesforce:query', gives("[{ Id: '001A', Name: 'Mara Quinn', Loyalty_Tier__c: 'Gold', Contacts: { records: [{ Email: 'mara.quinn@mail.example' }] } }]")),
    event: attributes("{ uriParams: { customerId: 'C-7' } }"),
    asserts: equals('payload.name', "'Mara Quinn'"),
  })}

${test({
    name: 'get-customer-unknown',
    flow: cusGet,
    errorType: 'CUSTOMER:NOT_FOUND',
    mocks: mock('salesforce:query', gives('[]')),
    event: attributes("{ uriParams: { customerId: 'C-999' } }"),
    asserts: '',
  })}`),
  about: 'It reads one customer from Salesforce by the customer number (the External ID Brightmart_Customer_Id__c) and answers their name, mail address, segment and Salesforce ID.',
  operations: `GET /customers/{customerId} (flow ${cusGet}): query the Account with a parameter for the number, never by joining text. No record: raise CUSTOMER:NOT_FOUND and answer 404. Salesforce out of reach: 503.
GET /customers (flow ${cusList}): the customer numbers of all Accounts.`,
  setup: 'A Salesforce Config named Salesforce_Config with a basic connection: username ${crm.username} (from config-sbx.yaml and config-prd.yaml: mule.integration@brightmart.example.uat for Sandbox, mule.integration@brightmart.example for Production), password ${crm.password} (protected, from the Key Vault), URL https://${crm.host}/services/Soap/u/61.0.',
  test: 'One test of the GET flow: mock salesforce:query, call the flow with a flow-ref and assert the name in the answer. A second test with an empty result can expect CUSTOMER:NOT_FOUND.',
  checks: [
    chk('Configuration', 'The Salesforce connection takes username, password and address from properties', { has: `<salesforce:basic-connection(?=[^>]*username="${holder('crm.username')}")(?=[^>]*password="${holder('crm.password')}")(?=[^>]*url="[^"]*${holder('crm.host')})` }),
    chk('Configuration', 'config-sbx.yaml has the Sandbox integration user', { in: 'config-sbx.yaml', has: 'username:\\s*"?mule\\.integration@brightmart\\.example\\.uat' }),
    chk('Configuration', 'config-prd.yaml has the Production integration user', { in: 'config-prd.yaml', has: 'username:\\s*"?mule\\.integration@brightmart\\.example(?!\\.)' }),
    chk('GET /customers/{customerId}', 'The Account is queried by Brightmart_Customer_Id__c with a parameter', { has: inFlow(CUS, 'get', '/customers/{customerId}', "<salesforce:query[^>]*>.*Brightmart_Customer_Id__c\\s*=\\s*'?:\\w+") }),
    chk('GET /customers/{customerId}', 'An unknown number raises CUSTOMER:NOT_FOUND', { has: '<raise-error[^>]*type="CUSTOMER:NOT_FOUND"' }),
    chk('GET /customers/{customerId}', 'The error handler answers 404 for it and 503 when Salesforce is down', { has: 'type="CUSTOMER:NOT_FOUND"(?:(?!</on-error).)*value="404".*type="SALESFORCE:CONNECTIVITY"(?:(?!</on-error).)*value="503"|type="SALESFORCE:CONNECTIVITY"(?:(?!</on-error).)*value="503".*type="CUSTOMER:NOT_FOUND"(?:(?!</on-error).)*value="404"' }),
    chk('GET /customers', 'The list flow queries the Accounts', { has: inFlow(CUS, 'get', '/customers', '<salesforce:query') }),
  ],
  processor: 'salesforce:query',
  flow: cusGet,
}

// ---------- customers-sys-api-v1: version 1 over the same Salesforce ----------

const CUS1 = 'customers-sys-api-v1'
const cus1Get = flowName(CUS1, 'get', '/customers/{customerId}')
const cus1 = {
  app: CUS1,
  global: `${COMMON(CUS1, CUS)}

  <salesforce:sfdc-config name="Salesforce_Config">
    <salesforce:basic-connection username="@{crm.username}" password="@{crm.password}" url="https://@{crm.host}/services/Soap/u/61.0"/>
  </salesforce:sfdc-config>`,
  main: `${MAIN_FLOW(CUS1)}

  <flow name="${cus1Get}">
    ${log("GET customer (v1) ' ++ attributes.uriParams.customerId")}
    <salesforce:query config-ref="Salesforce_Config">
      <salesforce:salesforce-query>SELECT Id, Name, (SELECT Email FROM Contacts) FROM Account WHERE Brightmart_Customer_Id__c = ':id'</salesforce:salesforce-query>
      <salesforce:parameters>#[{ id: attributes.uriParams.customerId }]</salesforce:parameters>
    </salesforce:query>
    <choice>
      <when expression="#[isEmpty(payload)]">
        <raise-error type="CUSTOMER:NOT_FOUND" description="#['No customer ' ++ attributes.uriParams.customerId]"/>
      </when>
    </choice>
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  id: attributes.uriParams.customerId,
  fullName: payload[0].Name,
  email: payload[0].Contacts.records[0].Email default null
}]]></ee:set-payload>
      </ee:message>
    </ee:transform>
    <error-handler>
      <on-error-propagate type="CUSTOMER:NOT_FOUND">
        <set-variable variableName="httpStatus" value="404"/>
        <set-payload value='#[{ message: "Customer not found" }]'/>
      </on-error-propagate>
      <on-error-propagate type="SALESFORCE:CONNECTIVITY">
${fail(503, 'Salesforce cannot be reached')}
      </on-error-propagate>
    </error-handler>
  </flow>`,
  yaml: cus.yaml,
  suite: suite(CUS1, test({
    name: 'get-customer-in-the-version-1-shape',
    flow: cus1Get,
    mocks: mock('salesforce:query', gives("[{ Id: '001A', Name: 'Mara Quinn', Contacts: { records: [{ Email: 'mara.quinn@mail.example' }] } }]")),
    event: attributes("{ uriParams: { customerId: 'C-7' } }"),
    asserts: equals('payload.fullName', "'Mara Quinn'"),
  })),
  about: 'It is version 1 of the customer API (the Exchange asset customers-sys-api 1.6.0), deprecated, and it retires on 31 January 2027. returns-prc-api still calls it. It reads the same customer from Salesforce as version 2, but answers the old field names id, fullName and email.',
  operations: `GET /customers/{customerId} (flow ${cus1Get}): query the Account by Brightmart_Customer_Id__c with a parameter. No record: raise CUSTOMER:NOT_FOUND and answer 404. Salesforce out of reach: 503. Answer { id, fullName, email }: do not rename a field, a consumer of version 1 depends on these names.`,
  setup: cus.setup,
  test: 'One test of the GET flow: mock salesforce:query, call the flow with a flow-ref and assert payload.fullName.',
  checks: [
    ...cus.checks.slice(0, 3),
    chk('GET /customers/{customerId}', 'The Account is queried by Brightmart_Customer_Id__c with a parameter', { has: inFlow(CUS1, 'get', '/customers/{customerId}', "<salesforce:query[^>]*>.*Brightmart_Customer_Id__c\\s*=\\s*'?:\\w+") }),
    chk('GET /customers/{customerId}', 'The answer keeps the version 1 names, such as fullName', { has: inFlow(CUS1, 'get', '/customers/{customerId}', '<ee:transform(?:(?!</ee:transform>).)*fullName') }),
    ...cus.checks.slice(4, 6),
  ],
  processor: 'salesforce:query',
  flow: cus1Get,
}

// ---------- loyalty-sys-api: the loyalty platform ----------

const LOY = 'loyalty-sys-api'
const loyGet = flowName(LOY, 'get', '/members/{customerId}')
const loyPost = flowName(LOY, 'post', '/points')
const loy = {
  app: LOY,
  global: `${COMMON(LOY)}

  <http:request-config name="Loyalty_Config">
    <http:request-connection url="@{loyalty.url}"/>
  </http:request-config>`,
  main: `${MAIN_FLOW(LOY)}

  <flow name="${loyGet}">
    ${log("GET member ' ++ attributes.uriParams.customerId")}
    <http:request config-ref="Loyalty_Config" method="GET" path="#['/members/' ++ attributes.uriParams.customerId]">
      <http:headers>#[{ Authorization: 'Bearer ' ++ p('loyalty.token') }]</http:headers>
    </http:request>
    <error-handler>
      <on-error-propagate type="HTTP:NOT_FOUND">
        <set-variable variableName="httpStatus" value="404"/>
        <set-payload value='#[{ message: "Member not found" }]'/>
      </on-error-propagate>
      <on-error-propagate type="HTTP:CONNECTIVITY, HTTP:TIMEOUT">
${fail(503, 'The loyalty platform cannot be reached')}
      </on-error-propagate>
    </error-handler>
  </flow>

  <flow name="${loyPost}">
    ${log("POST points for ' ++ payload.customerId")}
    <http:request config-ref="Loyalty_Config" method="POST" path="/points">
      <http:headers>#[{ Authorization: 'Bearer ' ++ p('loyalty.token') }]</http:headers>
    </http:request>
    <error-handler>
      <on-error-propagate type="HTTP:CONNECTIVITY, HTTP:TIMEOUT">
${fail(503, 'The loyalty platform cannot be reached')}
      </on-error-propagate>
    </error-handler>
  </flow>`,
  yaml: { sbx: 'loyalty:\n  timeout: "4000"\n', prd: 'loyalty:\n  timeout: "4000"\n' },
  suite: suite(LOY, test({
    name: 'get-member',
    flow: loyGet,
    mocks: mock('http:request', gives("{ customerId: 'C-7', tier: 'Gold', points: 1280 }")),
    event: attributes("{ uriParams: { customerId: 'C-7' } }"),
    asserts: equals('payload.points', '1280'),
  })),
  about: 'It reads a loyalty member (tier and points) and adds points on the loyalty platform.',
  operations: `GET /members/{customerId} (flow ${loyGet}): request GET /members/<number> on the platform. 404 stays 404, platform out of reach: 503.
POST /points (flow ${loyPost}): pass the body on as POST /points.`,
  setup: 'An HTTP Request configuration named Loyalty_Config with URL ${loyalty.url}. Each request sends the header Authorization: Bearer <token>, read with p(\'loyalty.token\') so the token is never written down. config-sbx.yaml and config-prd.yaml exist for values that differ per environment.',
  test: 'One test of the GET flow: mock http:request, call the flow and assert the points.',
  checks: [
    chk('Configuration', 'The address of the platform is the property loyalty.url', { has: `<http:request-connection[^>]*url="${holder('loyalty.url')}"` }),
    chk('Configuration', 'The token is read from the property loyalty.token and never typed', { has: "(?:p\\(['\"]loyalty\\.token['\"]\\)|\\$\\{loyalty\\.token\\})", not: 'Bearer\\s+[A-Za-z0-9]{8,}' }),
    chk('Flows', 'GET /members/{customerId} calls the platform', { has: inFlow(LOY, 'get', '/members/{customerId}', '<http:request[^>]*config-ref="Loyalty_Config"') }),
    chk('Flows', 'POST /points calls the platform with POST', { has: inFlow(LOY, 'post', '/points', '<http:request(?=[^>]*method="POST")') }),
    chk('Error handling', 'An unknown member answers 404', { has: 'type="HTTP:NOT_FOUND"(?:(?!</on-error).)*value="404"' }),
    chk('Error handling', 'A platform out of reach answers 503', { has: 'type="HTTP:(?:CONNECTIVITY|TIMEOUT)[^"]*"(?:(?!</on-error).)*value="503"' }),
  ],
  processor: 'http:request',
  flow: loyGet,
}

// ---------- notifications-sys-api: mail and SMS ----------

const NOT = 'notifications-sys-api'
const notMail = flowName(NOT, 'post', '/emails')
const notSms = flowName(NOT, 'post', '/sms')
const nots = {
  app: NOT,
  global: `${COMMON(NOT)}

  <email:smtp-config name="Email_SMTP">
    <email:smtp-connection host="@{smtp.host}" port="@{smtp.port}" user="@{smtp.user}" password="@{mail.gateway.token}"/>
  </email:smtp-config>

  <http:request-config name="Sms_Gateway_Config">
    <http:request-connection url="@{mail.gateway.url}"/>
  </http:request-config>`,
  main: `${MAIN_FLOW(NOT)}

  <flow name="${notMail}">
    <choice>
      <when expression="#[isEmpty(payload.email default payload.to)]">
        <raise-error type="NOTIFICATION:NO_ADDRESS" description="The request has no address: send to or email"/>
      </when>
    </choice>
    ${log("Sending mail about order ' ++ (payload.orderId default '')")}
    <email:send config-ref="Email_SMTP" fromAddress="@{smtp.user}" subject="#[payload.subject default ('Your return for order ' ++ (payload.orderId default '') ++ ' is registered')]">
      <email:to-addresses>
        <email:to-address value="#[payload.email default payload.to]"/>
      </email:to-addresses>
      <email:body>
        <email:content>#[payload.text default 'Thank you. Brightmart']</email:content>
      </email:body>
    </email:send>
    <set-variable variableName="httpStatus" value="202"/>
    <set-payload value='#[{ status: "SENT" }]'/>
    <error-handler>
      <on-error-propagate type="NOTIFICATION:NO_ADDRESS">
        <set-variable variableName="httpStatus" value="400"/>
        <set-payload value='#[{ message: "No address" }]'/>
      </on-error-propagate>
      <on-error-propagate type="EMAIL:CONNECTIVITY">
${fail(503, 'The mail server cannot be reached')}
      </on-error-propagate>
    </error-handler>
  </flow>

  <flow name="${notSms}">
    ${log("Sending text message'")}
    <http:request config-ref="Sms_Gateway_Config" method="POST" path="/messages">
      <http:headers>#[{ Authorization: 'Bearer ' ++ p('mail.gateway.token') }]</http:headers>
    </http:request>
    <error-handler>
      <on-error-propagate type="HTTP:CONNECTIVITY, HTTP:TIMEOUT">
${fail(503, 'The SMS gateway cannot be reached')}
      </on-error-propagate>
    </error-handler>
  </flow>`,
  yaml: {
    sbx: 'smtp:\n  host: "mail.brightmart.lab"\n  port: "587"\n  user: "no-reply@brightmart.example"\n',
    prd: 'smtp:\n  host: "mail.brightmart.lab"\n  port: "587"\n  user: "no-reply@brightmart.example"\n',
  },
  suite: suite(NOT, test({
    name: 'send-mail',
    flow: notMail,
    mocks: mock('email:send', gives("{ messageId: 'M-1' }")),
    event: eventPayload("{ email: 'mara.quinn@mail.example', orderId: 'O-2001' }"),
    asserts: equals('payload.status', "'SENT'"),
  })),
  about: 'It sends the customer mail over SMTP and text messages through the SMS gateway. Other apps never talk to the mail server themselves.',
  operations: `POST /emails (flow ${notMail}): the address is payload.email or payload.to; none: raise NOTIFICATION:NO_ADDRESS and answer 400. Send with subject payload.subject, or "Your return for order <orderId> is registered". Answer 202 with status SENT. Mail server down: 503.
POST /sms (flow ${notSms}): POST /messages on the gateway.`,
  setup: 'An SMTP configuration named Email_SMTP: host ${smtp.host}, port ${smtp.port}, user ${smtp.user} (all in config-sbx.yaml and config-prd.yaml: mail.brightmart.lab, 587, no-reply@brightmart.example), password ${mail.gateway.token} (protected, from the Key Vault). An HTTP Request configuration named Sms_Gateway_Config with URL ${mail.gateway.url}; its requests send Authorization: Bearer with p(\'mail.gateway.token\').',
  test: 'One test of the mail flow: mock email:send, set the payload with an address and an order, and assert status SENT.',
  checks: [
    chk('Configuration', 'The SMTP connection uses properties, with the password from mail.gateway.token', { has: `<email:smtp-connection(?=[^>]*host="${holder('smtp.host')}")(?=[^>]*password="${holder('mail.gateway.token')}")` }),
    chk('Configuration', 'config-sbx.yaml and config-prd.yaml name the mail server', { in: 'config-sbx.yaml', has: 'host:\\s*"?mail\\.brightmart\\.lab' }),
    chk('Configuration', 'config-prd.yaml names the mail server and no password', { in: 'config-prd.yaml', has: 'host:\\s*"?mail\\.brightmart\\.lab', not: 'password:' }),
    chk('POST /emails', 'A request without an address is refused with 400', { has: 'type="NOTIFICATION:NO_ADDRESS"(?:(?!</on-error).)*value="400"' }),
    chk('POST /emails', 'The mail is sent with the SMTP configuration', { has: inFlow(NOT, 'post', '/emails', '<email:send[^>]*config-ref="Email_SMTP"') }),
    chk('POST /emails', 'A mail server out of reach answers 503', { has: 'type="EMAIL:CONNECTIVITY"(?:(?!</on-error).)*value="503"' }),
    chk('POST /sms', 'The text message goes to the gateway', { has: inFlow(NOT, 'post', '/sms', '<http:request[^>]*config-ref="Sms_Gateway_Config"') }),
  ],
  processor: 'email:send',
  flow: notMail,
}

// ---------- the Process APIs ----------

const call = (name, key) => `  <http:request-config name="${name}">
    <http:request-connection url="@{${key}}"/>
  </http:request-config>`
const request = (config, method, path, keep) => `<http:request config-ref="${config}" method="${method}" path="${path}" responseTimeout="@{http.timeout}">
      <http:headers>#[{ client_id: p('client.id'), client_secret: p('client.secret') }]</http:headers>
    </http:request>${keep ? `\n    <set-variable variableName="${keep}" value="#[payload]"/>` : ''}`
const timeoutYaml = { sbx: 'return:\n  currency: "EUR"\n', prd: 'return:\n  currency: "EUR"\n' }

const CPR = 'customers-prc-api'
const cprGet = flowName(CPR, 'get', '/customers/{customerId}/profile')
const cpr = {
  app: CPR,
  global: `${COMMON(CPR)}

${call('Customers_Sys_Config', 'customers-sys.url')}

${call('Loyalty_Sys_Config', 'loyalty-sys.url')}`,
  main: `${MAIN_FLOW(CPR)}

  <flow name="${cprGet}">
    ${log("Profile of ' ++ attributes.uriParams.customerId")}
    ${request('Customers_Sys_Config', 'GET', "#['/customers/' ++ attributes.uriParams.customerId]", 'customer')}
    <try>
      ${request('Loyalty_Sys_Config', 'GET', "#['/members/' ++ vars.customer.customerId]", 'member')}
      <error-handler>
        <on-error-continue type="ANY">
          <logger level="WARN" message="#['[' ++ correlationId ++ '] Loyalty not available, profile without points: ' ++ error.description]"/>
          <set-variable variableName="member" value="#[{ tier: null, points: null }]"/>
        </on-error-continue>
      </error-handler>
    </try>
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  customerId: vars.customer.customerId,
  name: vars.customer.name,
  tier: vars.member.tier,
  points: vars.member.points
}]]></ee:set-payload>
      </ee:message>
    </ee:transform>
    <error-handler>
      <on-error-propagate type="HTTP:NOT_FOUND">
        <set-variable variableName="httpStatus" value="404"/>
        <set-payload value='#[{ message: "Customer not found" }]'/>
      </on-error-propagate>
      <on-error-propagate type="HTTP:CONNECTIVITY, HTTP:TIMEOUT">
${fail(503, 'A system is not available')}
      </on-error-propagate>
    </error-handler>
  </flow>`,
  yaml: timeoutYaml,
  suite: suite(CPR, test({
    name: 'profile-without-loyalty',
    flow: cprGet,
    mocks: `${mock('http:request', gives("{ customerId: 'C-7', name: 'Mara Quinn' }"), 'Customers_Sys_Config')}
${mock('http:request', fails('HTTP:CONNECTIVITY'), 'Loyalty_Sys_Config')}`,
    event: attributes("{ uriParams: { customerId: 'C-7' } }"),
    asserts: `      <munit-tools:assert-that expression="#[vars.member.points]" is="#[MunitTools::nullValue()]"/>`,
  })),
  about: 'It joins the Salesforce customer (customers-sys-api) with the loyalty member (loyalty-sys-api). The mobile app shows this on its account page.',
  operations: `GET /customers/{customerId}/profile (flow ${cprGet}): read the customer first, then the member. Keep each answer in its own variable (Set Variable after the request), then build { customerId, name, tier, points }. The loyalty call sits in a Try with On Error Continue, so a loyalty outage gives a profile with no points instead of an error. Unknown customer: 404.`,
  setup: 'HTTP Request configurations Customers_Sys_Config (URL ${customers-sys.url}) and Loyalty_Sys_Config (URL ${loyalty-sys.url}). Every call sends the headers client_id and client_secret (p(\'client.id\'), p(\'client.secret\')) and uses responseTimeout ${http.timeout}.',
  test: 'One test that mocks the two requests apart (with-attribute config-ref), makes the loyalty one fail with HTTP:CONNECTIVITY and asserts that vars.member.points is null.',
  checks: [
    chk('Configuration', 'The addresses are the properties customers-sys.url and loyalty-sys.url', { has: `url="${holder('customers-sys.url')}".*url="${holder('loyalty-sys.url')}"|url="${holder('loyalty-sys.url')}".*url="${holder('customers-sys.url')}"` }),
    chk('Configuration', 'Each call authenticates with the client of the Process APIs', { has: "client_secret:\\s*p\\(['\"]client\\.secret['\"]\\)" }),
    chk('Configuration', 'Calls wait no longer than http.timeout', { has: `responseTimeout="${holder('http.timeout')}"` }),
    chk('Flow', 'The profile flow calls customers-sys-api', { has: inFlow(CPR, 'get', '/customers/{customerId}/profile', '<http:request[^>]*config-ref="Customers_Sys_Config"') }),
    chk('Flow', 'The loyalty call is inside a Try', { has: '<try[^>]*>(?:(?!</try>).)*config-ref="Loyalty_Sys_Config"' }),
    chk('Error handling', 'A loyalty failure is continued, so the profile still answers', { has: '<try[^>]*>(?:(?!</try>).)*<on-error-continue' }),
    chk('Error handling', 'An unknown customer answers 404', { has: 'type="HTTP:NOT_FOUND"(?:(?!</on-error).)*value="404"' }),
  ],
  processor: 'http:request',
  flow: cprGet,
}

const RET = 'returns-prc-api'
const retPost = flowName(RET, 'post', '/returns')
const retGet = flowName(RET, 'get', '/returns/{returnId}')
const ret = {
  app: RET,
  global: `${COMMON(RET)}

${call('Orders_Sys_Config', 'orders-sys.url')}

${call('Customers_Sys_V1_Config', 'customers-sys-v1.url')}

${call('Warehouse_Sys_Config', 'warehouse-sys.url')}

${call('Payments_Sys_Config', 'payments-sys.url')}

${call('Notifications_Sys_Config', 'notifications-sys.url')}`,
  main: `${MAIN_FLOW(RET)}

  <flow name="${retPost}">
    ${log("Return for order ' ++ payload.orderId")}
    <set-variable variableName="request" value="#[payload]"/>
    ${request('Orders_Sys_Config', 'GET', "#['/orders/' ++ vars.request.orderId]", 'order')}
    ${request('Customers_Sys_V1_Config', 'GET', "#['/customers/' ++ vars.order.customerId]", 'customer')}
    <set-payload value="#[{ orderId: vars.order.orderId, reason: vars.request.reason }]"/>
    ${request('Warehouse_Sys_Config', 'POST', '/receipts', 'receipt')}
    <set-variable variableName="refund" value="#[{ refundId: null }]"/>
    <try>
      <set-payload value="#[{ orderId: vars.order.orderId, amount: vars.order.total, currency: p('return.currency') }]"/>
      ${request('Payments_Sys_Config', 'POST', '/refunds', 'refund')}
      <error-handler>
        <on-error-continue type="ANY">
          <logger level="WARN" message="#['[' ++ correlationId ++ '] Refund pending for ' ++ vars.order.orderId ++ ': ' ++ error.description]"/>
        </on-error-continue>
      </error-handler>
    </try>
    <try>
      <set-payload value="#[{ orderId: vars.order.orderId, email: vars.customer.email, name: vars.customer.fullName, refundId: vars.refund.refundId }]"/>
      ${request('Notifications_Sys_Config', 'POST', '/emails', 'mail')}
      <error-handler>
        <on-error-continue type="ANY">
          <logger level="WARN" message="#['[' ++ correlationId ++ '] Return mail not sent: ' ++ error.description]"/>
        </on-error-continue>
      </error-handler>
    </try>
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  orderId: vars.order.orderId,
  receiptId: vars.receipt.receiptId,
  refundId: vars.refund.refundId,
  status: if (vars.refund.refundId == null) "REFUND_PENDING" else "REFUNDED"
}]]></ee:set-payload>
      </ee:message>
    </ee:transform>
    <set-variable variableName="httpStatus" value="201"/>
    <error-handler>
      <on-error-propagate type="HTTP:NOT_FOUND">
        <set-variable variableName="httpStatus" value="404"/>
        <set-payload value='#[{ message: "Order or customer not found" }]'/>
      </on-error-propagate>
      <on-error-propagate type="HTTP:CONNECTIVITY, HTTP:TIMEOUT">
${fail(503, 'A system is not available')}
      </on-error-propagate>
    </error-handler>
  </flow>

  <flow name="${retGet}">
    ${log("Status of return ' ++ attributes.uriParams.returnId")}
    ${request('Orders_Sys_Config', 'GET', "#['/orders/' ++ (attributes.queryParams.orderId default 'O-2001')]", 'order')}
    <set-payload value="#[{ returnId: attributes.uriParams.returnId, orderId: vars.order.orderId, status: vars.order.status }]"/>
  </flow>`,
  yaml: timeoutYaml,
  suite: suite(RET, test({
    name: 'return-with-payment-down',
    flow: retPost,
    mocks: `${mock('http:request', gives("{ orderId: 'O-2001', customerId: 'C-7', total: 24.9 }"), 'Orders_Sys_Config')}
${mock('http:request', gives("{ fullName: 'Mara Quinn', email: 'mara.quinn@mail.example' }"), 'Customers_Sys_V1_Config')}
${mock('http:request', gives("{ receiptId: 'RC-77' }"), 'Warehouse_Sys_Config')}
${mock('http:request', fails('HTTP:TIMEOUT'), 'Payments_Sys_Config')}
${mock('http:request', gives("{ status: 'SENT' }"), 'Notifications_Sys_Config')}`,
    event: eventPayload("{ orderId: 'O-2001', reason: 'damaged' }"),
    asserts: equals('payload.status', "'REFUND_PENDING'"),
  })),
  about: 'It runs one return in the order of the business: the order, the customer, the goods back to the warehouse, the money back, the mail.',
  operations: `POST /returns (flow ${retPost}): keep the request in a variable. 1) GET the order from orders-sys-api. 2) GET the customer from customers-sys-api v1 (it answers fullName and email). 3) POST /receipts on warehouse-sys-api. 4) POST /refunds on payments-sys-api inside a Try that continues on an error. 5) POST /emails on notifications-sys-api inside a second Try that continues. Answer 201 with { orderId, receiptId, refundId, status }, where status is REFUND_PENDING when there is no refund ID.
GET /returns/{returnId} (flow ${retGet}): the status of the order of a return (query parameter orderId).`,
  setup: 'Five HTTP Request configurations: Orders_Sys_Config (${orders-sys.url}), Customers_Sys_V1_Config (${customers-sys-v1.url}), Warehouse_Sys_Config (${warehouse-sys.url}), Payments_Sys_Config (${payments-sys.url}), Notifications_Sys_Config (${notifications-sys.url}). Every call sends client_id and client_secret and uses responseTimeout ${http.timeout}. The currency is return.currency in config-sbx.yaml and config-prd.yaml (EUR).',
  test: 'One test that mocks the five requests apart (with-attribute config-ref), makes the payment one fail with HTTP:TIMEOUT and asserts status REFUND_PENDING.',
  checks: [
    chk('Configuration', 'The five addresses are properties', { has: `url="${holder('orders-sys.url')}"` }),
    chk('Configuration', 'customers-sys-api v1 has its own address property', { has: `url="${holder('customers-sys-v1.url')}"` }),
    chk('Configuration', 'Payments, warehouse and notifications addresses are properties', { has: `(?=.*url="${holder('payments-sys.url')}")(?=.*url="${holder('warehouse-sys.url')}")(?=.*url="${holder('notifications-sys.url')}")` }),
    chk('Configuration', 'Each call authenticates with client_id and client_secret from properties', { has: "client_secret:\\s*p\\(['\"]client\\.secret['\"]\\)" }),
    chk('POST /returns', 'It reads the order, then the customer, then books the goods in the warehouse', { has: inFlow(RET, 'post', '/returns', 'config-ref="Orders_Sys_Config".*config-ref="Customers_Sys_V1_Config".*config-ref="Warehouse_Sys_Config".*config-ref="Payments_Sys_Config".*config-ref="Notifications_Sys_Config"') }),
    chk('Error handling', 'A payment failure is continued and leaves the refund pending', { has: '<try[^>]*>(?:(?!</try>).)*config-ref="Payments_Sys_Config"(?:(?!</try>).)*<on-error-continue' }),
    chk('Error handling', 'A mail failure never fails the return', { has: '<try[^>]*>(?:(?!</try>).)*config-ref="Notifications_Sys_Config"(?:(?!</try>).)*<on-error-continue' }),
    chk('POST /returns', 'The answer says REFUND_PENDING when no refund was made', { has: 'REFUND_PENDING' }),
    chk('GET /returns/{returnId}', 'The status flow reads the order', { has: inFlow(RET, 'get', '/returns/{returnId}', 'config-ref="Orders_Sys_Config"') }),
  ],
  processor: 'http:request',
  flow: retPost,
}

export const PROJECTS = { [CUS]: cus, [CUS1]: cus1, [LOY]: loy, [NOT]: nots, [CPR]: cpr, [RET]: ret }

// ---------- the project a learner starts with ----------

const operationsOf = {
  [CUS]: [cusGet, cusList],
  [CUS1]: [cus1Get],
  [LOY]: [loyGet, loyPost],
  [NOT]: [notMail, notSms],
  [CPR]: [cprGet],
  [RET]: [retPost, retGet],
}

const starterMain = (app) => wrapMule(
  operationsOf[app].map((name) => `  <flow name="${name}">\n    <logger level="INFO" message="TODO"/>\n  </flow>`).join('\n\n'),
)
const STARTER_GLOBAL = (app) => xml(`${COMMON(app).split('\n').filter((l) => l.includes('config.yaml')).join('\n')}`)

const modelFiles = (p) => ({
  [MAIN(p.app)]: xml(p.main),
  [GLOBAL]: xml(p.global),
  [SBX_YAML]: p.yaml.sbx,
  [PRD_YAML]: p.yaml.prd,
  [suitePath(p.app)]: p.suite,
})

// ---------- the checks that every project shares ----------

const shared = (p) => [
  chk('Configuration', 'The project reads config.yaml and the file of its environment', { has: 'file="config\\.yaml".*file="config-\\$\\{mule\\.env\\}\\.yaml"|file="config-\\$\\{mule\\.env\\}\\.yaml".*file="config\\.yaml"' }),
  chk('API', 'The HTTP listener takes its port from http.port', { has: `<http:listener-connection[^>]*port="${holder('http.port')}"` }),
  chk('API', 'The main flow routes with APIkit', { has: `<flow name="${p.app}-main"(?:(?!</flow>).)*<apikit:router` }),
  chk('API', 'API Autodiscovery pairs the app with its instance on the property api.id', { has: `<api-gateway:autodiscovery(?=[^>]*apiId="${holder('api.id')}")(?=[^>]*flowRef="${p.app}-main")` }),
  chk('API', 'The main flow answers APIKit errors with 400 and 404', { has: 'type="APIKIT:BAD_REQUEST"(?:(?!</on-error).)*value="400"' }),
]
const logging = (p) => chk('Logging', 'The flow logs each request with its correlation ID', { has: `<flow name="${rx(p.flow)}"(?:(?!</flow>).)*<logger[^>]*correlationId` })
const munitChecks = (p) => [
  chk('MUnit test', `A test in ${suitePath(p.app)} calls the flow`, { in: 'test-suite.xml', has: `<flow-ref name="${rx(p.flow)}"` }),
  chk('MUnit test', `The test mocks ${p.processor}, so it needs no real system`, { in: 'test-suite.xml', has: `<munit-tools:mock-when processor="${p.processor}"` }),
  chk('MUnit test', 'The test asserts something about the result', { in: 'test-suite.xml', has: '<munit-tools:assert-that ' }),
]

const brief = (p) => `Build ${p.app} ${versionOf(p.app)}. ${p.about}

What to build:
1. Configuration. In global.xml: the properties files config.yaml and config-\${mule.env}.yaml (create config-sbx.yaml and config-prd.yaml in src/main/resources), the HTTP listener on \${http.port}, the APIkit configuration ${p.app}-config, and: ${p.setup}
2. Main flow ${p.app}-main in ${p.app}.xml: HTTP listener on /api/*, APIkit router, error handler for APIKIT:BAD_REQUEST (400) and APIKIT:NOT_FOUND (404), and API Autodiscovery with API ID \${api.id} and Flow Name ${p.app}-main.
3. ${p.operations}
4. Every flow logs the request with its correlationId, and logs an ERROR or WARN with the error text.
5. MUnit: Run, Run As, MUnit Test opens the MUnit view; Add test for flow creates src/test/munit/${p.app}-test-suite.xml. ${p.test} Run the tests until they are green.

Then Project, Team, Commit and Push. The pipeline builds ${p.app}-${versionOf(p.app)}-mule-application.jar.`

// ---------- start, done, solve ----------

export function withProjects(state) {
  let s = state
  for (const p of Object.values(PROJECTS)) {
    const project = {
      ...projectOf({ name: p.app, pkg: p.app, files: { [MAIN(p.app)]: starterMain(p.app), [GLOBAL]: STARTER_GLOBAL(p.app), [YAML]: 'http:\n  port: "8081"\n' } }),
      version: versionOf(p.app),
    }
    s = withProject(s, project, taskOf({
      title: `Build ${p.app}`,
      brief: brief(p),
      checks: [...shared(p), ...p.checks, logging(p), ...munitChecks(p)],
      fixedFiles: modelFiles(p),
      doneText: 'Every line is done. Commit and Push, and see that the MUnit tests are green.',
      countText: 'lines done',
    }))
  }
  return s
}

const designs = new Map()
const designOf = (files) => (path) => {
  const text = files[path]
  if (!designs.has(text)) {
    let result
    try {
      result = /<mule[\s>/]/.test(text) && !/<(flow|sub-flow|error-handler)[\s>]/.test(text) ? { design: { flows: [] } } : { design: fromXml(text, { includeErrorHandlers: true }).design }
    } catch (e) {
      result = { design: null, error: e.message }
    }
    if (designs.size > 60) designs.clear()
    designs.set(text, result)
  }
  return designs.get(text)
}
const green = new WeakMap()
// every suite of the project runs and has at least one test, and no test fails
export function testsPass(project) {
  if (!project?.files) return false
  if (!green.has(project.files)) {
    let ok = false
    try {
      const suites = runSuites(project.files, designOf(project.files))
      const tests = suites.flatMap((x) => x.tests).filter((t) => !t.ignore)
      ok = suites.every((x) => !x.error) && tests.length > 0 && tests.every((t) => t.pass)
    } catch {
      ok = false
    }
    green.set(project.files, ok)
  }
  return green.get(project.files)
}

export const built = (s, app) => {
  const p = s.studio?.find((x) => x.name === app)
  return Boolean(s.studioTasks?.[app] && p?.taskDone && p.jar && testsPass(p))
}
export const buildApp = (s, app) => solveProject(s, app)
