// Studio fix tasks of the labs of Snowflake, AWS, Shopify, Workday, ServiceNow and Microsoft Graph. See studio-fix.js for the shape
// of an entry. Labs skipped on purpose, because their whole problem is a setting of the platform or of the vendor console:
// p-snowflake-warehouse, p-snowflake-load-history, p-aws-sts-role, p-shopify-webhooks-removed, p-wd-isu-password, p-snow-acl,
// p-graph-secret-expired.

import { wrapMule } from '../../studio/lab-task.js'

const how = (app, text) => `Open Anypoint Studio from the console menu, under Lab tools. The project ${app} is open and its Task tab holds the brief. ${text} The lines of the list tick when the project meets them.`

// ---- Snowflake -------------------------------------------------------------------------------------------------------------

const COPY_BROKEN = `<flow name="pos-sales-nightly-flow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 2 * * ?" timeZone="UTC"/></scheduling-strategy>
  </scheduler>
  <logger level="INFO" message="Loading the till lines of the day from POS_STAGE"/>
  <try>
    <db:execute-script config-ref="Snowflake_Config">
      <db:sql>COPY INTO BRIGHTMART_DW.RAW.POS_SALES FROM @BRIGHTMART_DW.RAW.POS_STAGE ON_ERROR = ABORT_STATEMENT</db:sql>
    </db:execute-script>
    <logger level="INFO" message="#['COPY done: ' ++ write(payload, 'application/json')]"/>
    <error-handler>
      <on-error-propagate type="ANY">
        <logger level="ERROR" message="#['The COPY failed: ' ++ error.description]"/>
      </on-error-propagate>
    </error-handler>
  </try>
</flow>`

const MERGE_BROKEN = `<flow name="customer-merge-flow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="30" timeUnit="MINUTES"/></scheduling-strategy>
  </scheduler>
  <http:request config-ref="CRM_Config" method="GET" path="/customers/changes">
    <http:query-params>#[{ since: vars.watermark }]</http:query-params>
  </http:request>
  <db:execute-script config-ref="Snowflake_Config">
    <db:sql>TRUNCATE TABLE BRIGHTMART_DW.RAW.CUSTOMER_CHANGES</db:sql>
  </db:execute-script>
  <db:bulk-insert config-ref="Snowflake_Config">
    <db:sql>INSERT INTO BRIGHTMART_DW.RAW.CUSTOMER_CHANGES (CUSTOMER_ID, NAME, EMAIL, TIER, UPDATED_AT) VALUES (:customerId, :name, :email, :tier, :updatedAt)</db:sql>
  </db:bulk-insert>
  <db:execute-script config-ref="Snowflake_Config">
    <db:sql>MERGE INTO BRIGHTMART_DW.RAW.CUSTOMERS t
      USING BRIGHTMART_DW.RAW.CUSTOMER_CHANGES s ON t.CUSTOMER_ID = s.CUSTOMER_ID
      WHEN MATCHED THEN UPDATE SET t.NAME = s.NAME, t.EMAIL = s.EMAIL, t.TIER = s.TIER, t.UPDATED_AT = s.UPDATED_AT
      WHEN NOT MATCHED THEN INSERT (CUSTOMER_ID, NAME, EMAIL, TIER, UPDATED_AT) VALUES (s.CUSTOMER_ID, s.NAME, s.EMAIL, s.TIER, s.UPDATED_AT)</db:sql>
  </db:execute-script>
  <logger level="INFO" message="Customers merged"/>
</flow>`

// ---- AWS -------------------------------------------------------------------------------------------------------------------

const S3_BROKEN = `<flow name="archive-invoices-flow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy>
  </scheduler>
  <http:request config-ref="Invoice_API_Config" method="GET" path="/invoices/closed"/>
  <set-variable variableName="closed" value="#[payload]"/>
  <foreach collection="#[vars.closed]">
    <set-variable variableName="number" value="#[payload.number]"/>
    <http:request config-ref="Invoice_API_Config" method="GET" path="#['/invoices/' ++ vars.number ++ '/pdf']"/>
    <s3:put-object config-ref="S3_Config" bucketName="brightmart-finance-archive"
        key="#['invoices/2026/11/' ++ vars.number ++ '.pdf']" contentType="application/pdf"
        serverSideEncryption="AES256"/>
    <logger level="INFO" message="#['Archived ' ++ vars.number]"/>
  </foreach>
</flow>`

const SQS_STORE = '' // the object store Refund_Store is a global element of global.xml
const sqsFlow = (visibility, validator, handler) => `${SQS_STORE}<flow name="refund-listener-flow">
  <sqs:receivemessages config-ref="SQS_Config" queueUrl="https://sqs.eu-west-1.amazonaws.com/123456789012/brightmart-returns"
      numberOfConsumers="4" visibilityTimeout="${visibility}" waitTimeSeconds="20"/>${validator}
  <logger level="INFO" message="#['Refunding ' ++ payload.rma]"/>
  <set-variable variableName="rma" value="#[payload.rma]"/>
  <http:request config-ref="Payments_Config" method="POST" path="/refunds" responseTimeout="120000">
    <http:body>#[output application/json --- { rma: payload.rma, amount: payload.amount }]</http:body>
  </http:request>
  <logger level="INFO" message="#['Refunded ' ++ vars.rma]"/>${handler}
</flow>`

const SNS_FLOW = (type) => `<flow name="price-change-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/price-changes" allowedMethods="POST"/>
  <logger level="INFO" message="#['Price change for ' ++ payload.sku]"/>
  <sns:publish config-ref="SNS_Config" topicArn="arn:aws:sns:eu-west-1:123456789012:brightmart-price-changes"
      message="#[write(payload, 'application/json')]"
      messageAttributes="#[{
        eventType: { dataType: 'String', value: 'PriceChanged' },
        discountPct: { dataType: '${type}', value: payload.discountPct as String }
      }]"/>
  <logger level="INFO" message="Price change published"/>
</flow>`

// ---- Shopify ---------------------------------------------------------------------------------------------------------------

const hmacFlow = (content) => `<flow name="shopify-webhook-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/webhooks/orders" allowedMethods="POST">
    <http:response statusCode="#[vars.httpStatus default 200]"/>
  </http:listener>
  <set-variable variableName="signature" value="#[attributes.headers['x-shopify-hmac-sha256']]"/>
  <ee:transform>
    <ee:variables>
      <ee:set-variable variableName="expected"><![CDATA[%dw 2.0
import dw::Crypto
import toBase64 from dw::core::Binaries
output application/java
---
toBase64(Crypto::HMACBinary(p('shopify.webhookSecret') as Binary, ${content}, 'HmacSHA256'))]]></ee:set-variable>
    </ee:variables>
  </ee:transform>
  <choice>
    <when expression="#[vars.expected != vars.signature]">
      <logger level="WARN" message="Webhook rejected: HMAC mismatch"/>
      <set-variable variableName="httpStatus" value="401"/>
      <set-payload value="HMAC mismatch"/>
    </when>
    <otherwise>
      <http:request config-ref="ERP_Config" method="POST" path="/orders"/>
    </otherwise>
  </choice>
</flow>`

const SLEEP = `
      <choice>
        <when expression="#[vars.available &lt; 975]">
          <java:invoke-static class="java.lang.Thread" method="sleep(long)">
            <java:args>#[{ arg0: ((975 - vars.available) / 100) * 1000 }]</java:args>
          </java:invoke-static>
        </when>
      </choice>`
const costFlows = (wait) => `<flow name="order-export-flow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 2 * * ?" timeZone="UTC"/></scheduling-strategy>
  </scheduler>
  <set-variable variableName="cursor" value="#[null]"/>
  <flow-ref name="read-orders-page-flow"/>
  <logger level="INFO" message="Order export finished"/>
</flow>

<flow name="read-orders-page-flow">
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ query: "query (\\$cursor: String) { orders(first: 75, after: \\$cursor) { edges { node { id name lineItems(first: 10) { edges { node { sku quantity } } } } } pageInfo { hasNextPage endCursor } } }",
  variables: { cursor: vars.cursor } }]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request config-ref="Shopify_Config" method="POST" path="/admin/api/2026-10/graphql.json"/>
  <set-variable variableName="next" value="#[payload.data.orders.pageInfo]"/>${wait ? '\n  <set-variable variableName="available" value="#[payload.extensions.cost.throttleStatus.currentlyAvailable]"/>' : ''}
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload.data.orders.edges map (e) -> { id: e.node.id, name: e.node.name }]]></ee:set-payload></ee:message>
  </ee:transform>
  <db:bulk-insert config-ref="Warehouse_DB"><db:sql>INSERT INTO web_orders (id, name) VALUES (:id, :name)</db:sql></db:bulk-insert>
  <choice>
    <when expression="#[vars.next.hasNextPage]">
      <set-variable variableName="cursor" value="#[vars.next.endCursor]"/>${wait ? SLEEP : ''}
      <flow-ref name="read-orders-page-flow"/>
    </when>
  </choice>
</flow>`

const OVERSELL_BROKEN = `<flow name="shopify-webhook-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/webhooks/inventory" allowedMethods="POST"/>
  <logger level="INFO" message="#['inventory_levels/update for item ' ++ payload.inventory_item_id]"/>
  <db:update config-ref="Stock_DB" target="written">
    <db:sql>UPDATE stock SET available = :available, updated_at = :updatedAt WHERE item_id = :itemId</db:sql>
    <db:input-parameters>#[{ itemId: payload.inventory_item_id, available: payload.available, updatedAt: payload.updated_at }]</db:input-parameters>
  </db:update>
  <logger level="INFO" message="#['Stock of ' ++ payload.inventory_item_id ++ ' set to ' ++ payload.available]"/>
</flow>`

const OVERSELL_FIXED = `<flow name="shopify-webhook-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/webhooks/inventory" allowedMethods="POST"/>
  <logger level="INFO" message="#['inventory_levels/update for item ' ++ payload.inventory_item_id]"/>
  <db:select config-ref="Stock_DB" target="stored">
    <db:sql>SELECT updated_at FROM stock WHERE item_id = :itemId</db:sql>
    <db:input-parameters>#[{ itemId: payload.inventory_item_id }]</db:input-parameters>
  </db:select>
  <choice>
    <when expression="#[isEmpty(vars.stored) or (payload.updated_at as DateTime) > (vars.stored[0].updated_at as DateTime)]">
      <db:update config-ref="Stock_DB" target="written">
        <db:sql>UPDATE stock SET available = :available, updated_at = :updatedAt WHERE item_id = :itemId</db:sql>
        <db:input-parameters>#[{ itemId: payload.inventory_item_id, available: payload.available, updatedAt: payload.updated_at }]</db:input-parameters>
      </db:update>
      <logger level="INFO" message="#['Stock of ' ++ payload.inventory_item_id ++ ' set to ' ++ payload.available]"/>
    </when>
    <otherwise>
      <logger level="INFO" message="Dropped an older update"/>
    </otherwise>
  </choice>
</flow>`

