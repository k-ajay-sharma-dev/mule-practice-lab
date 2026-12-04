// Studio fix tasks of the labs of Salesforce and SAP, Epic and healthcare. See studio-fix.js for the shape of an entry.
// Skipped, because the cause is a platform or environment setting and not the Mule XML: p-sf-login (security token and lockout),
// p-sf-jwt-bearer (audience, certificate, pre-authorized user), p-epic-jwt (key, kid and registration at Epic),
// p-epic-scope (scope in the app registration and the property).

import { chk } from '../studio-project/kit.js'

const LIMITS_BROKEN = `<flow name="nightly-customer-sync">
  <scheduler><scheduling-strategy><cron expression="0 0 1 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <file:read config-ref="Customer_Master_Config" path="customers/customers.csv" outputMimeType="application/csv"/>
  <logger level="INFO" message="Customer master read, upserting every customer"/>
  <foreach>
    <ee:transform doc:name="One customer to an Account">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ Brightmart_Customer_Id__c: payload.id, Name: payload.name, BillingCountry: payload.country }]]></ee:set-payload></ee:message>
    </ee:transform>
    <salesforce:upsert config-ref="Salesforce_Config" type="Account" externalIdFieldName="Brightmart_Customer_Id__c"/>
  </foreach>
  <logger level="INFO" message="Nightly sync finished"/>
</flow>`

const LIMITS_FIXED = `<flow name="nightly-customer-sync">
  <scheduler><scheduling-strategy><cron expression="0 0 1 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <http:request config-ref="Salesforce_REST" method="GET" path="/services/data/v61.0/limits" target="limits"/>
  <choice>
    <when expression="#[vars.limits.DailyApiRequests.Remaining &lt; 20000]">
      <raise-error type="APP:LIMITS_LOW" description="Not enough API requests left for the run"/>
    </when>
  </choice>
  <file:read config-ref="Customer_Master_Config" path="customers/customers.csv" outputMimeType="application/csv"/>
  <ee:transform doc:name="Customers to the CSV of the job">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload map (c) -> { Brightmart_Customer_Id__c: c.id, Name: c.name, BillingCountry: c.country }]]></ee:set-payload></ee:message>
  </ee:transform>
  <salesforce:create-job-bulk-api-v2 config-ref="Salesforce_Config" operation="upsert" objectType="Account" externalIdFieldName="Brightmart_Customer_Id__c"/>
  <salesforce:upload-job-data-bulk-api-v2 config-ref="Salesforce_Config"/>
  <salesforce:upload-job-complete-bulk-api-v2 config-ref="Salesforce_Config"/>
  <logger level="INFO" message="Nightly sync job closed"/>
</flow>`

const EXTID_BROKEN = `<flow name="account-master-sync">
  <scheduler><scheduling-strategy><fixed-frequency frequency="10" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <http:request config-ref="Customer_Master_Config" method="GET" path="/customers/changed"/>
  <foreach>
    <set-variable variableName="customer" value="#[payload]"/>
    <salesforce:query config-ref="Salesforce_Config">
      <salesforce:salesforce-query><![CDATA[SELECT Id FROM Account WHERE Name = :name]]></salesforce:salesforce-query>
      <salesforce:parameters>#[{ name: vars.customer.name }]</salesforce:parameters>
    </salesforce:query>
    <choice>
      <when expression="#[sizeOf(payload) > 0]">
        <salesforce:update config-ref="Salesforce_Config" type="Account">
          <salesforce:records>#[[{ Id: payload[0].Id, Name: vars.customer.name, BillingCountry: vars.customer.country }]]</salesforce:records>
        </salesforce:update>
      </when>
      <otherwise>
        <salesforce:create config-ref="Salesforce_Config" type="Account">
          <salesforce:records>#[[{ Name: vars.customer.name, Brightmart_Customer_Id__c: vars.customer.id, BillingCountry: vars.customer.country }]]</salesforce:records>
        </salesforce:create>
      </otherwise>
    </choice>
  </foreach>
</flow>`

const EXTID_FIXED = `<flow name="account-master-sync">
  <scheduler><scheduling-strategy><fixed-frequency frequency="10" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <http:request config-ref="Customer_Master_Config" method="GET" path="/customers/changed"/>
  <ee:transform doc:name="Customers to Accounts">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map (c) -> {
  Brightmart_Customer_Id__c: c.id,
  Name: c.name,
  BillingCountry: c.countryCode
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <salesforce:upsert config-ref="Salesforce_Config" type="Account" externalIdFieldName="Brightmart_Customer_Id__c"/>
</flow>`

const CDC_BROKEN = `<flow name="account-change-listener">
  <salesforce:subscribe-channel-listener config-ref="Salesforce_Config" streamingChannel="/data/AccountChangeEvent" replayOption="FROM_REPLAY_ID" replayId="5271043"/>
  <logger level="INFO" message="#['Change of ' ++ payload.ChangeEventHeader.recordIds[0]]"/>
  <choice>
    <when expression="#[payload.Loyalty_Tier__c != null]">
      <db:update config-ref="Loyalty_DB_Config">
        <db:sql>UPDATE loyalty_member SET tier = :tier WHERE account_id = :id</db:sql>
        <db:input-parameters>#[{ tier: payload.Loyalty_Tier__c, id: payload.ChangeEventHeader.recordIds[0] }]</db:input-parameters>
      </db:update>
      <email:send config-ref="Mail_Config" toAddresses="#[[payload.Email__c]]" subject="Your loyalty tier changed"/>
    </when>
  </choice>
</flow>`

const CDC_FIXED = `<flow name="account-change-listener">
  <salesforce:subscribe-channel-listener config-ref="Salesforce_Config" streamingChannel="/data/AccountChangeEvent" replayOption="ALL"/>
  <idempotent-message-validator idExpression="#[payload.ChangeEventHeader.recordIds[0] ++ '-' ++ payload.ChangeEventHeader.commitTimestamp]" objectStore="Change_Event_Store"/>
  <logger level="INFO" message="#['Change of ' ++ payload.ChangeEventHeader.recordIds[0]]"/>
  <choice>
    <when expression="#[payload.Loyalty_Tier__c != null]">
      <db:update config-ref="Loyalty_DB_Config">
        <db:sql>UPDATE loyalty_member SET tier = :tier WHERE account_id = :id</db:sql>
        <db:input-parameters>#[{ tier: payload.Loyalty_Tier__c, id: payload.ChangeEventHeader.recordIds[0] }]</db:input-parameters>
      </db:update>
      <email:send config-ref="Mail_Config" toAddresses="#[[payload.Email__c]]" subject="Your loyalty tier changed"/>
    </when>
  </choice>
  <error-handler>
    <on-error-continue type="MULE:DUPLICATE_MESSAGE">
      <logger level="INFO" message="Change already processed, skipped"/>
    </on-error-continue>
  </error-handler>
</flow>`

const IDOC_BROKEN = `<flow name="web-order-to-sap">
  <http:listener config-ref="HTTP_Listener_config" path="/orders"/>
  <ee:transform doc:name="Web order to ORDERS05">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/xml
---
{ ORDERS05: { IDOC: { E1EDK14: { QUALF: "008", ORGID: "1000 10 00" }, E1EDP01: payload.items map (i) -> { MATNR: i.sku, MENGE: i.qty } } } }]]></ee:set-payload></ee:message>
  </ee:transform>
  <sap:send config-ref="SAP_Config" key="ORDERS05"/>
  <logger level="INFO" message="Send IDoc completed"/>
  <set-payload value="#[output application/json --- { status: 'accepted' }]"/>
</flow>`

