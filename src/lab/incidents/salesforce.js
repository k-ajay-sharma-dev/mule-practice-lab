// Production incidents of the salesforce failures: what is done in the consoles. The contract is in ./index.js.
import { stopApp } from '../platform.js'
import {
  assignPermset, createUser, duplicateGroups, editField, fieldOf, mergeAccounts, newSalesforce, objectOf, orgOf, setFieldAccess, setObjectAccess, setUserActive, userOf,
} from '../platform-salesforce.js'
import { app } from './kit.js'
import { extraStep } from './http.js'
import { inStudio } from './second.js'

const ORG = 'Production'
const org = (s) => orgOf(s, ORG)
const seedOrg = (s, change) => {
  s.salesforce ??= newSalesforce({ created: s.clock })
  change(s.salesforce.orgs[ORG])
}

// ---------- the account made twice ----------

const COPIES = [
  ['Pier Nine Grocers', 'HC-9001'],
  ['Saltmere Kiosk', 'HC-9002'],
]
const mergeAndHold = {
  where: 'Salesforce',
  how: (f) => `Runtime Manager: Stop ${f.app}, so the queue is held. Salesforce, Accounts: under Possible duplicates, Merge Accounts for each pair. Merging keeps the contacts and orders.`,
  seed: (s) =>
    seedOrg(s, (o) => {
      COPIES.forEach(([Name, key], i) => {
        for (const n of [1, 2]) o.records.Account.push({ ...o.records.Account[0], Id: `001Hb0copy00${i}${n}AAA`, Name, Brightmart_Customer_Id__c: key })
      })
      o.objects.Account.fields.push({ name: 'ERP_Customer_Id__c', label: 'ERP Customer Id', type: 'string', length: 20, custom: true })
    }),
  done: (s, f) => app(s, f)?.status === 'Stopped' && Boolean(org(s)) && !duplicateGroups(org(s)).length,
  solve: (s, f) => duplicateGroups(org(s)).reduce((n, g) => mergeAccounts(n, ORG, g[0].Id, g.map((r) => r.Id)), stopApp(s, f.app)),
}

// ---------- the JWT login of a person who left ----------

const PERSON = 'd.moreau@example-bayline.com'
const SERVICE = 'svc-mule-cases@example-bayline.com'
const PERMSET = 'Mule_Cases_Sync'
const CASE = {
  label: 'Case',
  prefix: '500',
  rules: [],
  fields: [
    { name: 'Subject', label: 'Subject', type: 'string' },
    { name: 'Ticket_Id__c', label: 'Ticket Id', type: 'string', custom: true, externalId: true, unique: true },
    { name: 'Priority__c', label: 'Priority', type: 'string', custom: true },
  ],
}
const reactivate = {
  where: 'Salesforce',
  how: () => `The Salesforce admin agrees to 48 hours. Salesforce, Setup, Users: Activate the user ${PERSON}.`,
  seed: (s) =>
    seedOrg(s, (o) => {
      o.users.push({ username: PERSON, name: 'Denis Moreau', profile: 'System Administrator', license: 'Salesforce', permsets: [], password: 'lab-left', token: 'labTokenGone', active: false })
      o.objects.Case = structuredClone(CASE)
      o.records.Case = []
      o.permsets[PERMSET] = { label: 'Mule Cases Sync', apiEnabled: true, objects: {}, fields: {} }
      o.connectedApps[0].permsets.push(PERMSET)
    }),
  done: (s) => Boolean(userOf(org(s), PERSON)?.active),
  solve: (s) => setUserActive(s, ORG, PERSON, true),
}
const FIELDS = ['Ticket_Id__c', 'Priority__c']
const caseAccess = {
  where: 'Salesforce',
  how: () => `The integration user may log in but may not write cases. Salesforce, Setup, Permission Sets, Mule Cases Sync: under Object Settings give Case Create and Edit, and under Field Permissions of Case give Edit Access to ${FIELDS.join(' and ')}. Do not give an admin profile.`,
  done: (s) => {
    const p = org(s)?.permsets?.[PERMSET]
    return Boolean(p) && ['C', 'E'].every((c) => String(p.objects.Case ?? '').includes(c)) && FIELDS.every((x) => p.fields[`Case.${x}`] === 'edit') && userOf(org(s), SERVICE)?.profile !== 'System Administrator'
  },
  solve: (s) => FIELDS.reduce((n, x) => setFieldAccess(n, ORG, 'permset', PERMSET, 'Case', x, 'edit'), setObjectAccess(s, ORG, 'permset', PERMSET, 'Case', 'CRE')),
}