// ---- Workday ---------------------------------------------------------------------------------------------------------------

const RAAS_BROKEN = `<flow name="directory-sync-flow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 2 * * ?" timeZone="UTC"/></scheduling-strategy>
  </scheduler>
  <http:request config-ref="Workday_Config" method="GET" responseTimeout="60000"
      path="/ccx/service/customreport2/brightmart/lhart/Active_Workers_Directory">
    <http:query-params>#[{ format: 'json' }]</http:query-params>
  </http:request>
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload.Report_Entry map (w) -> { id: w.Employee_ID, name: w.Legal_Name, org: w.Organization }]]></ee:set-payload></ee:message>
  </ee:transform>
  <db:bulk-insert config-ref="Directory_DB">
    <db:sql>INSERT INTO staff_directory (id, name, org) VALUES (:id, :name, :org)</db:sql>
  </db:bulk-insert>
  <logger level="INFO" message="#['Directory rows written: ' ++ sizeOf(payload)]"/>
</flow>`

const RAAS_FIXED = `<flow name="directory-sync-flow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 2 * * ?" timeZone="UTC"/></scheduling-strategy>
  </scheduler>
  <set-variable variableName="windows" value="#[(0 to 23) map (i) -> { from: now() - (('PT' ++ (24 - i) ++ 'H') as Period), to: now() - (('PT' ++ (23 - i) ++ 'H') as Period) }]"/>
  <foreach collection="#[vars.windows]">
    <http:request config-ref="Workday_Config" method="GET" responseTimeout="60000"
        path="/ccx/service/customreport2/brightmart/lhart/Active_Workers_Directory">
      <http:query-params>#[{ format: 'json', Updated_From: payload.from, Updated_To: payload.to }]</http:query-params>
    </http:request>
    <ee:transform>
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload.Report_Entry map (w) -> { id: w.Employee_ID, name: w.Legal_Name, org: w.Organization }]]></ee:set-payload></ee:message>
    </ee:transform>
    <db:bulk-insert config-ref="Directory_DB">
      <db:sql>INSERT INTO staff_directory (id, name, org) VALUES (:id, :name, :org)</db:sql>
    </db:bulk-insert>
  </foreach>
  <logger level="INFO" message="Directory windows written"/>
</flow>`

const effFlow = (params) => `<flow name="access-delta-flow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy>
  </scheduler>
  <os:retrieve key="watermark" objectStore="Access_Store"/>
  <set-variable variableName="watermark" value="#[payload]"/>
  <http:request config-ref="Workday_Config" method="GET" path="/ccx/service/customreport2/brightmart/lhart/Hire_Termination_Events">
    <http:query-params>#[{ format: 'json', Updated_From: vars.watermark, Updated_To: now()${params} }]</http:query-params>
  </http:request>
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload.Report_Entry filter ((e) -> (e.Effective_Date as Date) <= (now() as Date))]]></ee:set-payload></ee:message>
  </ee:transform>
  <foreach>
    <idempotent-message-validator idExpression="#[payload.Event_ID]" objectStore="Access_Store"/>
    <choice>
      <when expression="#[payload.Event_Type == 'Hire']">
        <http:request config-ref="Access_API" method="POST" path="/accounts"/>
      </when>
      <otherwise>
        <http:request config-ref="Access_API" method="DELETE" path="#['/accounts/' ++ payload.Worker_ID]"/>
      </otherwise>
    </choice>
  </foreach>
  <logger level="INFO" message="Access events applied"/>
  <os:store key="watermark" objectStore="Access_Store"><os:value>#[now()]</os:value></os:store>
</flow>`

const soapFlow = (fixed) => {
  const call = `<set-variable variableName="transfer" value="#[payload]"/>
      <ee:transform>
        <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/xml
ns wd urn:com.workday/bsvc
---
wd#Change_Job: { wd#Change_Job_Data: {
  wd#Worker_Reference: { wd#ID @(wd#type: "Employee_ID"): vars.transfer.worker },
  wd#Location_Reference: { wd#ID @(wd#type: "${fixed ? 'Location_ID' : 'Organization_Reference_ID'}"): vars.transfer.location },
  wd#Effective_Date: vars.transfer.effective } }]]></ee:set-payload></ee:message>
      </ee:transform>
      <wsc:consume config-ref="Workday_HR_Config" operation="Change_Job"/>
      <logger level="INFO" message="#['Change_Job done for ' ++ vars.transfer.worker]"/>`
  return `<flow name="job-change-flow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy>
  </scheduler>
  <os:retrieve key="queue" objectStore="Job_Queue"/>
  <set-variable variableName="queue" value="#[payload]"/>
  <foreach collection="#[vars.queue]">${fixed ? `
    <try>
      ${call}
      <error-handler>
        <on-error-continue type="WSC:SOAP_FAULT">
          <logger level="WARN" message="#['Transfer rejected: ' ++ error.description]"/>
        </on-error-continue>
      </error-handler>
    </try>` : `
    ${call}`}
  </foreach>${fixed ? '' : `
  <error-handler>
    <on-error-propagate type="WSC:SOAP_FAULT">
      <logger level="ERROR" message="#['Run stopped: ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>`}
</flow>`
}

// ---- ServiceNow ------------------------------------------------------------------------------------------------------------

const DEDUPE_BROKEN = `<flow name="alert-to-incident-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/alerts" allowedMethods="POST"/>
  <logger level="INFO" message="#['Alert received: ' ++ payload.summary]"/>
  <http:request config-ref="ServiceNow_Config" method="POST" path="/api/now/table/incident">
    <http:body>#[output application/json --- { short_description: payload.summary, cmdb_ci: payload.ci, assignment_group: 'Warehouse Systems' }]</http:body>
  </http:request>
  <logger level="INFO" message="#['Incident created: ' ++ payload.result.number]"/>
</flow>`

const DEDUPE_FIXED = `<flow name="alert-to-incident-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/alerts" allowedMethods="POST"/>
  <logger level="INFO" message="#['Alert received: ' ++ payload.summary]"/>
  <set-variable variableName="alert" value="#[payload]"/>
  <set-variable variableName="key" value="#[payload.ci ++ ':' ++ payload.check]"/>
  <http:request config-ref="ServiceNow_Config" method="GET" path="/api/now/table/incident">
    <http:query-params>#[{ sysparm_query: 'correlation_id=' ++ vars.key ++ '^stateIN1,2,3', sysparm_limit: '1' }]</http:query-params>
  </http:request>
  <choice>
    <when expression="#[sizeOf(payload.result) > 0]">
      <http:request config-ref="ServiceNow_Config" method="PATCH" path="#['/api/now/table/incident/' ++ payload.result[0].sys_id]">
        <http:body>#[output application/json --- { work_notes: 'The alert fired again: ' ++ vars.alert.summary }]</http:body>
      </http:request>
    </when>
    <otherwise>
      <http:request config-ref="ServiceNow_Config" method="POST" path="/api/now/table/incident">
        <http:body>#[output application/json --- { short_description: vars.alert.summary, cmdb_ci: vars.alert.ci, correlation_id: vars.key, assignment_group: 'Warehouse Systems' }]</http:body>
      </http:request>
    </otherwise>
  </choice>
</flow>`

const PAGING_BROKEN = `<flow name="incident-warehouse-sync-flow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy>
  </scheduler>
  <http:request config-ref="ServiceNow_Config" method="GET" path="/api/now/table/incident">
    <http:query-params>#[{ sysparm_query: 'stateIN1,2,3^ORDERBYDESCsys_updated_on', sysparm_limit: '50' }]</http:query-params>
  </http:request>
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload.result map (r) -> { number: r.number, summary: r.short_description, state: r.state }]]></ee:set-payload></ee:message>
  </ee:transform>
  <db:bulk-insert config-ref="Warehouse_DB">
    <db:sql>INSERT INTO open_incidents (number, summary, state) VALUES (:number, :summary, :state)</db:sql>
  </db:bulk-insert>
  <logger level="INFO" message="#['Incidents copied: ' ++ sizeOf(payload)]"/>
</flow>`

const PAGING_FIXED = `<flow name="incident-warehouse-sync-flow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy>
  </scheduler>
  <set-variable variableName="offset" value="#[0]"/>
  <flow-ref name="read-incident-page-flow"/>
</flow>

<flow name="read-incident-page-flow">
  <http:request config-ref="ServiceNow_Config" method="GET" path="/api/now/table/incident">
    <http:query-params>#[{ sysparm_query: 'stateIN1,2,3^ORDERBYsys_created_on', sysparm_limit: '50', sysparm_offset: vars.offset as String }]</http:query-params>
  </http:request>
  <set-variable variableName="total" value="#[attributes.headers['x-total-count'] as Number]"/>
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload.result map (r) -> { number: r.number, summary: r.short_description, state: r.state }]]></ee:set-payload></ee:message>
  </ee:transform>
  <db:bulk-insert config-ref="Warehouse_DB">
    <db:sql>INSERT INTO open_incidents (number, summary, state) VALUES (:number, :summary, :state)</db:sql>
  </db:bulk-insert>
  <logger level="INFO" message="#['Page written, rows: ' ++ sizeOf(payload)]"/>
  <set-variable variableName="offset" value="#[vars.offset + 50]"/>
  <choice>
    <when expression="#[vars.total > vars.offset]">
      <flow-ref name="read-incident-page-flow"/>
    </when>
  </choice>
</flow>`

const RATE_BROKEN = `<flow name="store-portal-sync-flow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="1" timeUnit="MINUTES"/></scheduling-strategy>
  </scheduler>
  <http:request config-ref="ServiceNow_Config" method="GET" path="/api/now/table/incident">
    <http:query-params>#[{ sysparm_query: 'assignment_group=Store Systems^active=true' }]</http:query-params>
  </http:request>
  <foreach collection="#[payload.result]">
    <http:request config-ref="ServiceNow_Config" method="GET" path="#['/api/now/table/incident/' ++ payload.sys_id]"/>
    <db:update config-ref="Portal_DB">
      <db:sql>UPDATE tickets SET summary = :summary, state = :state WHERE number = :number</db:sql>
      <db:input-parameters>#[{ summary: payload.result.short_description, state: payload.result.state, number: payload.result.number }]</db:input-parameters>
    </db:update>
  </foreach>
  <logger level="INFO" message="Ticket list refreshed"/>