const IDOC_FIXED = `<flow name="web-order-to-sap">
  <http:listener config-ref="HTTP_Listener_config" path="/orders"/>
  <ee:transform doc:name="Web order to ORDERS05">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/xml
---
{ ORDERS05: { IDOC: { E1EDK14: { QUALF: "008", ORGID: "1000 10 00" }, E1EDP01: payload.items map (i) -> { MATNR: i.sku, MENGE: i.qty } } } }]]></ee:set-payload></ee:message>
  </ee:transform>
  <sap:send config-ref="SAP_Config" key="ORDERS05"/>
  <logger level="INFO" message="Send IDoc completed"/>
  <set-payload value="#[output application/json --- { status: 'accepted' }]"/>
</flow>

<flow name="idoc-status-flow">
  <sap:document-listener config-ref="SAP_Config" programId="BRIGHTWEB_MULE"/>
  <choice>
    <when expression="#[payload.IDOC.EDI_DC40.MESTYP == 'ALEAUD']">
      <foreach collection="#[payload.IDOC.E1STATE]">
        <choice>
          <when expression="#[payload.STATUS != '53']">
            <logger level="ERROR" message="#['IDoc ' ++ payload.DOCNUM ++ ' not posted, status ' ++ payload.STATUS]"/>
            <email:send config-ref="Mail_Config" toAddresses="sales-ops@brightmart.example" subject="IDoc not posted"/>
          </when>
        </choice>
      </foreach>
    </when>
  </choice>
</flow>`

const BAPI_BROKEN = `<flow name="create-sales-order-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/sales-orders"/>
  <ee:transform doc:name="Order to BAPI input">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ ORDER_HEADER_IN: { DOC_TYPE: "TA", SALES_ORG: "1000" }, ORDER_PARTNERS: [{ PARTN_ROLE: "AG", PARTN_NUMB: payload.customer }], ORDER_ITEMS_IN: payload.items map (i) -> { MATERIAL: i.material, TARGET_QTY: i.qty } }]]></ee:set-payload></ee:message>
  </ee:transform>
  <sap:execute-bapi config-ref="SAP_Config" key="BAPI_SALESORDER_CREATEFROMDAT2"/>
  <set-variable variableName="salesDocument" value="#[payload.SALESDOCUMENT]"/>
  <logger level="INFO" message="#[payload.RETURN]"/>
  <sap:execute-bapi config-ref="SAP_Config" key="BAPI_TRANSACTION_COMMIT"/>
  <set-variable variableName="httpStatus" value="201"/>
  <set-payload value="#[output application/json --- { orderNumber: vars.salesDocument }]"/>
</flow>`

const BAPI_FIXED = `<flow name="create-sales-order-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/sales-orders"/>
  <ee:transform doc:name="Order to BAPI input">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ ORDER_HEADER_IN: { DOC_TYPE: "TA", SALES_ORG: "1000" }, ORDER_PARTNERS: [{ PARTN_ROLE: "AG", PARTN_NUMB: payload.customer }], ORDER_ITEMS_IN: payload.items map (i) -> { MATERIAL: i.material, TARGET_QTY: i.qty } }]]></ee:set-payload></ee:message>
  </ee:transform>
  <try transactionalAction="ALWAYS_BEGIN">
    <sap:execute-bapi config-ref="SAP_Config" key="BAPI_SALESORDER_CREATEFROMDAT2"/>
    <set-variable variableName="salesDocument" value="#[payload.SALESDOCUMENT]"/>
    <choice>
      <when expression="#[payload.RETURN.TYPE contains 'E' or payload.RETURN.TYPE contains 'A']">
        <sap:execute-bapi config-ref="SAP_Config" key="BAPI_TRANSACTION_ROLLBACK"/>
        <set-variable variableName="httpStatus" value="422"/>
        <set-payload value="#[output application/json --- { error: payload.RETURN.MESSAGE }]"/>
      </when>
      <otherwise>
        <sap:execute-bapi config-ref="SAP_Config" key="BAPI_TRANSACTION_COMMIT"/>
        <set-variable variableName="httpStatus" value="201"/>
        <set-payload value="#[output application/json --- { orderNumber: vars.salesDocument }]"/>
      </otherwise>
    </choice>
  </try>
</flow>`

const LOCK_BROKEN = `<flow name="contact-bulk-load">
  <scheduler><scheduling-strategy><fixed-frequency frequency="20" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <http:request config-ref="Staff_Directory_Config" method="GET" path="/contacts/larkspur"/>
  <ee:transform doc:name="Contacts to CSV">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload map (c) -> { Brightmart_Contact_Id__c: c.id, AccountId: c.accountId, FirstName: c.firstName, LastName: c.lastName, Email: c.email }]]></ee:set-payload></ee:message>
  </ee:transform>
  <flow-ref name="upsert-contacts-job"/>
</flow>

<sub-flow name="upsert-contacts-job">
  <salesforce:create-job-bulk-api-v2 config-ref="Salesforce_Config" operation="upsert" objectType="Contact" externalIdFieldName="Brightmart_Contact_Id__c"/>
  <salesforce:upload-job-data-bulk-api-v2 config-ref="Salesforce_Config"/>
  <salesforce:upload-job-complete-bulk-api-v2 config-ref="Salesforce_Config"/>
  <logger level="INFO" message="Contact job closed"/>
</sub-flow>`

const LOCK_FIXED = `<flow name="contact-bulk-load">
  <scheduler><scheduling-strategy><fixed-frequency frequency="20" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <http:request config-ref="Staff_Directory_Config" method="GET" path="/contacts/larkspur"/>
  <ee:transform doc:name="Contacts to CSV, grouped by account">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload orderBy ($.accountId) map (c) -> { Brightmart_Contact_Id__c: c.id, AccountId: c.accountId, FirstName: c.firstName, LastName: c.lastName, Email: c.email }]]></ee:set-payload></ee:message>
  </ee:transform>
  <flow-ref name="upsert-contacts-job"/>
</flow>

<flow name="contact-retry-failed-rows">
  <scheduler><scheduling-strategy><fixed-frequency frequency="20" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <os:retrieve key="lastJobId" target="jobId"/>
  <salesforce:get-job-failed-results-bulk-api-v2 config-ref="Salesforce_Config" jobId="#[vars.jobId]"/>
  <choice>
    <when expression="#[sizeOf(payload) > 0]"><flow-ref name="upsert-contacts-job"/></when>
  </choice>
</flow>

<sub-flow name="upsert-contacts-job">
  <salesforce:create-job-bulk-api-v2 config-ref="Salesforce_Config" operation="upsert" objectType="Contact" externalIdFieldName="Brightmart_Contact_Id__c"/>
  <os:store key="lastJobId"><os:value>#[payload.id]</os:value></os:store>
  <salesforce:upload-job-data-bulk-api-v2 config-ref="Salesforce_Config"/>
  <salesforce:upload-job-complete-bulk-api-v2 config-ref="Salesforce_Config"/>
  <logger level="INFO" message="Contact job closed"/>
</sub-flow>`

const PE_BROKEN = `<flow name="order-placed-listener">
  <salesforce:subscribe-channel-listener config-ref="Salesforce_Config" streamingChannel="/event/Order_Placed__e" replayOption="ONLY_NEW"/>
  <set-variable variableName="orderId" value="#[payload.Brightmart_Order_Id__c]"/>
  <set-variable variableName="lines" value="#[payload.Lines__c]"/>
  <http:request config-ref="WMS_Config" method="POST" path="/pick-requests">
    <http:body>#[output application/json --- { orderId: vars.orderId, lines: vars.lines }]</http:body>
  </http:request>
  <logger level="INFO" message="#['Pick request sent for ' ++ vars.orderId]"/>
</flow>`