export const QUICK = {
  'salesforce-duplicate-on-retry': mergeAndHold,
  'salesforce-jwt-invalid-grant': reactivate,
}

export const FIX = {}

// the second problem is a change in the code: the file as the first fix left it, changed in Studio and deployed again
const code = (name, say, before, after, ...need) => inStudio({ name, say, before, after, need })

export const SECOND = {
  'salesforce-jwt-invalid-grant': caseAccess,
  'salesforce-request-limit': code(
    'bulk-job-guard',
    'keep the open job id in an object store, and before a new job ask for the state of that job (get-job-info-bulk-api-v2): create a job only when it says JobComplete.',
    `<salesforce:create-job-bulk-api-v2 config-ref="Salesforce_Config" object="Account" operation="upsert"/>`,
    `<os:retrieve key="openJob" target="openJob"/>
<salesforce:get-job-info-bulk-api-v2 config-ref="Salesforce_Config" id="#[vars.openJob]"/>
<choice>
  <when expression="#[payload.state == 'JobComplete']">
    <salesforce:create-job-bulk-api-v2 config-ref="Salesforce_Config" object="Account" operation="upsert"/>
    <os:store key="openJob"><os:value>#[payload.id]</os:value></os:store>
  </when>
</choice>`,
    /<salesforce:get-job-info-bulk-api-v2\b/,
    /JobComplete/,
    /<os:store\b/,
  ),
  'salesforce-lock-row': code(
    'contact-chunks',
    'put a Try with On Error Continue around the create inside the For Each, and publish a failed chunk to a rejects queue.',
    `<foreach collection="#[payload]" batchSize="200">
  <salesforce:create config-ref="Salesforce_Config" type="Contact"/>
</foreach>`,
    `<foreach collection="#[payload]" batchSize="200">
  <try>
    <salesforce:create config-ref="Salesforce_Config" type="Contact"/>
    <error-handler>
      <on-error-continue type="ANY">
        <anypoint-mq:publish config-ref="MQ" destination="contact-rejects"/>
      </on-error-continue>
    </error-handler>
  </try>
</foreach>`,
    /<foreach\b[\s\S]*<try\b[\s\S]*<on-error-continue[\s\S]*publish[\s\S]*<\/foreach>/,
  ),
  'salesforce-duplicate-on-retry': code(
    'upsert-retry',
    'put a Try around the upsert inside Until Successful: on DUPLICATE_VALUE, query the account by ERP_Customer_Id__c and go on with its id.',
    `<until-successful maxRetries="3" millisBetweenRetries="2000">
  <salesforce:upsert config-ref="Salesforce_Config" objectType="Account" externalIdFieldName="ERP_Customer_Id__c"/>
</until-successful>`,
    `<until-successful maxRetries="3" millisBetweenRetries="2000">
  <try>
    <salesforce:upsert config-ref="Salesforce_Config" objectType="Account" externalIdFieldName="ERP_Customer_Id__c"/>
    <error-handler>
      <on-error-continue when="#[error.description contains 'DUPLICATE_VALUE']">
        <salesforce:query config-ref="Salesforce_Config">
          <salesforce:salesforce-query>SELECT Id FROM Account WHERE ERP_Customer_Id__c = ':id'</salesforce:salesforce-query>
        </salesforce:query>
      </on-error-continue>
    </error-handler>
  </try>
</until-successful>`,
    /DUPLICATE_VALUE/,
    /<salesforce:query\b[\s\S]*ERP_Customer_Id__c/,
  ),
  'salesforce-deleted-missing': code(
    'merged-orders',
    'also select MasterRecordId, and add a Database update that moves the orders of a deleted customer to the master customer.',
    `<salesforce:query-all config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id, Name, IsDeleted, SystemModstamp FROM Account</salesforce:salesforce-query>
</salesforce:query-all>`,
    `<salesforce:query-all config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id, Name, IsDeleted, MasterRecordId, SystemModstamp FROM Account</salesforce:salesforce-query>
</salesforce:query-all>
<db:update config-ref="Warehouse_DB">
  <db:sql>UPDATE DW.ORDERS SET sfdc_id = :master WHERE sfdc_id = :deleted</db:sql>
</db:update>`,
    /SELECT[^<]*MasterRecordId/i,
    /<db:update\b[\s\S]*ORDER/i,
  ),
  'salesforce-duplicate-external-id': code(
    'change-rows',
    'merge the change rows of each account in time order (groupBy the account number, then reduce with ++), in place of keeping only the latest row.',
    `<set-variable variableName="accounts" value="#[(payload orderBy -($.changedAt as DateTime)) distinctBy $.accountNo]"/>`,
    `<set-variable variableName="accounts" value="#[valuesOf(payload groupBy $.accountNo) map (($ orderBy $.changedAt) reduce ((row, all = {}) -> all ++ row))]"/>`,
    /groupBy[\s\S]*(reduce|\+\+)/,
  ),
  'salesforce-save-result-ignored': code(
    'rejected-leads',
    'write each refused row to the table REJECTED_LEAD with its error code and status, so it stays until someone closes it.',
    `<foreach collection="#[vars.refused]">
  <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="signup-rejects"/>
</foreach>`,
    `<foreach collection="#[vars.refused]">
  <db:insert config-ref="Database_Config">
    <db:sql>INSERT INTO REJECTED_LEAD (email, error_code, status, received_at) VALUES (:email, :code, 'OPEN', CURRENT_TIMESTAMP)</db:sql>
  </db:insert>
</foreach>`,
    /INSERT INTO\s+REJECTED_LEAD/i,
  ),
  'salesforce-query-out-of-memory': code(
    'order-line-insert',
    'make a rerun harmless: change the insert into a MERGE keyed on line_id.',
    `<db:bulk-insert config-ref="Database_Config">
  <db:sql>INSERT INTO RPT.ORDER_LINE (line_id, order_no, qty) VALUES (:line_id, :order_no, :qty)</db:sql>
</db:bulk-insert>`,
    `<db:bulk-insert config-ref="Database_Config">
  <db:sql>MERGE INTO RPT.ORDER_LINE t USING (SELECT :line_id AS line_id FROM dual) s ON (t.line_id = s.line_id)
    WHEN MATCHED THEN UPDATE SET qty = :qty
    WHEN NOT MATCHED THEN INSERT (line_id, order_no, qty) VALUES (:line_id, :order_no, :qty)</db:sql>
</db:bulk-insert>`,
    /MERGE\s+INTO[\s\S]*line_id/i,
  ),
  'salesforce-soql-apostrophe': code(
    'account-lookup',
    'query on Name and BillingPostalCode, both as named parameters, and answer 422 when there is not exactly one row.',
    `<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id FROM Account WHERE Name = ':customerName'</salesforce:salesforce-query>
</salesforce:query>`,
    `<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id FROM Account WHERE Name = ':customerName' AND BillingPostalCode = ':postalCode'</salesforce:salesforce-query>
</salesforce:query>
<choice>
  <when expression="#[sizeOf(payload) != 1]">
    <set-variable variableName="httpStatus" value="422"/>
  </when>
</choice>`,
    /BillingPostalCode\s*=\s*'?:\w+/,
    /422/,
  ),
  'salesforce-event-gap-after-restart': code(
    'replay-store',
    'give the Idempotent Message Validator a persistent object store (os:private-object-store) with an entry TTL of 4 days.',
    `<idempotent-message-validator idExpression="#[attributes.replayId]"/>`,
    `<idempotent-message-validator idExpression="#[attributes.replayId]">
  <os:private-object-store persistent="true" entryTtl="4" entryTtlUnit="DAYS"/>
</idempotent-message-validator>`,
    /object-store\b[^>]*persistent="true"/,
    /entryTtl="[4-9]"/,
    /entryTtlUnit="DAYS"/,
  ),
  'salesforce-date-format-rejected': code(
    'delivery-date',
    'choose the format by the length of the text (sizeOf): dd/MM/yy for 8 characters and dd/MM/yyyy for 10.',
    `<set-variable variableName="deliveryDate" value='#[payload.deliveryDate as Date {format: "dd/MM/yyyy"}]'/>`,
    `<set-variable variableName="deliveryDate" value='#[payload.deliveryDate as Date {format: if (sizeOf(payload.deliveryDate) == 8) "dd/MM/yy" else "dd/MM/yyyy"}]'/>`,
    /sizeOf/,
    /dd\/MM\/yy["']/,
    /dd\/MM\/yyyy/,
  ),
  'salesforce-record-type-id-hardcoded': code(
    'region-mapping',
    'map the region code of the partner to a value of the record type with a lookup table (such as { Nordic: \'North\' }[payload.region]), and publish unknown codes to a rejects queue.',
    `<set-variable variableName="region" value="#[payload.region]"/>`,
    `<set-variable variableName="region" value="#[{ Nordic: 'North', North: 'North', South: 'South', East: 'East', West: 'West' }[payload.region]]"/>
<choice>
  <when expression="#[vars.region == null]">
    <anypoint-mq:publish config-ref="MQ" destination="partner-rejects"/>
  </when>
</choice>`,
    /\[\s*payload\.region\s*\]/,
    /publish/,
  ),
  'salesforce-nested-null-children': code(
    'large-accounts',
    'for an account whose Contacts.done is false, read its contacts with a Salesforce Query on Contact by AccountId.',
    `<foreach collection="#[payload]">
  <logger level="DEBUG" message="#[payload.Name]"/>
</foreach>`,
    `<foreach collection="#[payload]">
  <choice>
    <when expression="#[payload.Contacts.done == false]">
      <salesforce:query config-ref="Salesforce_Config">
        <salesforce:salesforce-query>SELECT Id, Email FROM Contact WHERE AccountId = ':accountId'</salesforce:salesforce-query>
      </salesforce:query>
    </when>
  </choice>
</foreach>`,
    /Contacts\.done/,
    /FROM Contact\b[\s\S]*AccountId/,
  ),
}

export const OVERRIDES = {
  'salesforce-duplicate-on-retry': (lab, { f }) =>
    extraStep(lab, f, {
      title: 'Make the external id unique in Salesforce',
      how: 'An upsert needs a field to match on. Salesforce, Object Manager, Account, Fields and Relationships: edit ERP_Customer_Id__c and select External ID and Unique.',
      done: (s) => {
        const field = fieldOf(objectOf(org(s), 'Account'), 'ERP_Customer_Id__c')
        return Boolean(field?.externalId && field.unique)
      },
      solve: (s) => editField(s, ORG, 'Account', 'ERP_Customer_Id__c', { externalId: true, unique: true }).state,
    }),
  'salesforce-jwt-invalid-grant': (lab, { f }) =>
    extraStep(lab, f, {
      title: 'Create the integration user in Salesforce',
      how: `Salesforce, Setup, Users, New User: username ${SERVICE}, profile Minimum Access - API Only Integrations, any last name and any password of at least 8 characters (the form asks for one; the app logs in with its certificate, not with this password). Save. Then give that user the permission set Mule Cases Sync (Add Assignment). The connected app already pre-authorizes it.`,
      done: (s) => Boolean(userOf(org(s), SERVICE)?.permsets.includes(PERMSET)),
      solve: (s) => assignPermset(createUser(s, ORG, { username: SERVICE, name: 'Mule Cases', profile: 'Minimum Access - API Only Integrations', password: 'lab-svc-cases' }).state, ORG, SERVICE, PERMSET),
    }),
}