</flow>`

const RATE_FIXED = `<flow name="store-portal-sync-flow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="1" timeUnit="MINUTES"/></scheduling-strategy>
  </scheduler>
  <os:retrieve key="watermark" objectStore="Portal_Store"/>
  <set-variable variableName="watermark" value="#[payload]"/>
  <http:request config-ref="ServiceNow_Config" method="GET" path="/api/now/table/incident">
    <http:query-params>#[{
      sysparm_query: 'assignment_group=Store Systems^sys_updated_on>=' ++ vars.watermark ++ '^ORDERBYsys_updated_on',
      sysparm_fields: 'number,short_description,state,sys_updated_on' }]</http:query-params>
  </http:request>
  <foreach collection="#[payload.result]">
    <db:update config-ref="Portal_DB">
      <db:sql>UPDATE tickets SET summary = :summary, state = :state WHERE number = :number</db:sql>
      <db:input-parameters>#[{ summary: payload.short_description, state: payload.state, number: payload.number }]</db:input-parameters>
    </db:update>
  </foreach>
  <logger level="INFO" message="Changed tickets written"/>
  <os:store key="watermark" objectStore="Portal_Store"><os:value>#[now()]</os:value></os:store>
  <error-handler>
    <on-error-continue type="HTTP:TOO_MANY_REQUESTS">
      <logger level="WARN" message="Rate limit reached, the next run starts again from the same watermark"/>
    </on-error-continue>
  </error-handler>
</flow>`

// ---- Microsoft Graph -------------------------------------------------------------------------------------------------------

const THROTTLE_BROKEN = `<flow name="catalog-sync-flow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="1" timeUnit="MINUTES"/></scheduling-strategy>
  </scheduler>
  <http:request config-ref="Graph_Config" method="GET" path="#['/v1.0/drives/' ++ p('graph.driveId') ++ '/root/children']"/>
  <foreach collection="#[payload.value]">
    <until-successful maxRetries="3" millisBetweenRetries="0">
      <http:request config-ref="Graph_Config" method="GET" path="#['/v1.0/drives/' ++ p('graph.driveId') ++ '/items/' ++ payload.id]"/>
    </until-successful>
    <db:update config-ref="Catalog_DB">
      <db:sql>UPDATE product_sheets SET name = :name, modified = :modified WHERE id = :id</db:sql>
      <db:input-parameters>#[{ id: payload.id, name: payload.name, modified: payload.lastModifiedDateTime }]</db:input-parameters>
    </db:update>
  </foreach>
  <logger level="INFO" message="Catalog sync done"/>
</flow>`

const THROTTLE_FIXED = `<flow name="catalog-sync-flow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="1" timeUnit="MINUTES"/></scheduling-strategy>
  </scheduler>
  <http:request config-ref="Graph_Config" method="GET" path="#['/v1.0/drives/' ++ p('graph.driveId') ++ '/root/children']"/>
  <foreach collection="#[dw::core::Arrays::divideBy(payload.value, 20)]">
    <ee:transform>
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ requests: payload map (f, i) -> { id: i as String, method: "GET", url: "/drives/" ++ p('graph.driveId') ++ "/items/" ++ f.id } }]]></ee:set-payload></ee:message>
    </ee:transform>
    <try>
      <http:request config-ref="Graph_Config" method="POST" path="/v1.0/$batch"/>
      <error-handler>
        <on-error-continue type="HTTP:TOO_MANY_REQUESTS">
          <java:invoke-static class="java.lang.Thread" method="sleep(long)">
            <java:args>#[{ arg0: (error.errorMessage.attributes.headers['retry-after'] as Number) * 1000 }]</java:args>
          </java:invoke-static>
        </on-error-continue>
      </error-handler>
    </try>
  </foreach>
  <logger level="INFO" message="Catalog sync done"/>
</flow>`

const UPSERT_BROKEN = `<flow name="customer-sync-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/customers" allowedMethods="POST"/>
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ accountnumber: payload.accountNumber, name: payload.name, address1_city: payload.city, telephone1: payload.phone }]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request config-ref="Dataverse_Config" method="POST" path="/api/data/v9.2/accounts"/>
  <logger level="INFO" message="Account written in Dynamics"/>
</flow>`

const UPSERT_FIXED = `<flow name="customer-sync-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/customers" allowedMethods="POST"/>
  <set-variable variableName="key" value="#[payload.accountNumber]"/>
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ name: payload.name, address1_city: payload.city, telephone1: payload.phone }]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request config-ref="Dataverse_Config" method="PATCH" path="/api/data/v9.2/accounts(accountnumber='{key}')">
    <http:uri-params>#[{ key: vars.key }]</http:uri-params>
  </http:request>
  <logger level="INFO" message="Account written in Dynamics"/>
</flow>`

const UPLOAD_BROKEN = `<flow name="scan-archive-flow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="10" timeUnit="MINUTES"/></scheduling-strategy>
  </scheduler>
  <os:retrieve key="pending" objectStore="Scan_Queue"/>
  <set-variable variableName="pending" value="#[payload]"/>
  <foreach collection="#[vars.pending]">
    <set-variable variableName="name" value="#[payload.name]"/>
    <file:read config-ref="Scans_Config" path="#[payload.name]"/>
    <http:request config-ref="Graph_Config" method="PUT"
        path="#['/v1.0/drives/' ++ p('graph.driveId') ++ '/root:/' ++ p('sp.folder') ++ '/' ++ vars.name ++ ':/content']"/>
    <logger level="INFO" message="#['Uploaded ' ++ vars.name]"/>
  </foreach>
</flow>`

const UPLOAD_FIXED = `<flow name="scan-archive-flow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="10" timeUnit="MINUTES"/></scheduling-strategy>
  </scheduler>
  <os:retrieve key="pending" objectStore="Scan_Queue"/>
  <set-variable variableName="pending" value="#[payload]"/>
  <foreach collection="#[vars.pending]">
    <set-variable variableName="name" value="#[payload.name]"/>
    <file:read config-ref="Scans_Config" path="#[payload.name]"/>
    <set-variable variableName="scan" value="#[payload]"/>
    <http:request config-ref="Graph_Config" method="POST"
        path="#['/v1.0/drives/' ++ p('graph.driveId') ++ '/root:/' ++ p('sp.folder') ++ '/' ++ vars.name ++ ':/createUploadSession']"/>
    <set-variable variableName="session" value="#[payload]"/>
    <foreach collection="#[0 to (ceil(sizeOf(vars.scan) / 3276800) - 1)]">
      <http:request config-ref="Graph_Config" method="PUT" url="#[vars.session.uploadUrl]">
        <http:body>#[vars.scan[(payload * 3276800) to ((payload + 1) * 3276800 - 1)]]</http:body>
        <http:headers>#[{ 'Content-Range': 'bytes ' ++ (payload * 3276800) ++ '-' ++ ((payload + 1) * 3276800 - 1) ++ '/' ++ sizeOf(vars.scan) }]</http:headers>
      </http:request>
    </foreach>
    <logger level="INFO" message="#['Uploaded ' ++ vars.name]"/>
  </foreach>