const PE_FIXED = `<flow name="order-placed-listener">
  <salesforce:subscribe-channel-listener config-ref="Salesforce_Config" streamingChannel="/event/Order_Placed__e" replayOption="ALL"/>
  <set-variable variableName="orderId" value="#[payload.Brightmart_Order_Id__c]"/>
  <set-variable variableName="lines" value="#[payload.Lines__c]"/>
  <idempotent-message-validator idExpression="#[vars.orderId]" objectStore="Pick_Order_Store"/>
  <salesforce:query config-ref="Salesforce_Config">
    <salesforce:salesforce-query><![CDATA[SELECT Id FROM Order WHERE Brightmart_Order_Id__c = :orderId]]></salesforce:salesforce-query>
    <salesforce:parameters>#[{ orderId: vars.orderId }]</salesforce:parameters>
  </salesforce:query>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <logger level="WARN" message="#['Order ' ++ vars.orderId ++ ' is not in Salesforce, no pick request']"/>
    </when>
    <otherwise>
      <http:request config-ref="WMS_Config" method="POST" path="/pick-requests">
        <http:body>#[output application/json --- { orderId: vars.orderId, lines: vars.lines }]</http:body>
      </http:request>
      <logger level="INFO" message="#['Pick request sent for ' ++ vars.orderId]"/>
    </otherwise>
  </choice>
  <error-handler>
    <on-error-continue type="MULE:DUPLICATE_MESSAGE"><logger level="INFO" message="Pick request already sent, skipped"/></on-error-continue>
  </error-handler>
</flow>`

const PAGING_BROKEN = `<flow name="account-sync-scheduler">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <http:request config-ref="Salesforce_REST" method="GET" path="/services/data/v61.0/query">
    <http:query-params>#[{ q: "SELECT Id, Name, Brightmart_Customer_Id__c FROM Account WHERE LastModifiedDate > " ++ (vars.lastRun default "1970-01-01T00:00:00Z") }]</http:query-params>
  </http:request>
  <logger level="INFO" message="#['Query returned ' ++ sizeOf(payload.records) ++ ' of ' ++ payload.totalSize]"/>
  <ee:transform doc:name="Records to hub rows">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload.records map (r) -> { id: r.Id, name: r.Name, customerId: r.Brightmart_Customer_Id__c }]]></ee:set-payload></ee:message>
  </ee:transform>
  <db:bulk-insert config-ref="Hub_DB_Config">
    <db:sql>MERGE INTO hub_customer (id, name, customer_id) VALUES (:id, :name, :customerId)</db:sql>
  </db:bulk-insert>
  <set-variable variableName="lastRun" value="#[now()]"/>
</flow>`

const PAGING_FIXED = `<flow name="account-sync-scheduler">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <salesforce:query config-ref="Salesforce_Config">
    <salesforce:salesforce-query><![CDATA[SELECT Id, Name, Brightmart_Customer_Id__c FROM Account WHERE SystemModstamp > :since]]></salesforce:salesforce-query>
    <salesforce:parameters>#[{ since: vars.lastRun default |1970-01-01T00:00:00Z| }]</salesforce:parameters>
  </salesforce:query>
  <logger level="INFO" message="#['Query returned ' ++ sizeOf(payload) ++ ' Accounts']"/>
  <ee:transform doc:name="Records to hub rows">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map (r) -> { id: r.Id, name: r.Name, customerId: r.Brightmart_Customer_Id__c }]]></ee:set-payload></ee:message>
  </ee:transform>
  <db:bulk-insert config-ref="Hub_DB_Config">
    <db:sql>MERGE INTO hub_customer (id, name, customer_id) VALUES (:id, :name, :customerId)</db:sql>
  </db:bulk-insert>
  <set-variable variableName="lastRun" value="#[now()]"/>
</flow>`

const COMPOSITE_BROKEN = `<flow name="webshop-order-sync">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <http:request config-ref="Webshop_Config" method="GET" path="/orders/new"/>
  <foreach>
    <set-variable variableName="order" value="#[payload]"/>
    <salesforce:create config-ref="Salesforce_Config" type="Account">
      <salesforce:records>#[[{ Name: vars.order.customer.name, Brightmart_Customer_Id__c: vars.order.customer.id }]]</salesforce:records>
    </salesforce:create>
    <salesforce:create config-ref="Salesforce_Config" type="Contact">
      <salesforce:records>#[[{ AccountId: payload[0].id, LastName: vars.order.customer.name, Email: vars.order.customer.email }]]</salesforce:records>
    </salesforce:create>
    <salesforce:create config-ref="Salesforce_Config" type="Order">
      <salesforce:records>#[[{ AccountId: vars.order.accountId, Brightmart_Order_Id__c: vars.order.id, EffectiveDate: now() as Date }]]</salesforce:records>
    </salesforce:create>
  </foreach>
</flow>`

const COMPOSITE_FIXED = `<flow name="webshop-order-sync">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <http:request config-ref="Webshop_Config" method="GET" path="/orders/new"/>
  <ee:transform doc:name="Orders to composite requests">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload divideBy 8 map (chunk) -> {
  allOrNone: true,
  compositeRequest: flatten(chunk map (o, i) -> [
    { method: "POST", url: "/services/data/v61.0/sobjects/Account", referenceId: "acc_$(i)", body: { Name: o.customer.name, Brightmart_Customer_Id__c: o.customer.id } },
    { method: "POST", url: "/services/data/v61.0/sobjects/Contact", referenceId: "con_$(i)", body: { AccountId: "@{acc_$(i).id}", LastName: o.customer.name, Email: o.customer.email } },
    { method: "POST", url: "/services/data/v61.0/sobjects/Order", referenceId: "ord_$(i)", body: { AccountId: "@{acc_$(i).id}", Brightmart_Order_Id__c: o.id } }
  ])
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <foreach>
    <http:request config-ref="Salesforce_REST" method="POST" path="/services/data/v61.0/composite">
      <http:body>#[payload]</http:body>
    </http:request>
  </foreach>
</flow>`

const FIELDSEC_BROKEN = `<flow name="credit-limit-sync">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <db:select config-ref="ERP_DB_Config">
    <db:sql>SELECT sf_id, credit_limit FROM erp_customer_credit</db:sql>
  </db:select>
  <ee:transform doc:name="Rows to Accounts">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map (row) -> { Id: row.sf_id, Credit_Limit__c: row.credit_limit }]]></ee:set-payload></ee:message>
  </ee:transform>
  <salesforce:update config-ref="Salesforce_Config" type="Account"/>
  <logger level="INFO" message="#['Credit limits sent for ' ++ sizeOf(payload.items) ++ ' Accounts']"/>
</flow>`