</flow>`

const RAW = {
  'p-snowflake-copy': {
    after: 'Which ON_ERROR',
    app: 'pos-sales-dw-copy',
    how: how('pos-sales-dw-copy', 'Open the flow in Configuration XML and read the COPY statement that the 02:00 run sends to Snowflake. Find the setting that decides what one bad till line does to the other lines, and change it without giving up a single row.'),
    brief: 'pos-sales-dw-copy runs `COPY INTO POS_SALES` from the external stage POS_STAGE at 02:00. One line of 23 is bad, and the whole night stays out of the table because the statement stops at the first bad row.\n\nChange the flow so that every good line loads, the bad line is rejected and kept for a later look, and no file of the night is left out. Keep the rest of the flow as it is.',
    xml: COPY_BROKEN,
    fixed: COPY_BROKEN.replace('ON_ERROR = ABORT_STATEMENT', 'ON_ERROR = CONTINUE'),
    checks: [
      { label: 'The COPY loads the good rows and carries on past a bad row', has: "ON_ERROR\\s*=\\s*'?CONTINUE" },
      { label: 'The COPY does not stop at the first bad row and does not skip whole files', not: 'ON_ERROR\\s*=\\s*\'?(ABORT_STATEMENT|SKIP_FILE)' },
      { label: 'The flow still copies from the stage POS_STAGE into POS_SALES', has: 'COPY INTO[^<]*POS_SALES[^<]*FROM\\s+@[\\w.]*POS_STAGE' },
    ],
  },

  'p-snowflake-merge': {
    after: 'One cause, two symptoms',
    app: 'crm-customer-dw-merge',
    how: how('crm-customer-dw-merge', 'Open the flow in Configuration XML and read the MERGE that runs after the changes are loaded into the staging table. Look at what the MERGE reads as its source when a customer changed twice in one batch, and change the source so that it gives one row for each customer.'),
    brief: 'crm-customer-dw-merge loads the CRM changes of 30 minutes into CUSTOMER_CHANGES and merges them into CUSTOMERS on CUSTOMER_ID. When a customer changes twice in one batch, a new customer is inserted twice and an existing customer makes the MERGE fail with 100090.\n\nChange the MERGE so that its source holds one row for each customer, the one with the latest `UPDATED_AT`. Do not switch the error off with a session parameter, and keep both WHEN branches.',
    xml: MERGE_BROKEN,
    fixed: MERGE_BROKEN.replace(
      'USING BRIGHTMART_DW.RAW.CUSTOMER_CHANGES s ON',
      'USING (SELECT * FROM BRIGHTMART_DW.RAW.CUSTOMER_CHANGES QUALIFY ROW_NUMBER() OVER (PARTITION BY CUSTOMER_ID ORDER BY UPDATED_AT DESC) = 1) s ON',
    ),
    checks: [
      { label: 'The source of the MERGE keeps the latest change of each customer', has: 'ROW_NUMBER\\(\\)\\s+OVER\\s*\\(\\s*PARTITION BY\\s+(\\w+\\.)?CUSTOMER_ID\\s+ORDER BY\\s+(\\w+\\.)?UPDATED_AT\\s+DESC' },
      { label: 'The nondeterministic merge error is not switched off', not: 'ERROR_ON_NONDETERMINISTIC_MERGE\\s*=\\s*FALSE' },
      { label: 'The MERGE still updates a known customer and inserts a new one', has: 'MERGE INTO\\s+[\\w.]*CUSTOMERS\\b[^<]*WHEN MATCHED[^<]*WHEN NOT MATCHED' },
    ],
  },

  'p-aws-s3-denied': {
    after: 'Why the allow does not help',
    app: 'brightmart-invoice-s3-archiver',
    how: how('brightmart-invoice-s3-archiver', 'Open the flow in Configuration XML and read the `s3:put-object` operation that writes each invoice. Compare its encryption setting with what the bucket policy now demands, and change the operation to meet it.'),
    brief: 'brightmart-invoice-s3-archiver writes each closed invoice as a PDF to the bucket brightmart-finance-archive. Since change SEC-2290 the bucket policy denies every upload that does not ask for server side encryption with a KMS key, and the bucket default is SSE-KMS.\n\nChange the upload so that the policy accepts it. The flow keeps its schedule, the loop over the closed invoices and the key of each object.',
    xml: S3_BROKEN,
    fixed: S3_BROKEN.replace('serverSideEncryption="AES256"', 'serverSideEncryption="aws:kms"'),
    checks: [
      { label: 'The upload asks for server side encryption with KMS', has: 'serverSideEncryption\\s*=\\s*"[^"]*kms' },
      { label: 'The upload no longer asks for AES256', not: 'AES256' },
      { label: 'The flow still writes each invoice to the bucket brightmart-finance-archive', has: '<s3:put-object[^>]*bucketName="brightmart-finance-archive"' },
    ],
  },

  'p-aws-sqs-visibility': {
    after: 'Why each return is refunded three times',
    app: 'brightmart-returns-sqs-refunds',
    how: how('brightmart-returns-sqs-refunds', 'Open the flow in Configuration XML and read the listener of the queue. Work out how long a message stays hidden against how long one refund takes, and make the flow safe for the day SQS delivers a message twice.'),
    brief: 'brightmart-returns-sqs-refunds listens to the queue brightmart-returns with 4 consumers. One refund takes about 75 seconds, and each return is refunded three times before it lands in the dead-letter queue.\n\nChange the flow so that a message stays hidden for longer than a refund takes, and so that a return that was refunded already is not refunded again when SQS delivers it a second time. The return number is `payload.rma`.',
    xml: sqsFlow(30, '', ''),
    fixed: sqsFlow(180, '\n  <idempotent-message-validator idExpression="#[payload.rma]" objectStore="Refund_Store"/>', `
  <error-handler>
    <on-error-continue type="MULE:DUPLICATE_MESSAGE">
      <logger level="INFO" message="Refunded already, skipped"/>
    </on-error-continue>
  </error-handler>`),
    checks: [
      { label: 'A message stays hidden for longer than one refund takes, at most 12 hours', has: 'visibilityTimeout\\s*=\\s*"(9\\d|[1-9]\\d{2,3}|[1-3]\\d{4}|4[0-2]\\d{3})"' },
      { label: 'A return that was refunded already is skipped by an idempotent message validator', has: '<idempotent-message-validator[^>]*idExpression' },
      { label: 'The flow still listens to the queue and sends the refund', has: '<sqs:receivemessages.*<http:request[^>]*path="/refunds"' },
    ],
  },

  'p-aws-sns-filter': {
    after: 'Why the clearance queue gets nothing',
    app: 'brightmart-price-sns-publisher',
    how: how('brightmart-price-sns-publisher', 'Open the flow in Configuration XML and read the message attributes of the `sns:publish` operation. Compare the type of each attribute with what the filter policy of the clearance queue needs, and fix the one that does not fit.'),
    brief: 'brightmart-price-sns-publisher publishes each price change to the SNS topic brightmart-price-changes. The clearance queue subscribes with the filter policy `{"discountPct": [{"numeric": [">=", 30]}]}`, and since this morning it gets nothing. The publish succeeds and no log line shows an error.\n\nChange the message attributes so that the filter matches a discount of 30 percent or more. Keep both attributes, and do not touch the filter policy.',
    xml: SNS_FLOW('String'),
    fixed: SNS_FLOW('Number'),
    checks: [
      { label: 'discountPct is sent as a Number attribute', has: "discountPct\\s*:\\s*\\{[^}]*dataType\\s*:\\s*['\"]Number['\"]" },
      { label: 'discountPct is not sent as a String attribute', not: "discountPct\\s*:\\s*\\{[^}]*dataType\\s*:\\s*['\"]String['\"]" },
      { label: 'The eventType attribute is still sent with the message', has: '<sns:publish[^>]*messageAttributes="[^"]*eventType' },
    ],
  },

  'p-shopify-hmac': {
    after: 'How Shopify signs a webhook',
    app: 'brightmart-shp-erp-receiver',
    how: how('brightmart-shp-erp-receiver', 'Open the flow in Configuration XML and read how the expected signature is computed. Find what bytes go into the HMAC, and change them to the bytes Shopify signed.'),
    brief: 'brightmart-shp-erp-receiver checks X-Shopify-Hmac-Sha256 on each orders/create webhook and answers 401 when the value differs. Every webhook is answered with 401 since the last release, and the log says the HMAC was computed over the parsed and written again body.\n\nChange the flow so that the HMAC is computed over the bytes of the request exactly as they arrived. Keep the 401 for a wrong signature and the call to the ERP for a right one.',
    xml: hmacFlow("write(payload, 'application/json') as Binary"),
    fixed: hmacFlow('payload.^raw'),
    checks: [
      { label: 'The HMAC is computed over the raw body of the request', has: 'HMACBinary\\(.*(payload as Binary|payload\\.\\^raw)' },
      { label: 'The body is not parsed and written again before the HMAC', not: 'write\\s*\\(\\s*payload' },
      { label: 'A wrong signature is still answered with 401', has: 'variableName="httpStatus" value="401"' },
    ],
  },

  'p-shopify-cost': {
    after: 'Smaller pages',
    app: 'brightmart-shp-order-export',
    how: how('brightmart-shp-order-export', 'Open the page flow in Configuration XML and follow what happens between one page and the next. The query is not the whole problem: look at how fast the flow asks for the next page, and what the answer of Shopify says about the points that are left.'),
    brief: 'brightmart-shp-order-export reads every order of the web store through the Admin GraphQL API at 02:00, page after page. The bucket of the store holds 2000 points and restores 100 points a second. After the sale the run fails with THROTTLED, because the flow asks for the next page the moment the last one is written.\n\nChange the flow so that it keeps within the rate: the answer of Shopify carries `extensions.cost.throttleStatus`, and the flow must wait until enough points are back before the next page. A page query must not cost more than 1000 points, and a connection costs 2 plus `first` times the cost of one node. Keep the paging and the write to the warehouse.',
    xml: costFlows(false),
    fixed: costFlows(true),
    checks: [
      { label: 'A page asks for at most 76 orders, or the export is a bulk operation', has: 'orders\\(first:\\s*(\\d|[1-6]\\d|7[0-6])\\b|bulkOperationRunQuery' },
      { label: 'A page asks for no more than 76 orders', not: 'orders\\(first:\\s*(7[7-9]|[89]\\d|\\d{3,})' },
      { label: 'The flow reads the throttle status and waits before the next page, or uses a bulk operation', has: 'throttleStatus|bulkOperationRunQuery' },
      { label: 'The rows are still written to the warehouse', has: '<db:bulk-insert' },
    ],
  },

  'p-shopify-oversell': {
    after: 'Why the order changed',
    app: 'brightmart-shp-stock-sync',
    how: how('brightmart-shp-stock-sync', 'Open the flow in Configuration XML and read what the flow does with each inventory webhook. Ask what it does with a webhook that is older than the value the table holds now, and decide by the data of the webhook and not by the time it arrived.'),
    brief: 'brightmart-shp-stock-sync takes the inventory_levels/update webhooks of the web store and writes the available quantity to the table `stock`, which has the columns `item_id`, `available` and `updated_at`. Two updates of one item come seconds apart and arrive in the wrong order, so the older value overwrites the newer one and the marketplace sells stock that is gone.\n\nChange the flow so that it writes an update only when its `updated_at` is newer than the one stored for the item, and drops an older one with a log line.',
    xml: OVERSELL_BROKEN,
    fixed: OVERSELL_FIXED,
    checks: [
      { label: 'The flow compares updated_at of the webhook with the stored value before it writes', has: '<when\\s+expression="[^"]*updated_?at' },
      { label: 'The flow still writes the new quantity to the stock table', has: '<db:update[^>]*>\\s*<db:sql>\\s*UPDATE stock' },
    ],
  },

  'p-wd-raas-paging': {
    after: 'Why not a longer timeout',
    app: 'brightmart-wd-directory-sync',
    how: how('brightmart-wd-directory-sync', 'Open the flow in Configuration XML and read the request to the report. Find what the request asks Workday for each night, and change it to ask for less in windows. The report already has the prompts you need.'),
    brief: 'brightmart-wd-directory-sync calls the custom report Active_Workers_Directory as RaaS once a night and waits 60 seconds. With the 3,800 workers of Pier Logistics the report needs about 110 seconds, so the call times out and no worker is copied.\n\nThe report has the prompts `Updated_From` and `Updated_To` on Last Functionally Updated. Change the flow so that it asks for one hour at a time, using those two prompts as query parameters, and writes each window to the directory. Do not answer with a longer timeout.',
    xml: RAAS_BROKEN,
    fixed: RAAS_FIXED,
    checks: [
      { label: 'The request sends the Updated_From prompt', has: 'Updated_From' },
      { label: 'The request sends the Updated_To prompt', has: 'Updated_To' },
      { label: 'The flow still reads the report and writes the rows to the directory', has: '<http:request[^>]*Active_Workers_Directory.*<db:bulk-insert' },
    ],
  },

  'p-wd-effective-date': {
    after: 'Why the hire was lost',
    app: 'brightmart-wd-access-sync',
    how: how('brightmart-wd-access-sync', 'Open the flow in Configuration XML and read the query parameters of the request to the report, and the filter that follows it. Work out which events the delta never asks for again, and add the second window.'),
    brief: 'brightmart-wd-access-sync asks the report Hire_Termination_Events every 15 minutes for the events that were completed since its watermark, and skips an event whose effective date is still ahead. A hire entered on Monday and effective on Tuesday is skipped on Monday and never asked for again, so the new starter has no account.\n\nThe report has the prompts `Effective_From` and `Effective_To` on Effective Date. Change the request so that it sends both windows: the entry window it sends now, and an effective date window from the watermark to today. Keep the idempotent check on `Event_ID`.',
    xml: effFlow(''),
    fixed: effFlow(", Effective_From: vars.watermark as Date, Effective_To: now() as Date"),
    checks: [
      { label: 'The request sends the Effective_From prompt', has: 'Effective_From' },
      { label: 'The request sends the Effective_To prompt', has: 'Effective_To' },
      { label: 'The request still sends the entry window with Updated_From', has: 'Updated_From' },
      { label: 'An event that was applied before is still skipped by Event_ID', has: '<idempotent-message-validator[^>]*Event_ID' },
    ],
  },

  'p-wd-soap-fault': {
    after: 'What the fault says',
    app: 'brightmart-wd-job-change',
    how: how('brightmart-wd-job-change', 'Open the flow in Configuration XML and read the DataWeave that builds the Change_Job request and the error handler around the loop. There are two faults to fix: the type of one reference, and what a refused transfer does to the transfers behind it.'),
    brief: 'brightmart-wd-job-change sends the store transfers of shift planning to Workday as Change_Job requests, in the order they came. Workday answers each one with a validation fault: `LOC_PIER_02` is not a valid ID value for type `Organization_Reference_ID`. After the first fault the whole run stops and the other transfers wait.\n\nChange the request so that the location reference carries the right ID type for a location. Then change the flow so that a transfer which Workday refuses is logged and the next one still runs: a validation fault does not heal by retrying.',
    xml: soapFlow(false),
    fixed: soapFlow(true),
    checks: [
      { label: 'The location is sent with the ID type Location_ID', has: 'Location_ID' },
      { label: 'The type Organization_Reference_ID is gone from the request', not: 'Organization_Reference_ID' },
      { label: 'A transfer that Workday refuses is logged and the next transfer still runs', has: '<foreach[^>]*>(?:(?!</foreach>).)*<on-error-continue' },
      { label: 'The flow still sends Change_Job', has: 'operation="Change_Job"' },
    ],
  },

  'p-snow-dedupe': {
    after: 'Why each alert is a new incident',
    app: 'brightmart-alert-to-incident',
    how: how('brightmart-alert-to-incident', 'Open the flow in Configuration XML and read what the flow does with each alert. Make it look for an open incident of the same problem first, and update that one instead of creating another.'),
    brief: 'brightmart-alert-to-incident turns each alert of Brightmart monitoring into a ServiceNow incident. The same alert comes every 30 seconds while a disk is nearly full, and each one becomes a new incident.\n\nChange the flow so that a repeated alert updates the open incident of its problem. Use a stable key of the problem, made from the CI and the check of the alert, in the field `correlation_id`: look up the open incident (state 1, 2 or 3) with that key, update it with a work note when it exists, and create it, with the key, when it does not.',
    xml: DEDUPE_BROKEN,
    fixed: DEDUPE_FIXED,
    checks: [
      { label: 'An incident is created with a correlation_id', has: 'correlation_id\\s*:' },
      { label: 'The flow looks up an open incident by the key before it writes', has: 'sysparm_query[^<]*correlation_id=' },
      { label: 'An incident that exists is updated with PATCH or PUT', has: 'method="(PATCH|PUT)"' },
      { label: 'A new incident is still created with POST when none is open', has: '<http:request(?=[^>]*method="POST")[^>]*/api/now/table/incident' },
    ],
  },

  'p-snow-paging': {
    after: 'What sysparm_limit does alone',
    app: 'brightmart-incident-warehouse-sync',
    how: how('brightmart-incident-warehouse-sync', 'Open the flow in Configuration XML and read the request to the Table API. Make the flow read every page, and look at the field the query sorts by while it pages.'),
    brief: 'brightmart-incident-warehouse-sync copies the open incidents of ServiceNow to the warehouse. It sends `sysparm_limit` of 50 once, so the warehouse never holds more than 50 rows, and it sorts the query by `sys_updated_on`, a field that changes while agents work.\n\nChange the flow so that it reads page after page with `sysparm_offset` until the count in the header `X-Total-Count` is reached, and sorts by a field that does not change, such as `sys_created_on`. Keep the page size of 50 and the write to the warehouse.',
    xml: PAGING_BROKEN,
    fixed: PAGING_FIXED,
    checks: [
      { label: 'The request moves through the result with sysparm_offset', has: 'sysparm_offset' },
      { label: 'The flow repeats the read for the next page', has: '<flow-ref name="read-incident-page-flow"|<foreach' },
      { label: 'The query does not sort by a field that changes while it pages', not: 'ORDERBY(DESC)?sys_updated_on' },
      { label: 'The page size of 50 is kept', has: "sysparm_limit:\\s*'50'" },
    ],
  },

  'p-snow-rate-limit': {
    after: 'Raise the limit or change the client',
    app: 'brightmart-store-ticket-portal-sync',
    how: how('brightmart-store-ticket-portal-sync', 'Open the flow in Configuration XML and count the requests one run makes. Replace the loop of single reads with one query for what changed, and decide what the flow does when ServiceNow answers 429.'),
    brief: 'brightmart-store-ticket-portal-sync runs every minute, reads the list of open incidents of Store Systems and then reads each incident again with its own GET. About 31 calls a minute use up the limit of 1000 requests an hour after half an hour, and ServiceNow answers 429 until the hour is over.\n\nChange the flow so that one run makes one GET: only the incidents changed since the watermark, with `sys_updated_on` in the query, sorted by it, and only the fields it needs. The flow stores the new watermark after a good run. A 429 must not fail the run: it is logged, and the next run starts again from the same watermark.',
    xml: RATE_BROKEN,
    fixed: RATE_FIXED,
    checks: [
      { label: 'The query asks only for incidents updated since the watermark', has: 'sys_updated_on\\s*(>=|&gt;=)' },
      { label: 'No request to ServiceNow is made inside the loop over the incidents', not: '<foreach[^>]*>(?:(?!</foreach>).)*<http:request' },
      { label: 'The request names the fields it needs with sysparm_fields', has: 'sysparm_fields' },
      { label: 'A 429 answer is handled and does not fail the run', has: 'HTTP:TOO_MANY_REQUESTS|429' },
      { label: 'The flow still reads the incidents of the group Store Systems', has: 'assignment_group=Store Systems' },
    ],
  },

  'p-graph-throttle': {
    after: 'What Retry-After asks for',
    app: 'brightmart-sp-catalog-sync',
    how: how('brightmart-sp-catalog-sync', 'Open the flow in Configuration XML and read how the flow calls Graph and what it does after a 429. Change it so that it backs off for as long as Graph asks, and so that it asks for less often.'),
    brief: 'brightmart-sp-catalog-sync reads the product sheets of a SharePoint library over Microsoft Graph, one GET for each sheet. Graph answers 429 with a `Retry-After` header, and the flow retries three times with no wait, which keeps the app throttled for longer each time.\n\nChange the flow so that it waits the seconds of `Retry-After` when Graph answers 429, and so that it reads the sheets in Graph JSON batches of at most 20 requests instead of one call for each sheet. The flow keeps its schedule and its loop.',
    xml: THROTTLE_BROKEN,
    fixed: THROTTLE_FIXED,
    checks: [
      { label: 'The flow waits for the seconds of the Retry-After header', has: 'retry-after' },
      { label: 'The flow does not retry at once', not: 'millisBetweenRetries="0"' },
      { label: 'The flow reads the sheets with Graph JSON batching', has: '\\$batch' },
      { label: 'The flow still loops over the sheets and calls Graph', has: '<foreach[^>]*>.*<http:request' },
    ],
  },

  'p-graph-dataverse-upsert': {
    after: 'Why the rows repeat',
    app: 'brightmart-d365-customer-sync',
    how: how('brightmart-d365-customer-sync', 'Open the flow in Configuration XML and read the request that writes the customer to Dataverse. Change it to an upsert on the account number, which the table already has as an alternate key.'),
    brief: 'brightmart-d365-customer-sync sends each customer change of the web shop to Dynamics 365 with a POST to the account table, so each change adds a row and the same account number is there four times.\n\nThe column `accountnumber` is an active alternate key of the table. Change the request so that it writes the customer with a PATCH that addresses the row by that key, `accounts(accountnumber=...)`. The change then updates the account when it exists and creates it when it does not. The number of the customer is `payload.accountNumber`.',
    xml: UPSERT_BROKEN,
    fixed: UPSERT_FIXED,
    checks: [
      { label: 'The customer is written with a PATCH', has: 'method="PATCH"' },
      { label: 'The row is addressed by its alternate key accountnumber', has: 'accounts\\(accountnumber=' },
      { label: 'The request to the account table is no longer a POST', not: '<http:request[^>]*method="POST"' },
      { label: 'The flow still sends the customer to Dataverse', has: '<http:request[^>]*Dataverse_Config' },
    ],
  },

  'p-graph-upload-session': {
    after: 'Read the 413',
    app: 'brightmart-sp-scan-archive',
    how: how('brightmart-sp-scan-archive', 'Open the flow in Configuration XML and read the request that uploads each scan. A scan above the limit of one request needs a different way to reach SharePoint, with the file sent in parts. Pay attention to the size of a part.'),
    brief: 'brightmart-sp-scan-archive uploads the scanned delivery notes to a SharePoint library with one PUT to `:/content`. Small scans arrive, and a big multi page scan is refused with 413 requestEntityTooLarge.\n\nChange the flow so that each scan goes through an upload session: a POST to `createUploadSession` first, then one PUT to the returned `uploadUrl` for each part, with a `Content-Range` header. A part must be a multiple of 327,680 bytes (320 KiB) and at most 60 MiB, for example 10 times 327,680. Keep the loop over the pending scans.',
    xml: UPLOAD_BROKEN,
    fixed: UPLOAD_FIXED,
    checks: [
      { label: 'Each scan starts an upload session', has: 'createUploadSession' },
      { label: 'The parts are sent with a Content-Range header', has: 'Content-Range' },
      { label: 'A part is a multiple of 327,680 bytes', has: '3276800|6553600|9830400|13107200|327680\\s*\\*' },
      { label: 'The scan is no longer sent in one PUT to :/content', not: ':/content' },
      { label: 'The flow still loops over the pending scans', has: '<foreach[^>]*vars\\.pending' },
    ],
  },
}

// ---- Run and Debug ---------------------------------------------------------------------------------------------------------
// The backend of each lab, its failure cases, requests for the Test Client and the runs the fixed project must pass.

const NIGHT = { schedule: {} }
const tick = (label, flow) => [{ label, trigger: NIGHT }, { label: `Start the flow ${flow}`, trigger: { schedule: { flow } } }]
const run = (label, trigger, expect, c) => ({ label, ...(c && { case: c }), trigger, expect })
const sys = (systems) => ({ systems })
const post = (path, body, more = {}) => ({ http: { method: 'POST', path, body, ...more } })
const on = (method, path, respond, more) => ({ method, path, respond, ...more })
const answer = (status, body = {}, headers) => ({ status, body, ...(headers && { headers }) })
const ok = (body, headers) => answer(200, body, headers)
const DOWN = { fault: 'CONNECTIVITY' }
// an error the flow does not handle itself: logged by the runtime or by the global error handler
const fails = (type) => ({ logHas: `Error type: ${type}|Unhandled ${type.split(':')[1]}` })
const table = (key, rows = []) => ({ ...(key && { key }), rows })

const RETURNS = 'https://sqs.eu-west-1.amazonaws.com/123456789012/brightmart-returns'
const returned = (rma) => ({ message: { kind: 'sqs', destination: RETURNS, payload: { rma, amount: 39.9 } } })

const priceChange = (sku, discountPct) => post('/price-changes', { sku, discountPct })

// Shopify signs the bytes it sends with the webhook secret of config.yaml
const ORDER_RAW = '{"id":5001,"name":"#1001","total_price":"49.90"}'
const webhook = (signature) => post('/webhooks/orders', JSON.parse(ORDER_RAW), { rawBody: ORDER_RAW, headers: { 'x-shopify-hmac-sha256': signature } })
const SIGNED = webhook('rPkxkqNIv/tO/DkmdlRhGralFjCVTxqoRUm5RP5Gzog=')
const FORGED = webhook('bm90LXRoZS1zaWduYXR1cmU=')

const level = (available, updated_at) => post('/webhooks/inventory', { inventory_item_id: 4411, available, updated_at })

const ordersPage = (hasNextPage, available, id) => ok({
  data: { orders: { edges: [{ node: { id, name: `#${id}` } }], pageInfo: { hasNextPage, endCursor: `after-${id}` } } },
  extensions: { cost: { throttleStatus: { currentlyAvailable: available } } },
})
const GRAPHQL = '/admin/api/2026-10/graphql.json'