const FIELDSEC_FIXED = `<flow name="credit-limit-sync">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <db:select config-ref="ERP_DB_Config">
    <db:sql>SELECT sf_id, credit_limit FROM erp_customer_credit</db:sql>
  </db:select>
  <ee:transform doc:name="Rows to Accounts">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map (row) -> { Id: row.sf_id, Credit_Limit__c: row.credit_limit }]]></ee:set-payload></ee:message>
  </ee:transform>
  <salesforce:update config-ref="Salesforce_Config" type="Account"/>
  <choice>
    <when expression="#[payload.items.successful contains false]">
      <raise-error type="APP:SAVE_FAILED" description="#[(payload.items filter (r) -> r.successful == false) flatMap ($.errors.statusCode) joinBy ',']"/>
    </when>
    <otherwise>
      <logger level="INFO" message="#['Credit limits saved for ' ++ sizeOf(payload.items) ++ ' Accounts']"/>
    </otherwise>
  </choice>
</flow>`

const VITALS_BROKEN = `<flow name="vitals-sync-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <foreach collection="#[p('sync.mrns') splitBy ',']">
    <set-variable variableName="mrn" value="#[payload]"/>
    <http:request config-ref="Epic_FHIR" method="GET" path="/Observation">
      <http:query-params>#[{ 'patient.identifier': vars.mrn, category: 'vital-signs', _count: 10 }]</http:query-params>
    </http:request>
    <db:bulk-insert config-ref="Care_DB_Config">
      <db:sql>MERGE INTO vital_sign (obs_id, mrn, code, value) VALUES (:id, :mrn, :code, :value)</db:sql>
    </db:bulk-insert>
    <logger level="INFO" message="#[sizeOf(payload.entry) ++ ' vital signs stored for ' ++ vars.mrn]"/>
  </foreach>
</flow>`

const VITALS_FIXED = `<flow name="vitals-sync-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <foreach collection="#[p('sync.mrns') splitBy ',']">
    <set-variable variableName="mrn" value="#[payload]"/>
    <set-variable variableName="pageUrl" value="#['/Observation?patient.identifier=' ++ payload ++ '&amp;category=vital-signs&amp;_count=10']"/>
    <flow-ref name="read-vitals-page"/>
  </foreach>
</flow>

<sub-flow name="read-vitals-page">
  <until-successful maxRetries="5" millisBetweenRetries="10000">
    <http:request config-ref="Epic_FHIR" method="GET" url="#[vars.pageUrl]"/>
  </until-successful>
  <set-variable variableName="nextUrl" value="#[(payload.link filter ($.relation == 'next'))[0].url]"/>
  <db:bulk-insert config-ref="Care_DB_Config">
    <db:sql>MERGE INTO vital_sign (obs_id, mrn, code, value) VALUES (:id, :mrn, :code, :value)</db:sql>
  </db:bulk-insert>
  <choice>
    <when expression="#[vars.nextUrl != null]">
      <set-variable variableName="pageUrl" value="#[vars.nextUrl]"/>
      <flow-ref name="read-vitals-page"/>
    </when>
  </choice>
</sub-flow>`

const NACK_BROKEN = `<flow name="mllp-listener-flow">
  <mllp:listener config-ref="MLLP_Listener_Config"/>
  <ee:transform doc:name="ADT for the LIS">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{
  event: payload.MSH.'MSH.9',
  controlId: payload.MSH.'MSH.10',
  patient: {
    mrn: payload.PID.'PID.3'[0].'CX.1',
    name: payload.PID.'PID.5',
    priorMrn: payload.MRG.'MRG.1'[0].'CX.1'
  }
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <mllp:send config-ref="LIS_MLLP_Config"/>
  <logger level="INFO" message="#['ADT ' ++ payload.event ++ ' passed to the LIS']"/>
</flow>`

const NACK_FIXED = `<flow name="mllp-listener-flow">
  <mllp:listener config-ref="MLLP_Listener_Config"/>
  <ee:transform doc:name="ADT for the LIS">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
fun mrnOf(ids) = (ids filter ($.'CX.5' == "MR" and $.'CX.4' == "BVH"))[0].'CX.1'
---
{
  event: payload.MSH.'MSH.9',
  controlId: payload.MSH.'MSH.10',
  patient: {
    mrn: mrnOf(payload.PID.'PID.3'),
    name: payload.PID.'PID.5',
    priorMrn: mrnOf(payload.MRG.'MRG.1')
  }
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <mllp:send config-ref="LIS_MLLP_Config"/>
  <logger level="INFO" message="#['ADT ' ++ payload.event ++ ' passed to the LIS']"/>
</flow>`

const DUP_BROKEN = `<flow name="adt-listener-flow">
  <mllp:listener config-ref="MLLP_Listener_Config"/>
  <ee:transform doc:name="ADT to encounter">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ visit: payload.PV1.'PV1.19', mrn: payload.PID.'PID.3'[0].'CX.1', event: payload.MSH.'MSH.9', admit: payload.PV1.'PV1.44' }]]></ee:set-payload></ee:message>
  </ee:transform>
  <db:insert config-ref="LIS_DB_Config">
    <db:sql>INSERT INTO encounter (visit, mrn, event, admit) VALUES (:visit, :mrn, :event, :admit)</db:sql>
    <db:input-parameters>#[payload]</db:input-parameters>
  </db:insert>
  <ee:transform doc:name="ACK AA">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ MSA: { 'MSA.1': "AA", 'MSA.2': vars.controlId } }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

const DUP_FIXED = `<os:object-store name="Control_Id_Store" persistent="true" entryTtl="2" entryTtlUnit="DAYS"/>

<flow name="adt-listener-flow">
  <mllp:listener config-ref="MLLP_Listener_Config"/>
  <set-variable variableName="controlId" value="#[payload.MSH.'MSH.10']"/>
  <idempotent-message-validator idExpression="#[payload.MSH.'MSH.10']" objectStore="Control_Id_Store"/>
  <ee:transform doc:name="ADT to encounter">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ visit: payload.PV1.'PV1.19', mrn: payload.PID.'PID.3'[0].'CX.1', event: payload.MSH.'MSH.9', admit: payload.PV1.'PV1.44' }]]></ee:set-payload></ee:message>
  </ee:transform>
  <db:insert config-ref="LIS_DB_Config">
    <db:sql>INSERT INTO encounter (visit, mrn, event, admit) VALUES (:visit, :mrn, :event, :admit)</db:sql>
    <db:input-parameters>#[payload]</db:input-parameters>
  </db:insert>
  <ee:transform doc:name="ACK AA">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ MSA: { 'MSA.1': "AA", 'MSA.2': vars.controlId } }]]></ee:set-payload></ee:message>
  </ee:transform>
  <error-handler>
    <on-error-continue type="MULE:DUPLICATE_MESSAGE">
      <logger level="INFO" message="#['Copy of ' ++ vars.controlId ++ ' dropped']"/>
      <set-payload value="#[output application/java --- { MSA: { 'MSA.1': 'AA', 'MSA.2': vars.controlId } }]"/>
    </on-error-continue>
  </error-handler>
</flow>`

const SEQ_BROKEN = `<flow name="adt-intake-flow" maxConcurrency="4">
  <mllp:listener config-ref="MLLP_Listener_Config"/>
  <set-variable variableName="controlId" value="#[payload.MSH.'MSH.10']"/>
  <async>
    <ee:transform doc:name="ADT to LIS message">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ event: payload.MSH.'MSH.9', visit: payload.PV1.'PV1.19', discharge: payload.PV1.'PV1.45', admit: payload.PV1.'PV1.44' }]]></ee:set-payload></ee:message>
    </ee:transform>
    <mllp:send config-ref="LIS_MLLP_Config"/>
  </async>
  <ee:transform doc:name="ACK AA">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ MSA: { 'MSA.1': "AA", 'MSA.2': vars.controlId } }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

const SEQ_FIXED = `<flow name="adt-intake-flow" maxConcurrency="1">
  <mllp:listener config-ref="MLLP_Listener_Config"/>
  <set-variable variableName="controlId" value="#[payload.MSH.'MSH.10']"/>
  <ee:transform doc:name="ADT to LIS message">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ event: payload.MSH.'MSH.9', visit: payload.PV1.'PV1.19', discharge: payload.PV1.'PV1.45', admit: payload.PV1.'PV1.44' }]]></ee:set-payload></ee:message>
  </ee:transform>
  <mllp:send config-ref="LIS_MLLP_Config"/>
  <ee:transform doc:name="ACK AA">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ MSA: { 'MSA.1': "AA", 'MSA.2': vars.controlId } }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

// The project around each flow: a global file with the connector configurations, a common file with sub-flows, a file with the
// global error handler and config.yaml. The fault of each lab stays in the place of its story; the rest is healthy.
const NS = ['xmlns="http://www.mulesoft.org/schema/mule/core"', ...['doc:documentation', 'ee:ee/core', 'http:http', 'db:db', 'salesforce:salesforce', 'sap:sap', 'email:email', 'os:os', 'mllp:mllp', 'file:file'].map((s) => `xmlns:${s.split(':')[0]}="http://www.mulesoft.org/schema/mule/${s.split(':')[1]}"`)].join('\n      ')
const MULE = (body) => `<?xml version="1.0" encoding="UTF-8"?>\n<mule ${NS}>\n\n${body}\n\n</mule>\n`

const httpCfg = (name, key, host) => ({
  x: `<http:request-config name="${name}">\n    <http:request-connection protocol="HTTPS" host="\${${key}.host}" port="443"/>\n  </http:request-config>`,
  y: `${key}:\n  host: ${host}`,
})
const dbCfg = (name, key, base) => ({
  x: `<db:config name="${name}">\n    <db:my-sql-connection host="\${${key}.host}" port="3306" user="\${${key}.user}" password="\${${key}.password}" database="${base}"/>\n  </db:config>`,
  y: `${key}:\n  host: ${base}-db.brightmart.example\n  user: mule\n  password: set-in-runtime-manager`,
})
const CFG = {
  SF: { x: '<salesforce:sfdc-config name="Salesforce_Config">\n    <salesforce:basic-connection username="${salesforce.user}" password="${salesforce.password}" securityToken="${salesforce.token}" url="${salesforce.url}"/>\n  </salesforce:sfdc-config>', y: 'salesforce:\n  url: https://login.salesforce.com/services/Soap/u/61.0\n  user: mule-integration@brightmart.example\n  password: set-in-runtime-manager\n  token: set-in-runtime-manager' },
  SFREST: httpCfg('Salesforce_REST', 'sfrest', 'brightmart.my.salesforce.com'),
  CUSTFILE: { x: '<file:config name="Customer_Master_Config">\n    <file:connection workingDir="${customer.dir}"/>\n  </file:config>', y: 'customer:\n  dir: /data/master' },
  CUSTHTTP: httpCfg('Customer_Master_Config', 'customer', 'customers.brightmart.example'),
  LOYDB: dbCfg('Loyalty_DB_Config', 'loyalty', 'loyalty'),
  MAIL: { x: '<email:smtp-config name="Mail_Config">\n    <email:smtp-connection host="${mail.host}" port="587" user="${mail.user}" password="${mail.password}"/>\n  </email:smtp-config>', y: 'mail:\n  host: smtp.brightmart.example\n  user: mule-alerts\n  password: set-in-runtime-manager' },
  LISTENER: { x: '<http:listener-config name="HTTP_Listener_config">\n    <http:listener-connection host="0.0.0.0" port="${http.port}"/>\n  </http:listener-config>', y: '' },
  SAP: { x: '<sap:config name="SAP_Config">\n    <sap:simple-connection-provider applicationServerHost="${sap.host}" systemNumber="00" client="${sap.client}" username="${sap.user}" password="${sap.password}"/>\n  </sap:config>', y: 'sap:\n  host: sap-prd.brightmart.example\n  client: "100"\n  user: MULE_RFC\n  password: set-in-runtime-manager' },
  STAFF: httpCfg('Staff_Directory_Config', 'staff', 'staff.brightmart.example'),
  WMS: httpCfg('WMS_Config', 'wms', 'wms.brightmart.example'),
  WEBSHOP: httpCfg('Webshop_Config', 'webshop', 'shop.brightmart.example'),
  HUBDB: dbCfg('Hub_DB_Config', 'hub', 'hub'),
  ERPDB: dbCfg('ERP_DB_Config', 'erp', 'erp'),
  EPIC: httpCfg('Epic_FHIR', 'epic', 'fhir.bayview.example'),
  CAREDB: dbCfg('Care_DB_Config', 'care', 'care'),
  LISDB: dbCfg('LIS_DB_Config', 'lis', 'lis'),
  MLLPL: { x: '<mllp:listener-config name="MLLP_Listener_Config">\n    <mllp:listener-connection host="0.0.0.0" port="${mllp.port}"/>\n  </mllp:listener-config>', y: 'mllp:\n  port: "2575"' },
  MLLPS: { x: '<mllp:sender-config name="LIS_MLLP_Config">\n    <mllp:sender-connection host="${lis.host}" port="${lis.port}"/>\n  </mllp:sender-config>', y: 'lis:\n  host: lis.bayview.example\n  port: "6661"' },
}
const COMMON = `<sub-flow name="log-with-correlation-id">
  <logger level="INFO" category="brightmart.audit" message="#[correlationId ++ ' ' ++ flow.name]"/>
</sub-flow>

<sub-flow name="audit-run">
  <set-variable variableName="startedAt" value="#[now()]"/>
  <logger level="DEBUG" category="brightmart.audit" message="#['Run of ' ++ flow.name ++ ' started']"/>
</sub-flow>`
const ERRORS = `<error-handler name="global-error-handler">
  <on-error-propagate enableNotifications="true" logException="true">
    <flow-ref name="report-error"/>
  </on-error-propagate>
</error-handler>

<sub-flow name="report-error">
  <logger level="ERROR" category="brightmart.mule" message="#[correlationId ++ ' ' ++ error.errorType.identifier ++ ': ' ++ error.description]"/>