const REPORT = '/ccx/service/customreport2/brightmart/lhart/'
const worker = { Employee_ID: 'E-1042', Legal_Name: 'Asha Rao', Organization: 'Pier Logistics' }
const hire = { Event_ID: 'EV-9001', Event_Type: 'Hire', Worker_ID: 'E-2201', Effective_Date: '2026-11-13' }

const transfers = [{ worker: 'E-1042', location: 'LOC_PIER_02', effective: '2026-12-01' }, { worker: 'E-1077', location: 'LOC_STORE_14', effective: '2026-12-01' }]

const alert = post('/alerts', { summary: 'Disk 92 percent full on wms-db-01', ci: 'wms-db-01', check: 'disk' })
const INCIDENTS = '/api/now/table/incident'
const incident = (i) => ({ sys_id: `sys${i}`, number: `INC${String(1000 + i).padStart(7, '0')}`, short_description: `Till ${i} offline`, state: '2' })
const incidents = (from, count) => Array.from({ length: count }, (_, i) => incident(from + i))

const DRIVE = '/v1.0/drives/{drive}'
const sheets = [{ id: 'sheet-1', name: 'kettle.xlsx', lastModifiedDateTime: '2026-11-13T08:00:00Z' }, { id: 'sheet-2', name: 'toaster.xlsx', lastModifiedDateTime: '2026-11-13T08:05:00Z' }]
const THROTTLED = answer(429, { error: { code: 'tooManyRequests' } }, { 'retry-after': '10' })