</sub-flow>`
const wire = (xml) => xml.replace(/(<flow [^>]*>\n[^\n]*\n)/, '$1  <flow-ref name="log-with-correlation-id"/>\n')

// the files of the project around the flow; `store` is an object store that the fix adds to the global file
function project(uses, broken, fixed, store) {
  const list = uses.map((u) => CFG[u])
  const global = (extra) => MULE(['<configuration-properties file="config.yaml"/>', '<configuration defaultErrorHandler-ref="global-error-handler"/>', ...list.map((c) => c.x), ...(extra ? [extra] : [])].map((s) => `  ${s}`).join('\n\n'))
  const yaml = ['http:\n  port: "8081"', ...list.map((c) => c.y).filter(Boolean)].join('\n') + '\n'
  return {
    xml: wire(broken),
    files: {
      'src/main/mule/global.xml': global(),
      'src/main/mule/common.xml': MULE(COMMON),
      'src/main/mule/error-handling.xml': MULE(ERRORS),
      'src/main/resources/config.yaml': yaml,
    },
    fixed: wire(fixed),
    ...(store && { fixedFiles: { 'src/main/mule/global.xml': global(store) } }),
  }
}

// the lines of the list that every project of this file has: the healthy files around the flow
const STRUCT = [
  chk('Project', 'The main flow still calls the common sub-flow that logs the correlation id', { has: '<flow-ref name="log-with-correlation-id"' }),
  chk('Project', 'The common file still holds its sub-flows', { in: 'common.xml', flow: 'log-with-correlation-id' }),
  chk('Project', 'The global file still reads the properties of config.yaml', { in: 'global.xml', has: '<configuration-properties file="config.yaml"' }),
  chk('Project', 'The global error handler is still the default of the project', { in: 'global.xml', has: 'defaultErrorHandler-ref="global-error-handler"' }),
  chk('Project', 'The global error handler still reports an error', { in: 'error-handling.xml', flow: 'report-error' }),
  chk('Project', 'config.yaml still sets the HTTP port', { in: 'config.yaml', has: 'port: "8081"' }),
]
const LAYOUT = '\n\nThe project has a main file, a global file with the connector configurations, a common file with sub-flows, a file with the global error handler and config.yaml.'
const STORE = (name) => `<os:object-store name="${name}" persistent="true" entryTtl="3" entryTtlUnit="DAYS"/>`
// lines that belong to the story of one lab
const EXTRA = {
  'p-sf-cdc': [
    chk('Failure scenario', 'A copy of a change is skipped and is not raised as an error', { has: '<on-error-continue type="MULE:DUPLICATE_MESSAGE"' }),
    chk('Project', 'The ids of the changes are kept in a persistent object store of the global file', { in: 'global.xml', has: '<os:object-store name="Change_Event_Store"[^>]*persistent="true"' }),
  ],
  'p-sf-platform-events': [
    chk('Failure scenario', 'A copy of an event is skipped and is not raised as an error', { has: '<on-error-continue type="MULE:DUPLICATE_MESSAGE"' }),
    chk('Project', 'The order ids are kept in a persistent object store of the global file', { in: 'global.xml', has: '<os:object-store name="Pick_Order_Store"[^>]*persistent="true"' }),
  ],
}
const finish = (raw) => {
  for (const [id, e] of Object.entries(raw)) {
    e.brief += LAYOUT
    e.checks = [...e.checks, ...(EXTRA[id] ?? []), ...STRUCT]
  }
  return raw
}

const RAW = {
  'p-sf-api-limits': {
    after: 'Why Bulk API 2.0 for the night',
    app: 'sf-customer-nightly-sync',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project sf-customer-nightly-sync is open, and the Task tab says what the 01:00 run does to the API allowance. Open the flow in Configuration XML, look at how it sends the customers to Salesforce, and change it so that the run costs a few requests, not one for each customer. The lines of the list tick when the project meets them.',
    brief: 'sf-customer-nightly-sync reads the customer master at 01:00 and upserts each customer into Account. With 40,000 customers the run spends 40,000 of the 100,000 API requests of the org a day, and the sales tools run out of calls at lunch time.\n\nChange the flow so that the nightly volume goes to Salesforce as one Bulk API 2.0 upsert job on `Brightmart_Customer_Id__c`, with no Salesforce call for each single customer. Before the run reads the file, the flow must read the `/limits` resource of the org and stop when fewer than 20,000 requests are left.',
    ...project(['SF', 'SFREST', 'CUSTFILE'], LIMITS_BROKEN, LIMITS_FIXED),
    checks: [
      { label: 'The customers go to Salesforce in a Bulk API 2.0 job', has: '<salesforce:[a-z-]*job[a-z0-9-]*' },
      { label: 'No Salesforce call is made for each single customer', not: '<foreach(?:(?!</foreach>).)*<salesforce:(upsert|create|update)[ />]' },
      { label: 'The run reads the limits of the org before it loads', has: '/limits' },
      { label: 'The load is still an upsert on Brightmart_Customer_Id__c', has: 'externalIdFieldName="Brightmart_Customer_Id__c"' },
    ],
  },

  'p-sf-upsert-extid': {
    after: 'External ID or Salesforce ID',
    app: 'sf-account-master-sync',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project sf-account-master-sync is open, and the Task tab describes the duplicate Accounts. Open the flow in Configuration XML and read how it decides between an update and a create. Rewrite that part so that the key of the customer master is the key in Salesforce. The lines of the list tick when the project meets them.',
    brief: 'sf-account-master-sync sends the changed customers to Account every 10 minutes. A customer whose name changed gets a second Account, because the flow looks the Account up by name. The two new Larkspur stores never arrive: their rows have no BillingCountry, and the validation rule of the org refuses that. They carry the country only in `countryCode`.\n\nChange the flow so that it matches an Account on the customer id `Brightmart_Customer_Id__c` in one call, without a query by name, and so that every Account gets its billing country from `countryCode`.',
    ...project(['SF', 'CUSTHTTP'], EXTID_BROKEN, EXTID_FIXED),
    checks: [
      { label: 'The Accounts are upserted on Brightmart_Customer_Id__c', has: '<salesforce:upsert[^>]*externalIdFieldName="Brightmart_Customer_Id__c"' },
      { label: 'No query by name and no separate update or create is left', not: '<salesforce:(query|create|update)[ >/]' },
      { label: 'The billing country comes from countryCode', has: 'BillingCountry\\W{1,10}[\\w.]*countryCode' },
      { label: 'The flow still reads the changed customers of the customer master', has: '/customers/changed' },
    ],
  },

  'p-sf-cdc': {
    after: 'Replay ID -1 or -2',
    app: 'sf-loyalty-cdc-listener',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project sf-loyalty-cdc-listener is open, and the Task tab tells how the subscription fails after the outage. Open the flow in Configuration XML, read how the listener starts and what happens when the same change arrives twice. Change both. The lines of the list tick when the project meets them.',
    brief: 'sf-loyalty-cdc-listener keeps the loyalty tier of each Account in the loyalty store. After four days without the app, the replay ID it saved is older than the 72 hours the event bus keeps, so every subscription fails with 400::The replayId you provided was invalid.\n\nChange the flow so that it does not start from a stored replay ID, and so that a change event that comes twice, for example after a replay, is processed once. The id of a change is the record id together with its `commitTimestamp`. The resync of the gap from the data is a property and is not part of this task.',
    ...project(['SF', 'LOYDB', 'MAIL'], CDC_BROKEN, CDC_FIXED, STORE('Change_Event_Store')),
    checks: [
      { label: 'The listener does not subscribe from a stored replay ID', not: 'replayOption="FROM_REPLAY_ID"' },
      { label: 'The listener starts at the new events or at every retained event', has: 'replayOption="(ONLY_NEW|ALL)"' },
      { label: 'A change is recognised by its record id and commitTimestamp', has: '<idempotent-message-validator[^>]*commitTimestamp' },
      { label: 'The loyalty store is still updated', has: '<db:update' },
    ],
  },

  'p-sap-idoc-stuck': {
    after: 'Why Mule saw success',
    app: 'brightmart-webshop-orders-sap',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project brightmart-webshop-orders-sap is open, and the Task tab says why every call looks green. Open the flow in Configuration XML. It sends the IDoc and answers 202, and nothing ever asks SAP what happened to it. Add the flow that gives Mule the feedback. The lines of the list tick when the project meets them.',
    brief: 'brightmart-webshop-orders-sap sends each web order to SAP as an ORDERS05 IDoc and answers 202 as soon as the call is accepted. A posting that fails later in SAP, status 51, never reaches the app, so no one sees it.\n\nAdd a flow that receives the ALEAUD audit IDocs that SAP sends back. For each status in an audit that is not 53, the flow must write an ERROR log line or send a mail to sales operations. Keep the flow that sends the orders.',
    ...project(['LISTENER', 'SAP', 'MAIL'], IDOC_BROKEN, IDOC_FIXED),
    checks: [
      { label: 'A flow starts with a listener for IDocs from SAP', has: '<sap:[a-z-]*listener' },
      { label: 'The listener flow reads the ALEAUD audit', has: 'ALEAUD' },
      { label: 'A status other than 53 is told apart', has: '\\b53\\b' },
      chk('Failure scenario', 'A status that is not 53 gives an ERROR log line or a mail', { flow: 'idoc-status-flow', has: '(<email:send|level="ERROR")' }),
      { label: 'The orders are still sent to SAP', has: '<sap:send' },
    ],
  },

  'p-sap-bapi-commit': {
    after: 'The separate commit',
    app: 'brightmart-b2b-salesorder-bapi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project brightmart-b2b-salesorder-bapi is open, and the Task tab describes the order numbers that do not exist. Open the flow in Configuration XML and look at where the two BAPI calls run. Put them where they share one SAP session, and read what the first one returned before you commit. The lines of the list tick when the project meets them.',
    brief: 'brightmart-b2b-salesorder-bapi calls BAPI_SALESORDER_CREATEFROMDAT2 and then BAPI_TRANSACTION_COMMIT, and answers 201 with the order number. VA03 does not know the number, because the commit runs in another SAP session than the create. The flow also never reads the RETURN table, so a locked material still gives 201.\n\nChange the flow so that the create and the commit run in one transaction on one connection. Read the RETURN table before the commit: a row of TYPE E or A rolls back with BAPI_TRANSACTION_ROLLBACK and the flow answers 422 with the message. Only a clean RETURN is committed and answered with 201.',
    ...project(['LISTENER', 'SAP'], BAPI_BROKEN, BAPI_FIXED),
    checks: [
      { label: 'The create and the commit run inside one transaction scope', has: '(<try[^>]*transactionalAction[^>]*>|<sap:[a-z-]*(transaction|scope)[^>]*>).*BAPI_SALESORDER_CREATEFROMDAT2.*BAPI_TRANSACTION_COMMIT' },
      { label: 'A RETURN row of TYPE E is looked for before the commit', has: 'TYPE[^\\]]{0,80}[\'"]E[\'"]' },
      { label: 'An order with an error is rolled back', has: 'BAPI_TRANSACTION_ROLLBACK' },
      { label: 'The flow answers 422 for it', has: '422' },
      { label: 'The order is still created with BAPI_SALESORDER_CREATEFROMDAT2', has: 'BAPI_SALESORDER_CREATEFROMDAT2' },
    ],
  },

  'p-sf-lock-row': {
    after: 'Why the rows lock',
    app: 'sf-contact-bulk-load',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project sf-contact-bulk-load is open, and the Task tab says why the rows fail. Open the flow in Configuration XML and look at the order in which the contacts reach the job. Change it so that the contacts of one store stay together, and add the way to load only the rows that failed. The lines of the list tick when the project meets them.',
    brief: 'sf-contact-bulk-load loads the contacts of the Larkspur stores with a Bulk API 2.0 upsert job every 20 minutes. Most rows fail with UNABLE_TO_LOCK_ROW, because contacts of one Account sit in many parallel batches and each save locks the Account.\n\nChange the flow so that the contacts reach the job grouped by `accountId`. Add a flow that reads the failed results of the last job and loads those rows again with the same job steps. Keep the upsert on `Brightmart_Contact_Id__c`, so that a retry never makes a second Contact.',
    ...project(['SF', 'STAFF'], LOCK_BROKEN, LOCK_FIXED),
    checks: [
      { label: 'The contacts are sorted by their account before the job', has: '(orderBy|groupBy)\\b[^<]{0,80}accountId' },
      { label: 'The failed rows of a job are read to load them again', has: 'failed' },
      { label: 'The contacts are still upserted on Brightmart_Contact_Id__c', has: 'externalIdFieldName="Brightmart_Contact_Id__c"' },
    ],
  },

  'p-sf-platform-events': {
    after: 'A replay brings back old events',
    app: 'sf-pe-wms-dispatch',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project sf-pe-wms-dispatch is open, and the Task tab lists what went wrong at the warehouse. Open the flow in Configuration XML, read where the listener starts and what it trusts about each event. Change it so that a replay is safe. The lines of the list tick when the project meets them.',
    brief: 'sf-pe-wms-dispatch sends a pick request to the warehouse for each Order_Placed__e event. The listener starts at the new events only, so the orders of the hour it was stopped never arrived. The flow also trusts every event: an event of a payment that was declined, for an Order that does not exist, still gets a pick.\n\nChange the flow so that it reads the events that the bus still holds. When an event comes more than once, the pick request goes out once for the order id. Before the pick request, look the Order up in Salesforce by `Brightmart_Order_Id__c` and send no pick when it is not there.',
    ...project(['SF', 'WMS'], PE_BROKEN, PE_FIXED, STORE('Pick_Order_Store')),
    checks: [
      { label: 'The listener does not start at the new events only', not: 'replayOption="ONLY_NEW"' },
      { label: 'An order id is processed once', has: '<idempotent-message-validator' },
      { label: 'The Order is looked up by Brightmart_Order_Id__c before the pick request', has: '<salesforce:query.*Brightmart_Order_Id__c.*/pick-requests' },
      { label: 'The pick request still goes to the warehouse', has: '/pick-requests' },
    ],
  },

  'p-sf-soql-paging': {
    after: 'Why the changed accounts time out',
    app: 'sf-hub-account-sync',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project sf-hub-account-sync is open, and the Task tab shows the two symptoms. Open the flow in Configuration XML and read how the query is sent and how the changed accounts are chosen. Fix both. The lines of the list tick when the project meets them.',
    brief: 'sf-hub-account-sync copies the Accounts of Salesforce to the hub every 15 minutes. The hub has 2,000 customers and Salesforce has 4,500, because the flow maps only the first response of the query. The query of changed accounts also fails with QUERY_TIMEOUT: Account is large and the filter is not on an indexed field.\n\nChange the flow so that every batch of the result is read. Filter the changed accounts on the field that moves with every change and is indexed, `SystemModstamp`. Keep the write to the hub.',
    ...project(['SF', 'SFREST', 'HUBDB'], PAGING_BROKEN, PAGING_FIXED),
    checks: [
      { label: 'Every batch of the result is read', has: '(<salesforce:query|nextRecordsUrl)' },
      { label: 'The changed accounts are filtered on SystemModstamp', has: 'SystemModstamp' },
      { label: 'LastModifiedDate is no longer used as the filter', not: 'LastModifiedDate' },
      { label: 'The rows are still written to the hub', has: '<db:' },
    ],
  },

  'p-sf-composite': {
    after: 'Why the Account stays behind',
    app: 'sf-webshop-order-sync',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project sf-webshop-order-sync is open, and the Task tab explains the half saved orders. Open the flow in Configuration XML and count the calls for one order. Rebuild the save so that an order is saved whole or not at all, and within the size limit of the request. The lines of the list tick when the project meets them.',
    brief: 'sf-webshop-order-sync saves each new order as an Account, a Contact and an Order with three separate calls. Each call commits on its own, so when the Contact fails the Account stays and the order is half saved. The calls also cost about four API requests for each order.\n\nChange the flow so that the three records of an order go in one `/composite` request with `allOrNone` true. The Contact and the Order take the Id of the Account from a reference to the Account subrequest. A composite request holds at most 25 subrequests, so with three for each order, send at most 8 orders in one request.',
    ...project(['SF', 'SFREST', 'WEBSHOP'], COMPOSITE_BROKEN, COMPOSITE_FIXED),
    checks: [
      { label: 'The records of an order go in a composite request', has: '/composite' },
      { label: 'The request is all or nothing', has: 'allOrNone\\W{1,6}true' },
      { label: 'A request holds at most 8 orders', has: '(divideBy\\s*[1-8]\\b|batchSize="[1-8]")' },
      { label: 'No record is created with a call of its own', not: '<salesforce:create[ >]' },
      { label: 'The flow still reads the new orders of the webshop', has: '/orders/new' },
    ],
  },

  'p-sf-field-security': {
    after: 'Object access and field access',
    app: 'sf-credit-limit-sync',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project sf-credit-limit-sync is open, and the Task tab says what the log claims. Open the flow in Configuration XML and read what comes after the Update operation. The permission itself is fixed in Salesforce, so here make the flow say when a save fails. The lines of the list tick when the project meets them.',
    brief: 'sf-credit-limit-sync sends the credit limits of the ERP to Account.Credit_Limit__c and logs that it sent them. The integration user has no field access to the field, so every record is refused, and the flow logs success because the Update operation returns a result for each record and raises no error.\n\nChange the flow so that it reads the result of each record after the update. When a record was not saved, the flow raises the error `APP:SAVE_FAILED` with the status code of each record that failed. The success line is logged only when all records were saved.',
    ...project(['SF', 'ERPDB'], FIELDSEC_BROKEN, FIELDSEC_FIXED),
    checks: [
      { label: 'The flow reads the result of each saved record', has: 'successful' },
      { label: 'A failed save raises APP:SAVE_FAILED', has: '<raise-error[^>]*APP:SAVE_FAILED' },
      { label: 'The error carries the status code of the records that failed', has: '(statusCode|errors)' },
      { label: 'The credit limits are still sent with an Update', has: '<salesforce:update' },
    ],
  },

  'p-epic-paging': {
    after: 'Raise _count instead',
    app: 'bayview-vitals-sync',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project bayview-vitals-sync is open, and the Task tab says what the nurses see. Open the flow in Configuration XML and read what it does with the response of the search. Make it read every page, and make it survive the rate limit of Bayview. The lines of the list tick when the project meets them.',
    brief: 'bayview-vitals-sync copies the vital signs of three patients from Epic every 15 minutes. Each run is green, yet the nurses see only 10 readings for a patient, because a FHIR search answers one page at a time and the flow stores the first page only. More calls will meet the rate limit of Bayview, which answers 429.\n\nChange the flow so that it follows the link whose relation is `next` of each Bundle until there is none, storing the entries of every page. A request that gets 429 is tried again a limited number of times before the run fails.',
    ...project(['EPIC', 'CAREDB'], VITALS_BROKEN, VITALS_FIXED),
    checks: [
      { label: 'The flow finds the link next of a page', has: 'link.{0,80}[\'"]next[\'"]' },
      { label: 'A page with a next link starts another read', has: '<sub-flow name="read-vitals-page"(?:(?!</sub-flow>).)*<flow-ref name="read-vitals-page"' },
      { label: 'A request that is refused is tried again a limited number of times', has: '(<until-successful[^>]*maxRetries|TOO_MANY_REQUESTS)' },
      { label: 'The entries are still stored', has: '<db:' },
    ],
  },

  'p-hl7-nack': {
    after: 'Why the LIS answered AE',
    app: 'bvh-adt-to-lis',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project bvh-adt-to-lis is open, and the Task tab describes the ADT that the LIS refused. Open the flow in Configuration XML and read how the mapping gets the MRN out of PID-3. The lines of the list tick when the project meets them.',
    brief: 'bvh-adt-to-lis forwards each ADT message of Epic to the Bayview LIS. Since the upgrade of Epic Bridges the repetitions of PID-3 come in another order, and the LIS answers AE with 204 Unknown key identifier to the merge A40 for the same reason.\n\nChange the mapping so that the MRN of the patient, and the prior MRN of the merge in MRG-1, are chosen from the repetitions by identifier type `MR` (component 5) and assigning authority `BVH` (component 4), and not by their position.',
    ...project(['MLLPL', 'MLLPS'], NACK_BROKEN, NACK_FIXED),
    checks: [
      { label: 'The identifier is chosen by its type code MR', has: '[\'"]MR[\'"]' },
      { label: 'The identifier is chosen by the assigning authority BVH', has: '[\'"]BVH[\'"]' },
      { label: 'The first repetition of PID-3 is no longer taken by position', not: 'PID\\.3[\'"]?\\s*\\[\\s*0\\s*\\]' },
      { label: 'The message is still sent to the LIS', has: '<mllp:send' },
    ],
  },

  'p-hl7-duplicates': {
    after: 'Where the copies come from',
    app: 'bvh-adt-encounter-sync',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project bvh-adt-encounter-sync is open, and the Task tab explains the retries of Epic. Open the flow in Configuration XML and see what happens when the same message arrives twice. Make the flow recognise a copy and answer it the right way. The lines of the list tick when the project meets them.',
    brief: 'bvh-adt-encounter-sync writes each admission to the LIS and ACKs Epic after that. While the LIS is slow, Epic does not get its ACK in 30 seconds, reconnects and sends the same message again, with the same control ID in MSH-10. The flow writes it a second time.\n\nChange the flow so that a message whose MSH-10 was seen before is dropped. The ids must survive a restart and be shared by the replicas of the app, so keep them in a persistent object store. The copy is answered with an ACK AA, because the message was processed. Every other message still goes to the LIS.',
    ...project(['MLLPL', 'LISDB'], DUP_BROKEN, DUP_FIXED),
    checks: [
      { label: 'A message is recognised by the control ID in MSH-10', has: '<idempotent-message-validator[^>]*MSH[^>]{0,12}10' },
      { label: 'The ids are kept in a persistent object store', has: 'persistent="true"' },
      { label: 'A copy is dropped and answered with ACK AA', has: 'DUPLICATE_MESSAGE.{0,700}[\'"]AA[\'"]' },
      { label: 'The other messages are still written to the LIS', has: '<db:insert' },
    ],
  },

  'p-hl7-sequence': {
    after: 'Why the order changed',
    app: 'bvh-adt-lis-feed',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project bvh-adt-lis-feed is open, and the Task tab tells what happened to the discharges. Open the flow in Configuration XML and find the part that lets a later message pass an earlier one. The lines of the list tick when the project meets them.',
    brief: 'bvh-adt-lis-feed takes ADT from Epic and updates the LIS. After a stop Epic sends its backlog in seconds, and the flow works on up to 4 messages at once and ACKs before the LIS has them. An A08 that was sent before an A03 can reach the LIS after it and open the visit again.\n\nChange the flow so that each message is sent to the LIS before Epic gets its ACK, and so that the messages of the backlog are applied in the order they arrived. Keep the ACK AA at the end.',
    ...project(['MLLPL', 'MLLPS'], SEQ_BROKEN, SEQ_FIXED),
    checks: [
      { label: 'The message is not handed to a detached scope before the ACK', not: '<async' },
      { label: 'Each message is still sent to the LIS', has: '<mllp:send' },
      { label: 'Epic still gets an ACK AA', has: '[\'"]AA[\'"]' },
    ],
  },
}

export const FIX = finish(RAW)