const customer = post('/customers', { accountNumber: 'C-1001', name: 'Harbour Cafe', city: 'Leith', phone: '0131 555 0100' })
const ACCOUNTS = '/api/data/v9.2/{entity}'

const SIM = {
  'p-snowflake-copy': {
    scenario: sys({ db: { tables: {} } }),
    cases: [{ label: 'One till line of the night is bad', patch: sys({}) }],
    requests: tick('Run the 02:00 load', 'pos-sales-nightly-flow'),
    runs: [
      run('The night load runs', NIGHT, { logHas: 'Loading the till lines[\\s\\S]*COPY done' }),
      run('A night with a bad line still ends', NIGHT, { logHas: 'COPY done' }, 'One till line of the night is bad'),
    ],
  },

  'p-snowflake-merge': {
    scenario: sys({
      db: { tables: { CUSTOMER_CHANGES: table(null), CUSTOMERS: table('CUSTOMER_ID') } },
      http: [on('GET', '/customers/changes', ok([
        { customerId: 'C-1001', name: 'Asha Rao', email: 'asha@example.com', tier: 'SILVER', updatedAt: '2026-11-13T09:31:00Z' },
        { customerId: 'C-1001', name: 'Asha Rao', email: 'asha@example.com', tier: 'GOLD', updatedAt: '2026-11-13T09:44:00Z' },
      ]))],
    }),
    cases: [
      { label: 'The CRM answers 503', patch: sys({ http: [on('GET', '/customers/changes', answer(503))] }) },
      { label: 'Snowflake is down', patch: sys({ db: { fault: 'CONNECTIVITY' } }) },
    ],
    requests: tick('Run the merge now', 'customer-merge-flow'),
    runs: [
      run('One customer changed twice in the batch', NIGHT, { logHas: 'Customers merged' }),
      run('The CRM is unavailable', NIGHT, fails('HTTP:SERVICE_UNAVAILABLE'), 'The CRM answers 503'),
      run('Snowflake does not answer', NIGHT, fails('DB:CONNECTIVITY'), 'Snowflake is down'),
    ],
  },

  'p-aws-s3-denied': {
    scenario: sys({
      http: [
        on('GET', '/invoices/closed', ok([{ number: 'INV-7001' }, { number: 'INV-7002' }])),
        on('GET', '/invoices/{number}/pdf', ok('%PDF-1.7 invoice', { 'content-type': 'application/pdf' })),
      ],
    }),
    cases: [{ label: 'The bucket refuses the upload', patch: sys({ calls: { 's3-put': { fault: { type: 'S3:ACCESS_DENIED', description: 'Access Denied (403) by the bucket policy' } } } }) }],
    requests: tick('Archive the closed invoices', 'archive-invoices-flow'),
    runs: [
      run('Both closed invoices are archived', NIGHT, { logHas: 'Archived INV-7001[\\s\\S]*Archived INV-7002' }),
      run('A denied upload fails the run', NIGHT, fails('S3:ACCESS_DENIED'), 'The bucket refuses the upload'),
    ],
  },

  'p-aws-sqs-visibility': {
    scenario: sys({ http: [on('POST', '/refunds', ok({ refundId: 'RF-1' }), { latencyMs: 75000 })] }),
    cases: [
      { label: 'SQS delivers a refunded return again', patch: sys({ objectStore: { Refund_Store: { 'RMA-5501': true } } }) },
      { label: 'The payments API is down', patch: sys({ http: [on('POST', '/refunds', DOWN)] }) },
    ],
    requests: ['RMA-5501', 'RMA-5502'].map((rma) => ({ label: `Return ${rma} arrives`, trigger: returned(rma) })),
    runs: [
      run('A return is refunded', returned('RMA-5501'), { logHas: 'Refunded RMA-5501' }),
      run('The second delivery is skipped', returned('RMA-5501'), { handled: 'DUPLICATE_MESSAGE', logHas: 'Refunded already' }, 'SQS delivers a refunded return again'),
      run('A failed refund fails the message', returned('RMA-5501'), fails('HTTP:CONNECTIVITY'), 'The payments API is down'),
    ],
  },

  'p-aws-sns-filter': {
    scenario: sys({}),
    cases: [{ label: 'SNS accepts the publish and the filter drops it', patch: sys({}) }],
    requests: [{ label: 'A 40 percent clearance price', ...priceChange('SKU-1001', 40) }, { label: 'A 10 percent price change', ...priceChange('SKU-2001', 10) }],
    runs: [
      run('A clearance price is published', priceChange('SKU-1001', 40), { status: 200, logHas: 'Price change published' }),
      run('The publish succeeds with no error', priceChange('SKU-1001', 40), { status: 200, logHas: 'Price change for SKU-1001' }, 'SNS accepts the publish and the filter drops it'),
    ],
  },

  'p-shopify-hmac': {
    scenario: sys({ http: [on('POST', '/orders', ok({ erpOrder: 'SO-88' }))] }),
    cases: [{ label: 'The ERP is down', patch: sys({ http: [on('POST', '/orders', DOWN)] }) }],
    requests: [{ label: 'A webhook signed by Shopify', ...SIGNED }, { label: 'A webhook with a forged signature', ...FORGED }],
    runs: [
      run('A signed webhook reaches the ERP', SIGNED, { status: 200, bodyHas: 'SO-88' }),
      run('A forged signature is refused', FORGED, { status: 401, bodyHas: 'HMAC mismatch', logHas: 'Webhook rejected' }),
      run('The ERP does not answer', SIGNED, { status: 500, ...fails('HTTP:CONNECTIVITY') }, 'The ERP is down'),
    ],
  },

  'p-shopify-cost': {
    scenario: sys({
      db: { tables: { web_orders: table('id') } },
      http: [{ method: 'POST', path: GRAPHQL, responses: [ordersPage(true, 400, 'o1'), ordersPage(false, 900, 'o2')] }],
    }),
    cases: [{ label: 'Shopify answers THROTTLED on the second page', patch: sys({ http: [{ method: 'POST', path: GRAPHQL, responses: [ordersPage(true, 20, 'o1'), ok({ errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] })] }] }) }],
    requests: tick('Run the 02:00 export', 'order-export-flow'),
    runs: [
      run('Two pages are exported', NIGHT, { logHas: 'Order export finished' }),
      run('A throttled page fails the run', NIGHT, fails('DB:BAD_SQL_SYNTAX'), 'Shopify answers THROTTLED on the second page'),
    ],
  },

  'p-shopify-oversell': {
    scenario: sys({ db: { tables: { stock: table('item_id', [{ item_id: 4411, available: 0, updated_at: '2026-11-13T09:58:30Z' }]) } } }),
    cases: [{ label: 'The stock database is down', patch: sys({ db: { fault: 'CONNECTIVITY' } }) }],
    requests: [{ label: 'A newer stock level', ...level(6, '2026-11-13T09:59:10Z') }, { label: 'An older stock level arrives late', ...level(3, '2026-11-13T09:58:05Z') }],
    runs: [
      run('A newer update is written', level(6, '2026-11-13T09:59:10Z'), { status: 200, logHas: 'Stock of 4411 set to 6' }),
      run('A late older update is dropped', level(3, '2026-11-13T09:58:05Z'), { status: 200, logHas: 'Dropped an older update' }),
      run('The database does not answer', level(6, '2026-11-13T09:59:10Z'), { status: 500, ...fails('DB:CONNECTIVITY') }, 'The stock database is down'),
    ],
  },

  'p-wd-raas-paging': {
    scenario: sys({ db: { tables: { staff_directory: table(null) } }, http: [on('GET', `${REPORT}Active_Workers_Directory`, ok({ Report_Entry: [worker] }))] }),
    cases: [{ label: 'The report takes 110 seconds', patch: sys({ http: [on('GET', `${REPORT}Active_Workers_Directory`, ok({ Report_Entry: [worker] }), { latencyMs: 110000 })] }) }],
    requests: tick('Run the nightly sync', 'directory-sync-flow'),
    runs: [
      run('Every hourly window is written', NIGHT, { logHas: 'Directory windows written' }),
      run('A call above 60 seconds times out', NIGHT, fails('HTTP:TIMEOUT'), 'The report takes 110 seconds'),
    ],
  },

  'p-wd-effective-date': {
    scenario: sys({
      objectStore: { Access_Store: { watermark: '2026-11-13T09:45:00Z' } },
      http: [
        on('GET', `${REPORT}Hire_Termination_Events`, ok({ Report_Entry: [hire] })),
        on('POST', '/accounts', answer(201, { account: 'created' })),
        on('DELETE', '/accounts/{worker}', ok({})),
      ],
    }),
    cases: [{ label: 'The access API is down', patch: sys({ http: [on('POST', '/accounts', DOWN)] }) }],
    requests: tick('Run the 15 minute delta', 'access-delta-flow'),
    runs: [
      run('A hire effective today gets an account', NIGHT, { logHas: 'Access events applied' }),
      run('A failed account call fails the run', NIGHT, fails('HTTP:CONNECTIVITY'), 'The access API is down'),
    ],
  },

  'p-wd-soap-fault': {
    scenario: sys({
      objectStore: { Job_Queue: { queue: transfers } },
      calls: { 'wsc-consume': [{ fault: { type: 'WSC:SOAP_FAULT', description: "Validation error: LOC_PIER_02 is not a valid ID value for type 'Organization_Reference_ID'" } }, { payload: { status: 'OK' } }] },
    }),
    cases: [{ label: 'Workday accepts every transfer', patch: sys({ calls: { 'wsc-consume': [{ payload: { status: 'OK' } }] } }) }],
    requests: tick('Send the queued transfers', 'job-change-flow'),
    runs: [
      run('A refused transfer does not stop the next one', NIGHT, { handled: 'WSC:SOAP_FAULT', logHas: 'Transfer rejected[\\s\\S]*Change_Job done for E-1077' }),
      run('Both transfers are accepted', NIGHT, { logHas: 'done for E-1042[\\s\\S]*done for E-1077' }, 'Workday accepts every transfer'),
    ],
  },

  'p-snow-dedupe': {
    scenario: sys({
      http: [
        on('GET', INCIDENTS, ok({ result: [] })),
        on('POST', INCIDENTS, answer(201, { result: { number: 'INC0012345', sys_id: 'new1' } })),
        on('PATCH', `${INCIDENTS}/{id}`, ok({ result: { number: 'INC0012001', sys_id: 'open1' } })),
      ],
    }),
    cases: [{ label: 'An incident is already open for the disk', patch: sys({ http: [on('GET', INCIDENTS, ok({ result: [{ sys_id: 'open1', number: 'INC0012001' }] }))] }) }],
    requests: [{ label: 'The disk alert fires', ...alert }, { label: 'A queue depth alert fires', ...post('/alerts', { summary: 'Queue depth high on mq-02', ci: 'mq-02', check: 'depth' }) }],
    runs: [
      run('The first alert creates an incident', alert, { status: 200, bodyHas: 'INC0012345' }),
      run('A repeated alert updates the open incident', alert, { status: 200, bodyHas: 'INC0012001' }, 'An incident is already open for the disk'),
    ],
  },

  'p-snow-paging': {
    scenario: sys({
      db: { tables: { open_incidents: table('number') } },
      http: [{ method: 'GET', path: INCIDENTS, responses: [ok({ result: incidents(1, 50) }, { 'x-total-count': '62' }), ok({ result: incidents(51, 12) }, { 'x-total-count': '62' })] }],
    }),
    cases: [{ label: 'ServiceNow answers 503', patch: sys({ http: [{ method: 'GET', path: INCIDENTS, responses: [answer(503)] }] }) }],
    requests: tick('Copy the open incidents', 'incident-warehouse-sync-flow'),
    runs: [
      run('All 62 incidents are copied in two pages', NIGHT, { logHas: 'rows: 50[\\s\\S]*rows: 12' }),
      run('An unavailable ServiceNow fails the run', NIGHT, fails('HTTP:SERVICE_UNAVAILABLE'), 'ServiceNow answers 503'),
    ],
  },

  'p-snow-rate-limit': {
    scenario: sys({
      db: { tables: { tickets: table('number', incidents(1, 2).map((i) => ({ number: i.number, summary: 'old', state: '1' }))) } },
      objectStore: { Portal_Store: { watermark: '2026-11-13 09:59:00' } },
      http: [on('GET', INCIDENTS, ok({ result: incidents(1, 2) })), on('GET', `${INCIDENTS}/{id}`, ok({ result: incident(1) }))],
    }),
    cases: [{ label: 'ServiceNow answers 429', patch: sys({ http: [on('GET', INCIDENTS, answer(429, { error: { message: 'Rate limit exceeded' } }))] }) }],
    requests: tick('Refresh the ticket list', 'store-portal-sync-flow'),
    runs: [
      run('One query refreshes the changed tickets', NIGHT, { logHas: 'Changed tickets written' }),
      run('A 429 is logged and the run does not fail', NIGHT, { handled: 'HTTP:TOO_MANY_REQUESTS', logHas: 'Rate limit reached' }, 'ServiceNow answers 429'),
    ],
  },

  'p-graph-throttle': {
    scenario: sys({
      db: { tables: { product_sheets: table('id', sheets.map((f) => ({ id: f.id, name: f.name, modified: '2026-11-01T00:00:00Z' }))) } },
      http: [
        on('GET', `${DRIVE}/root/children`, ok({ value: sheets })),
        on('GET', `${DRIVE}/items/{id}`, ok(sheets[0])),
        on('POST', '/v1.0/$batch', ok({ responses: [] })),
      ],
    }),
    cases: [{ label: 'Graph throttles the app', patch: sys({ http: [on('GET', `${DRIVE}/items/{id}`, THROTTLED), on('POST', '/v1.0/$batch', THROTTLED)] }) }],
    requests: tick('Sync the product sheets', 'catalog-sync-flow'),
    runs: [
      run('The sheets are read in one batch', NIGHT, { logHas: 'Catalog sync done' }),
      run('A 429 is handled and the run finishes', NIGHT, { handled: 'HTTP:TOO_MANY_REQUESTS', logHas: 'Catalog sync done' }, 'Graph throttles the app'),
    ],
  },

  'p-graph-dataverse-upsert': {
    scenario: sys({
      http: [
        on('POST', ACCOUNTS, answer(201, { result: 'a new row was added' })),
        on('PATCH', ACCOUNTS, ok({ result: 'the account of the key was written' })),
      ],
    }),
    cases: [{ label: 'Dataverse answers 503', patch: sys({ http: [on('PATCH', ACCOUNTS, answer(503)), on('POST', ACCOUNTS, answer(503))] }) }],
    requests: [{ label: 'The web shop changes an account', ...customer }, { label: 'A new account arrives', ...post('/customers', { accountNumber: 'C-1002', name: 'Dock Bakery', city: 'Leith', phone: '0131 555 0188' }) }],
    runs: [
      run('The change is written by the account number', customer, { status: 200, bodyHas: 'account of the key', logHas: 'Account written' }),
      run('An unavailable Dataverse fails the request', customer, { status: 500, ...fails('HTTP:SERVICE_UNAVAILABLE') }, 'Dataverse answers 503'),
    ],
  },

  'p-graph-upload-session': {
    scenario: sys({
      objectStore: { Scan_Queue: { pending: [{ name: 'DN-88213.pdf' }] } },
      files: { 'DN-88213.pdf': '%PDF-1.7 a multi page delivery note' },
      http: [
        on('PUT', `${DRIVE}/root:/{folder}/{file}/content`, answer(413, { error: { code: 'requestEntityTooLarge' } })),
        on('POST', `${DRIVE}/root:/{folder}/{file}/createUploadSession`, ok({ uploadUrl: 'https://brightmart.sharepoint.com/upload/session-1' })),
        on('PUT', '/upload/session-1', answer(201, { id: 'item-1' })),
      ],
    }),
    cases: [{ label: 'The upload of a part fails', patch: sys({ http: [on('PUT', '/upload/session-1', answer(503))] }) }],
    requests: tick('Upload the pending scans', 'scan-archive-flow'),
    runs: [
      run('A big scan goes through an upload session', NIGHT, { logHas: 'Uploaded DN-88213' }),
      run('A failed part fails the run', NIGHT, fails('HTTP:SERVICE_UNAVAILABLE'), 'The upload of a part fails'),
    ],
  },
}

// ---- The project around the flow ---------------------------------------------------------------------------------------------
// Each task is a small project: the main file (the flows of the entry), global.xml (properties, listener, connector configs and
// a logging sub-flow), common.xml (shared sub-flows), error-handling.xml and config.yaml. The fault is in the place the story
// names; a fault that sits in a step of the flow may have been moved into a sub-flow of common.xml, so the learner has to follow
// the flow-ref.

const MULE = 'src/main/mule/'
const COMMON = `${MULE}common.xml`
const yml = (section, o) => `${section}:\n${Object.entries(o).map(([k, v]) => `  ${k}: "${v}"`).join('\n')}\n`
const ydb = (key, url, driver, user = 'svc_mule') => yml(key, { url, driver, user, password: 'change-me' })
const req = (name, key) => `<http:request-config name="${name}">\n  <http:request-connection protocol="HTTPS" host="\${${key}.host}" port="443"/>\n</http:request-config>`
const dbc = (name, key) => `<db:config name="${name}">\n  <db:generic-connection url="\${${key}.url}" driverClassName="\${${key}.driver}" user="\${${key}.user}" password="\${${key}.password}"/>\n</db:config>`
const awsc = (tag, name) => `<${tag}:config name="${name}">\n  <${tag}:basic-connection accessKey="\${aws.accessKey}" secretKey="\${aws.secretKey}" region="eu-west-1"/>\n</${tag}:config>`
const store = (name) => `<os:object-store name="${name}" persistent="true"/>`
const AWS_YAML = yml('aws', { accessKey: 'change-me', secretKey: 'change-me' })
const REFS = '\n  <flow-ref name="log-with-correlation-id"/>\n  <flow-ref name="start-run"/>'
const SF_URL = 'jdbc:snowflake://brightmart.eu-west-1.snowflakecomputing.com/?db=BRIGHTMART_DW'
const SF_DRIVER = 'net.snowflake.client.jdbc.SnowflakeDriver'
const MS_DRIVER = 'com.microsoft.sqlserver.jdbc.SQLServerDriver'
const WD_HOST = 'wd2-impl-services1.workday.com'
const SNOW = { globals: req('ServiceNow_Config', 'servicenow'), yaml: yml('servicenow', { host: 'brightmart.service-now.com' }) }

// the main file calls the shared sub-flows right after the source of its first flow
const main = (xml) => xml.replace(
  /(<flow\s[^>]*>)(\s*(?:<scheduler>[\s\S]*?<\/scheduler>|<(?:http:listener|sqs:receivemessages)\b[^>]*?(?:\/>|>[\s\S]*?<\/http:listener>)))?/,
  (m, open, source = '') => open + source + REFS,
)

// a step of the flow that moves into a sub-flow of common.xml
const lift = (name, re) => ({
  map: (xml) => xml.replace(re, `<flow-ref name="${name}"/>`),
  sub: (xml) => `<sub-flow name="${name}">\n  ${xml.match(re)[0]}\n</sub-flow>`,
})

function project(app, { globals = '', common = '', yaml = '' }) {
  return {
    [`${MULE}global.xml`]: wrapMule(`<configuration-properties file="config.yaml"/>
<configuration defaultErrorHandler-ref="Global_Error_Handler"/>

<http:listener-config name="HTTP_Listener_config">
  <http:listener-connection host="\${http.host}" port="\${http.port}"/>
</http:listener-config>

${globals}

<sub-flow name="log-with-correlation-id">
  <logger level="INFO" message="#['[' ++ correlationId ++ '] ' ++ flow.name]"/>
</sub-flow>`),
    [COMMON]: wrapMule(`<sub-flow name="start-run">
  <set-variable variableName="runId" value="#[uuid()]"/>
  <set-variable variableName="startedAt" value="#[now()]"/>
</sub-flow>

<sub-flow name="audit-run">
  <logger level="INFO" message="#['Run ' ++ vars.runId ++ ' of ${app} ended']"/>
</sub-flow>${common ? `\n\n${common}` : ''}`),
    [`${MULE}error-handling.xml`]: wrapMule(`<error-handler name="Global_Error_Handler">
  <on-error-propagate enableNotifications="true" logException="true" type="ANY">
    <logger level="ERROR" message="#['Unhandled ' ++ error.errorType.identifier ++ ' in ' ++ flow.name]"/>
  </on-error-propagate>
</error-handler>`),
    'src/main/resources/config.yaml': `http:\n  host: "0.0.0.0"\n  port: "8081"\n${yaml}`,
  }
}

const LAYOUT = 'The project has a main file, a global file with the properties and the connector configurations, a common file with shared sub-flows, an error handling file and config.yaml in the resources folder.'
const KEEP = [
  { label: 'global.xml still loads config.yaml with configuration-properties', in: 'global.xml', has: '<configuration-properties[^>]*config\\.yaml' },
  { label: 'The main flow still calls the shared sub-flow log-with-correlation-id', has: '<flow-ref name="log-with-correlation-id"' },
  { label: 'config.yaml still sets the HTTP port', in: 'config.yaml', has: 'port:' },
]
const cron2 = { label: 'The schedule still starts the run at 02:00', has: 'cron expression="0 0 2 \\* \\* \\?"' }

const PROJ = {
  'p-snowflake-copy': {
    globals: dbc('Snowflake_Config', 'snowflake'),
    yaml: ydb('snowflake', SF_URL, SF_DRIVER, 'MULE_ETL'),
    lift: lift('copy-pos-stage', /<db:execute-script[\s\S]*?<\/db:execute-script>/),
    checks: [cron2, { label: 'A failed COPY is still logged and fails the run', has: '<on-error-propagate[^>]*> <logger level="ERROR"' }],
  },
  'p-snowflake-merge': {
    globals: `${dbc('Snowflake_Config', 'snowflake')}\n\n${req('CRM_Config', 'crm')}`,
    yaml: ydb('snowflake', SF_URL, SF_DRIVER, 'MULE_ETL') + yml('crm', { host: 'crm.brightmart.example' }),
    lift: lift('merge-customers', /<db:execute-script config-ref="Snowflake_Config">\s*<db:sql>MERGE[\s\S]*?<\/db:execute-script>/),
    checks: [{ label: 'The staging table is still emptied before each load', has: 'TRUNCATE TABLE[^<]*CUSTOMER_CHANGES' }],
  },
  'p-aws-s3-denied': {
    globals: `${awsc('s3', 'S3_Config')}\n\n${req('Invoice_API_Config', 'invoices')}`,
    yaml: AWS_YAML + yml('invoices', { host: 'invoices.brightmart.example' }),
    lift: lift('archive-invoice-pdf', /<s3:put-object[^>]*\/>/),
    checks: [{ label: 'The flow still reads the closed invoices and their PDF before it archives them', has: 'path="/invoices/closed".*/pdf' }],
  },
  'p-aws-sqs-visibility': {
    globals: `${awsc('sqs', 'SQS_Config')}\n\n${req('Payments_Config', 'payments')}\n\n<os:object-store name="Refund_Store" persistent="true" entryTtl="7" entryTtlUnit="DAYS"/>`,
    yaml: AWS_YAML + yml('payments', { host: 'payments.brightmart.example' }),
    checks: [
      { label: 'The listener still has 4 consumers', has: 'numberOfConsumers="4"' },
      { label: 'The refund call keeps its long timeout', has: 'responseTimeout="120000"' },
      { label: 'A failed refund is not swallowed by an error handler for every error', not: 'on-error-continue[^>]*type="ANY"' },
    ],
  },
  'p-aws-sns-filter': {
    globals: awsc('sns', 'SNS_Config'),
    yaml: AWS_YAML,
    lift: lift('publish-price-change', /<sns:publish[\s\S]*?"\/>/),
    checks: [
      { label: 'The price change still goes to the topic brightmart-price-changes', has: 'topicArn="[^"]*brightmart-price-changes"' },
      { label: 'The flow still takes the price change on /price-changes', has: 'path="/price-changes"' },
    ],
  },
  'p-shopify-hmac': {
    globals: req('ERP_Config', 'erp'),
    yaml: yml('shopify', { webhookSecret: 'change-me' }) + yml('erp', { host: 'erp.brightmart.example' }),
    lift: lift('compute-expected-signature', /<ee:transform>[\s\S]*?<\/ee:transform>/),
    checks: [
      { label: 'The signing secret still comes from the property shopify.webhookSecret', has: "p\\('shopify\\.webhookSecret'\\)" },
      { label: 'A right signature still goes to the ERP', has: '<http:request[^>]*path="/orders"' },
      { label: 'config.yaml still holds the webhook secret', in: 'config.yaml', has: 'webhookSecret' },
    ],
  },
  'p-shopify-cost': {
    globals: `${req('Shopify_Config', 'shopify')}\n\n${dbc('Warehouse_DB', 'warehouse')}`,
    yaml: yml('shopify', { host: 'brightmart.myshopify.com' }) + ydb('warehouse', 'jdbc:sqlserver://wh.brightmart.example;databaseName=orders', MS_DRIVER),
    checks: [cron2],
  },
  'p-shopify-oversell': {
    globals: dbc('Stock_DB', 'stock'),
    yaml: ydb('stock', 'jdbc:sqlserver://stock.brightmart.example;databaseName=stock', MS_DRIVER),
    checks: [{ label: 'The webhook is still received on /webhooks/inventory', has: 'path="/webhooks/inventory"' }],
  },
  'p-wd-raas-paging': {
    globals: `${req('Workday_Config', 'workday')}\n\n${dbc('Directory_DB', 'directory')}`,
    yaml: yml('workday', { host: WD_HOST }) + ydb('directory', 'jdbc:sqlserver://dir.brightmart.example;databaseName=directory', MS_DRIVER),
    checks: [cron2, { label: 'The report is still asked for as JSON', has: "format:\\s*'json'" }],
  },
  'p-wd-effective-date': {
    globals: `${req('Workday_Config', 'workday')}\n\n${req('Access_API', 'access')}\n\n${store('Access_Store')}`,
    yaml: yml('workday', { host: WD_HOST }) + yml('access', { host: 'access.brightmart.example' }),
    checks: [{ label: 'The watermark is still stored after a good run', has: '<os:store key="watermark"' }],
  },
  'p-wd-soap-fault': {
    globals: `<wsc:config name="Workday_HR_Config">\n  <wsc:connection wsdlLocation="\${workday.wsdl}" service="Human_Resources" port="Human_ResourcesPort" address="\${workday.hrAddress}"/>\n</wsc:config>\n\n${store('Job_Queue')}`,
    yaml: yml('workday', { wsdl: `https://${WD_HOST}/ccx/service/brightmart/Human_Resources/v41.0?wsdl`, hrAddress: `https://${WD_HOST}/ccx/service/brightmart/Human_Resources/v41.0` }),
  },
  'p-snow-dedupe': SNOW,
  'p-snow-paging': {
    globals: `${SNOW.globals}\n\n${dbc('Warehouse_DB', 'warehouse')}`,
    yaml: SNOW.yaml + ydb('warehouse', 'jdbc:sqlserver://wh.brightmart.example;databaseName=itsm', MS_DRIVER),
  },
  'p-snow-rate-limit': {
    globals: `${SNOW.globals}\n\n${dbc('Portal_DB', 'portal')}\n\n${store('Portal_Store')}`,
    yaml: SNOW.yaml + ydb('portal', 'jdbc:sqlserver://portal.brightmart.example;databaseName=portal', MS_DRIVER),
  },
  'p-graph-throttle': {
    globals: `${req('Graph_Config', 'graph')}\n\n${dbc('Catalog_DB', 'catalog')}`,
    yaml: yml('graph', { host: 'graph.microsoft.com', driveId: 'b!brightmart-catalog' }) + ydb('catalog', 'jdbc:sqlserver://cat.brightmart.example;databaseName=catalog', MS_DRIVER),
  },
  'p-graph-dataverse-upsert': {
    globals: req('Dataverse_Config', 'dataverse'),
    yaml: yml('dataverse', { host: 'brightmart.crm4.dynamics.com' }),
  },
  'p-graph-upload-session': {
    globals: `${req('Graph_Config', 'graph')}\n\n<file:config name="Scans_Config">\n  <file:connection workingDir="\${scans.dir}"/>\n</file:config>\n\n${store('Scan_Queue')}`,
    yaml: yml('graph', { host: 'graph.microsoft.com', driveId: 'b!brightmart-scans' }) + yml('sp', { folder: 'Delivery notes' }) + yml('scans', { dir: 'D:/scans/pending' }),
  },
}

function asProject(cfg, p) {
  const l = p.lift
  const build = (xml) => project(cfg.app, { globals: p.globals, yaml: p.yaml, common: l ? l.sub(xml) : '' })
  const out = {
    ...cfg,
    how: cfg.how.replace(/Open the (page )?flow in Configuration XML/, 'Look through the files of the project in Configuration XML'),
    brief: `${cfg.brief}\n\n${LAYOUT}`,
    xml: main(l ? l.map(cfg.xml) : cfg.xml),
    fixed: main(l ? l.map(cfg.fixed) : cfg.fixed),
    files: build(cfg.xml),
    checks: [...cfg.checks, ...(p.checks ?? []), ...KEEP],
  }
  if (l) out.fixedFiles = { [COMMON]: build(cfg.fixed)[COMMON] }
  return out
}

export const FIX = Object.fromEntries(Object.entries(RAW).map(([id, cfg]) => [id, asProject({ ...cfg, ...SIM[id] }, PROJ[id])]))
