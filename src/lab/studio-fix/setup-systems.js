// Studio tasks of a group of labs. See studio-fix.js for the shape of an entry.
// Build tasks of the setup labs for HR, ITSM, CRM and cloud systems. p-b2b-setup (Partner Manager configuration only) and
// p-splunk-setup (a log4j2 file and Splunk settings) have no flow that the learner builds, so they have no entry.
export const FIX = {
  'p-wd-setup': {
    after: 'Read the request',
    app: 'brightmart-wd-worker-feed',
    how: 'Open Anypoint Studio from the console menu under Lab tools and open the project brightmart-wd-worker-feed. The Task tab has the request of HR systems and lists what the flow of the team has. Build the feed on the canvas or in Configuration XML, with the connector configuration it needs for Workday. Each line ticks when your project has that component. Press Show the model answer if you are stuck.',
    brief: [
      'HR systems want every active worker of Workday in the identity hub: first in full, then every 15 minutes the changes.',
      'Build the flow `worker-feed-flow` of the app:',
      'Run it on a scheduler every 15 minutes. Keep the time of the last run as a watermark in the Object Store, and read it back at the start.',
      'Call the custom report `INT_Worker_Feed` over RaaS with the prompts `Updated_From` and `Updated_To`, as JSON, with the credentials of the integration system user in secure properties.',
      'Map each worker to `Employee_ID`, `Worker`, `Email` and `Location`. A worker without a work email is rejected, not sent empty: write it to the rejected list in the Object Store and log a warning. Every other worker goes on to the hub.',
      'Save the new watermark after the run. A failure of the run is logged and raised, so the alert of the team fires.',
    ].join('\n\n'),
    xml: `<http:request-config name="Workday_RaaS_Config">
  <http:request-connection host="\${workday.host}" protocol="HTTPS" port="443">
    <http:authentication>
      <http:basic-authentication username="\${workday.username}@\${workday.tenant}" password="\${secure::workday.password}" />
    </http:authentication>
  </http:request-connection>
</http:request-config>
<http:request-config name="Identity_Hub_Config">
  <http:request-connection host="\${hub.host}" protocol="HTTPS" port="443" />
</http:request-config>

<flow name="worker-feed-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES" /></scheduling-strategy></scheduler>
  <os:retrieve key="watermark" target="since">
    <os:default-value>#["1970-01-01T00:00:00Z"]</os:default-value>
  </os:retrieve>
  <set-variable variableName="runStart" value="#[now()]" />
  <http:request config-ref="Workday_RaaS_Config" method="GET" path="/ccx/service/customreport2/\${workday.tenant}/\${raas.owner}/\${raas.report}">
    <http:query-params>#[{ format: 'json', Updated_From: vars.since, Updated_To: vars.runStart }]</http:query-params>
  </http:request>
  <ee:transform doc:name="Report rows to workers">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
(payload.Report_Entry default []) map (w) -> {
  employeeId: w.Employee_ID,
  name: w.Worker,
  email: w.Email default "",
  location: w.Location
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <foreach>
    <choice>
      <when expression="#[isEmpty(payload.email)]">
        <logger level="WARN" message="#['Worker ' ++ payload.employeeId ++ ' has no Email, rejected']" />
        <os:store key="#['rejected-' ++ payload.employeeId]"><os:value>#[payload]</os:value></os:store>
      </when>
      <otherwise>
        <http:request config-ref="Identity_Hub_Config" method="PUT" path="/workers/{id}">
          <http:uri-params>#[{ id: payload.employeeId }]</http:uri-params>
        </http:request>
      </otherwise>
    </choice>
  </foreach>
  <os:store key="watermark"><os:value>#[vars.runStart]</os:value></os:store>
  <logger level="INFO" message="Worker feed finished" />
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Worker feed failed: ' ++ error.description]" />
    </on-error-propagate>
  </error-handler>
</flow>`,
  },

  'p-snow-setup': {
    after: 'Read the request',
    app: 'brightmart-wms-incident-bridge',
    how: 'Open Anypoint Studio from the console menu under Lab tools and open the project brightmart-wms-incident-bridge. The Task tab has the request of warehouse operations and lists what the flow of the team has. Build the bridge on the canvas or in Configuration XML, with the ServiceNow connection it needs. Each line ticks when your project has that component. Press Show the model answer if you are stuck.',
    brief: [
      'The alerts of warehouse monitoring must open incidents in ServiceNow instead of mails to a shared mailbox.',
      'Build the flow `post-alert-flow`: an HTTP listener `POST /alerts` that takes the alert as JSON.',
      'An alert without a key or a summary is rejected with 400 and a log line. It never becomes an empty ticket.',
      'Look for an open incident with the same `correlation_id` through the Table API. If there is one, add a work note to it. If not, create a new incident in the assignment group `Warehouse Systems`.',
      'The integration user and its secret come from properties, the secret as a secure property. Any error from ServiceNow is logged and answers 502, so the error count alert of the on call team fires.',
    ].join('\n\n'),
    xml: `<http:listener-config name="Alerts_Listener">
  <http:listener-connection host="0.0.0.0" port="\${http.port}" />
</http:listener-config>
<http:request-config name="ServiceNow_Config">
  <http:request-connection host="\${snow.instance}" protocol="HTTPS" port="443">
    <http:authentication>
      <http:basic-authentication username="\${snow.username}" password="\${secure::snow.password}" />
    </http:authentication>
  </http:request-connection>
</http:request-config>

<flow name="post-alert-flow">
  <http:listener config-ref="Alerts_Listener" path="/alerts" allowedMethods="POST" />
  <choice>
    <when expression="#[isEmpty(payload.key) or isEmpty(payload.summary)]">
      <logger level="WARN" message="Alert rejected: key and summary are required" />
      <ee:transform>
        <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ error: "key and summary are required" }]]></ee:set-payload></ee:message>
        <ee:variables><ee:set-variable variableName="httpStatus">400</ee:set-variable></ee:variables>
      </ee:transform>
    </when>
    <otherwise>
      <set-variable variableName="alert" value="#[payload]" />
      <http:request config-ref="ServiceNow_Config" method="GET" path="/api/now/table/incident" target="open">
        <http:query-params>#[{ sysparm_query: 'active=true^correlation_id=' ++ vars.alert.key, sysparm_limit: 1 }]</http:query-params>
      </http:request>
      <choice>
        <when expression="#[sizeOf(vars.open.result default []) > 0]">
          <http:request config-ref="ServiceNow_Config" method="PATCH" path="/api/now/table/incident/{id}">
            <http:body>#[output application/json --- { work_notes: vars.alert.summary }]</http:body>
            <http:uri-params>#[{ id: vars.open.result[0].sys_id }]</http:uri-params>
          </http:request>
        </when>
        <otherwise>
          <http:request config-ref="ServiceNow_Config" method="POST" path="/api/now/table/incident">
            <http:body><![CDATA[#[output application/json --- {
  short_description: vars.alert.summary,
  correlation_id: vars.alert.key,
  assignment_group: p('snow.assignmentGroup')
}]]]></http:body>
          </http:request>
        </otherwise>
      </choice>
    </otherwise>
  </choice>
  <error-handler>
    <on-error-continue type="HTTP:CONNECTIVITY, HTTP:UNAUTHORIZED, HTTP:FORBIDDEN, HTTP:TOO_MANY_REQUESTS">
      <logger level="ERROR" message="#['ServiceNow call failed: ' ++ error.description]" />
      <set-variable variableName="httpStatus" value="502" />
    </on-error-continue>
  </error-handler>
</flow>`,
  },

  'p-snowflake-setup': {
    after: 'Read the request',
    app: 'wms-stock-dw-loader',
    how: 'Open Anypoint Studio from the console menu under Lab tools and open the project wms-stock-dw-loader. The Task tab has the request of supply chain and lists what the flow of the team has. Build the load on the canvas or in Configuration XML, with the Snowflake connection it needs. Each line ticks when your project has that component. Press Show the model answer if you are stuck.',
    brief: [
      'Supply chain wants the stock of the two distribution centres in Snowflake every 15 minutes, for the replenishment dashboards.',
      'Build the flow `stock-snapshot-flow`: a scheduler every 15 minutes reads the stock of the WMS and writes it as a CSV snapshot with the columns SKU, WAREHOUSE_CODE, QTY and SNAPSHOT_AT.',
      'PUT the CSV to the internal stage `STOCK_STAGE`, then run COPY INTO `STOCK_LEVELS` from the stage. The connection uses the service user with its private key, which is a secure property.',
      'A file with a bad row is not lost: the rows that load stay loaded, the rejected rows are kept for VALIDATE, and the run is logged as an error and raised so the alert fires.',
      'Log the number of rows loaded after each run.',
    ].join('\n\n'),
    xml: `<db:config name="Snowflake_Config">
  <db:generic-connection url="jdbc:snowflake://\${snowflake.account}.snowflakecomputing.com/?warehouse=\${snowflake.warehouse}&amp;db=\${snowflake.database}&amp;schema=\${snowflake.schema}&amp;role=\${snowflake.role}"
      driverClassName="net.snowflake.client.jdbc.SnowflakeDriver" user="\${snowflake.user}">
    <db:connection-properties>
      <db:connection-property key="private_key_base64" value="\${secure::snowflake.privateKey}" />
    </db:connection-properties>
  </db:generic-connection>
</db:config>
<http:request-config name="WMS_Config">
  <http:request-connection host="\${wms.host}" protocol="HTTPS" port="443" />
</http:request-config>

<flow name="stock-snapshot-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES" /></scheduling-strategy></scheduler>
  <http:request config-ref="WMS_Config" method="GET" path="/stock-levels" />
  <ee:transform doc:name="Stock to CSV snapshot">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/csv header=true
---
payload.levels map (l) -> {
  SKU: l.sku,
  WAREHOUSE_CODE: l.site,
  QTY: l.onHand as Number,
  SNAPSHOT_AT: now() as String { format: "yyyy-MM-dd HH:mm:ss" }
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <set-variable variableName="fileName" value="#['stock-' ++ (now() as Number) ++ '.csv']" />
  <db:execute-script config-ref="Snowflake_Config" doc:name="PUT to stage">
    <db:sql>PUT file:///tmp/#[vars.fileName] @\${snowflake.database}.\${snowflake.schema}.STOCK_STAGE AUTO_COMPRESS = TRUE</db:sql>
  </db:execute-script>
  <db:select config-ref="Snowflake_Config" doc:name="COPY INTO">
    <db:sql>COPY INTO STOCK_LEVELS FROM @STOCK_STAGE ON_ERROR = CONTINUE</db:sql>
  </db:select>
  <logger level="INFO" message="#['Stock snapshot loaded: ' ++ (payload[0].rows_loaded default 0) ++ ' rows']" />
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Stock load failed: ' ++ error.description]" />
    </on-error-propagate>
  </error-handler>
</flow>`,
  },

  'p-aws-setup': {
    after: 'Read the request',
    app: 'brightmart-pod-aws-bridge',
    how: 'Open Anypoint Studio from the console menu under Lab tools and open the project brightmart-pod-aws-bridge. The Task tab has the request of the logistics platform team and lists what the flows of the team have. Build the bridge on the canvas or in Configuration XML, with the S3 and SQS configurations it needs. Each line ticks when your project has that component. Press Show the model answer if you are stuck.',
    brief: [
      'The carrier Swiftline Freight posts a proof of delivery (POD) for every parcel. The bridge stores each POD in S3 and puts an event on SQS, and a listener in the same app marks the order delivered.',
      'Build two flows. `pod-receive-flow`: an HTTP listener `POST /pod` reads the shipment number from the body, writes the document to the bucket under `pod/` with the date and the shipment number in the key, then sends a `PodReceived` event to the queue. It answers 201.',
      '`pod-delivered-flow`: a listener on the queue. It marks the order delivered in the order system, and only then removes the message. A message that cannot be read as a `PodReceived` event is not removed: the redrive policy of the queue moves it to the dead-letter queue after 3 receives.',
      'The access key and the secret are properties, the secret a secure property. Failures are logged as errors.',
    ].join('\n\n'),
    xml: `<http:listener-config name="Pod_Listener">
  <http:listener-connection host="0.0.0.0" port="\${http.port}" />
</http:listener-config>
<s3:config name="S3_Config">
  <s3:connection accessKey="\${aws.accessKeyId}" secretKey="\${secure::aws.secretAccessKey}" region="\${aws.region}" />
</s3:config>
<sqs:config name="SQS_Config">
  <sqs:basic-connection accessKey="\${aws.accessKeyId}" secretKey="\${secure::aws.secretAccessKey}" region="\${aws.region}" />
</sqs:config>
<http:request-config name="Order_System_Config">
  <http:request-connection host="\${orders.host}" protocol="HTTPS" port="443" />
</http:request-config>

<flow name="pod-receive-flow">
  <http:listener config-ref="Pod_Listener" path="/pod" allowedMethods="POST" />
  <set-variable variableName="shipment" value="#[payload.shipment]" />
  <s3:put-object config-ref="S3_Config" bucketName="\${s3.bucket}" key="#['pod/' ++ (now() as String { format: 'yyyy/MM/dd' }) ++ '/' ++ vars.shipment ++ '.json']"
      serverSideEncryption="aws:kms" />
  <ee:transform doc:name="Event">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ "type": "PodReceived", "shipment": vars.shipment, "at": now() }]]></ee:set-payload></ee:message>
  </ee:transform>
  <sqs:send-message config-ref="SQS_Config" queueUrl="\${sqs.queueUrl}" />
  <logger level="INFO" message="#['POD stored for ' ++ vars.shipment]" />
  <ee:transform>
    <ee:message><ee:set-payload>#[output application/json --- { status: "stored", shipment: vars.shipment }]</ee:set-payload></ee:message>
    <ee:variables><ee:set-variable variableName="httpStatus">201</ee:set-variable></ee:variables>
  </ee:transform>
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['POD failed: ' ++ error.description]" />
    </on-error-propagate>
  </error-handler>
</flow>

<flow name="pod-delivered-flow">
  <sqs:receive-messages config-ref="SQS_Config" queueUrl="\${sqs.queueUrl}" visibilityTimeout="60" numberOfMessages="5" preserveMessageAttributes="true" />
  <set-variable variableName="receiptHandle" value="#[attributes.receiptHandle]" />
  <ee:transform doc:name="Read the event">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/json
output application/json
---
if (payload.type == "PodReceived") payload else fail("Not a PodReceived event")]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request config-ref="Order_System_Config" method="PUT" path="/orders/{shipment}/delivered">
    <http:uri-params>#[{ shipment: payload.shipment }]</http:uri-params>
  </http:request>
  <sqs:delete-message config-ref="SQS_Config" queueUrl="\${sqs.queueUrl}" receiptHandle="#[vars.receiptHandle]" />
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Event left on the queue: ' ++ error.description]" />
    </on-error-propagate>
  </error-handler>
</flow>`,
  },

  'p-graph-setup': {
    after: 'Read the request',
    app: 'brightmart-d365-customer-bridge',
    how: 'Open Anypoint Studio from the console menu under Lab tools and open the project brightmart-d365-customer-bridge. The Task tab has the request of the CRM team and lists what the flows of the team have. Build the bridge on the canvas or in Configuration XML, with the connector configurations for Dataverse and SharePoint. Each line ticks when your project has that component. Press Show the model answer if you are stuck.',
    brief: [
      'The CRM team wants the customers of the web shop in Dynamics 365 and their signed contracts in SharePoint.',
      'Build two flows. `customer-upsert-flow`: an HTTP listener `POST /customers`. Write the account to Dataverse with a PATCH on the alternate key `accountnumber`, so a second send of the same customer changes nothing. An account number longer than 20 characters is rejected with 400, kept in the Object Store, and logged.',
      '`contract-upload-flow`: `POST /customers/{accountNumber}/contract` files the contract in the library `Contracts` of the site `Sales` through Microsoft Graph.',
      'Both calls use a token of the client credentials grant, one for each resource (Dataverse and Graph). The client id comes from a property, the secret from a secure property.',
    ].join('\n\n'),
    xml: `<http:listener-config name="Bridge_Listener">
  <http:listener-connection host="0.0.0.0" port="\${http.port}" />
</http:listener-config>
<http:request-config name="Dataverse_Config">
  <http:request-connection host="\${dataverse.host}" protocol="HTTPS" port="443">
    <http:authentication>
      <oauth-client-credentials-grant tokenUrl="https://login.microsoftonline.com/\${azure.tenantId}/oauth2/v2.0/token"
          clientId="\${azure.clientId}" clientSecret="\${secure::azure.clientSecret}" scopes="\${dataverse.url}/.default" />
    </http:authentication>
  </http:request-connection>
</http:request-config>
<http:request-config name="Graph_Config">
  <http:request-connection host="graph.microsoft.com" protocol="HTTPS" port="443">
    <http:authentication>
      <oauth-client-credentials-grant tokenUrl="https://login.microsoftonline.com/\${azure.tenantId}/oauth2/v2.0/token"
          clientId="\${azure.clientId}" clientSecret="\${secure::azure.clientSecret}" scopes="https://graph.microsoft.com/.default" />
    </http:authentication>
  </http:request-connection>
</http:request-config>

<flow name="customer-upsert-flow">
  <http:listener config-ref="Bridge_Listener" path="/customers" allowedMethods="POST" />
  <set-variable variableName="customer" value="#[payload]" />
  <choice>
    <when expression="#[sizeOf(vars.customer.accountNumber default '') > 20]">
      <logger level="WARN" message="#['Account number too long: ' ++ vars.customer.accountNumber]" />
      <os:store key="#['rejected-' ++ vars.customer.accountNumber]"><os:value>#[vars.customer]</os:value></os:store>
      <set-variable variableName="httpStatus" value="400" />
    </when>
    <otherwise>
      <ee:transform doc:name="Customer to account">
        <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ name: payload.name, address1_city: payload.city, accountnumber: payload.accountNumber }]]></ee:set-payload></ee:message>
      </ee:transform>
      <http:request config-ref="Dataverse_Config" method="PATCH" path="#['/api/data/v9.2/accounts(accountnumber=%27' ++ vars.customer.accountNumber ++ '%27)']" />
      <logger level="INFO" message="#['Account upserted: ' ++ vars.customer.accountNumber]" />
    </otherwise>
  </choice>
  <error-handler>
    <on-error-continue type="HTTP:BAD_REQUEST">
      <os:store key="#['rejected-' ++ vars.customer.accountNumber]"><os:value>#[vars.customer]</os:value></os:store>
      <set-variable variableName="httpStatus" value="400" />
    </on-error-continue>
  </error-handler>
</flow>

<flow name="contract-upload-flow">
  <http:listener config-ref="Bridge_Listener" path="/customers/{accountNumber}/contract" allowedMethods="POST" />
  <set-variable variableName="file" value="#[payload.file]" />
  <http:request config-ref="Graph_Config" method="PUT" path="#['/v1.0/sites/' ++ p('sharepoint.siteId') ++ '/drives/' ++ p('sharepoint.driveId') ++ '/root:/' ++ attributes.uriParams.accountNumber ++ '/' ++ vars.file ++ ':/content']" />
  <logger level="INFO" message="#['Contract filed: ' ++ vars.file]" />
</flow>`,
  },

  'p-shopify-setup': {
    after: 'Read the request',
    app: 'brightmart-shp-order-bridge',
    how: 'Open Anypoint Studio from the console menu under Lab tools and open the project brightmart-shp-order-bridge. The Task tab has the request of the ecommerce team and lists what the flows of the team have. Build the bridge on the canvas or in Configuration XML, with the listener for the webhook and the connections it needs. Each line ticks when your project has that component. Press Show the model answer if you are stuck.',
    brief: [
      'Each web order of the Shopify store must reach the Brightmart order API within a minute.',
      'Build two flows. `shopify-orders-webhook`: an HTTP listener `POST /webhooks/shopify/orders-create`. Check the signature first: the HMAC SHA256 of the raw body with the API secret key, in base64, must equal the header `X-Shopify-Hmac-Sha256`. A forged webhook gets 401 and nothing goes on the queue.',
      'For a valid webhook put the order on the queue `shopify-orders` and answer 200 at once. Shopify waits only 5 seconds, so the order API is never called in this flow.',
      '`shopify-health-flow`: `GET /health` runs a GraphQL query `{ shop { name } }` against the Admin API with the access token and answers UP with the shop name.',
      'The access token and the API secret are secure properties.',
    ].join('\n\n'),
    xml: `<http:listener-config name="Bridge_Listener">
  <http:listener-connection host="0.0.0.0" port="\${http.port}" />
</http:listener-config>
<http:request-config name="Shopify_Admin_Config">
  <http:request-connection host="\${shopify.shop}" protocol="HTTPS" port="443" />
</http:request-config>
<anypoint-mq:config name="MQ_Config">
  <anypoint-mq:connection url="\${mq.url}" clientId="\${mq.clientId}" clientSecret="\${secure::mq.clientSecret}" />
</anypoint-mq:config>

<flow name="shopify-orders-webhook">
  <http:listener config-ref="Bridge_Listener" path="/webhooks/shopify/orders-create" allowedMethods="POST" />
  <set-variable variableName="signature" value="#[attributes.headers['x-shopify-hmac-sha256']]" />
  <set-variable variableName="expected" value="#[import dw::Crypto --- toBase64(dw::Crypto::HMACBinary(p('secure::shopify.apiSecret') as Binary, payload as Binary, 'HmacSHA256'))]" />
  <choice>
    <when expression="#[vars.signature != vars.expected]">
      <logger level="WARN" message="Webhook refused: the signature does not match" />
      <ee:transform>
        <ee:message><ee:set-payload>#[output application/json --- { error: "invalid signature" }]</ee:set-payload></ee:message>
        <ee:variables><ee:set-variable variableName="httpStatus">401</ee:set-variable></ee:variables>
      </ee:transform>
    </when>
    <otherwise>
      <ee:transform doc:name="Order message">
        <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ order: payload.name, id: payload.id, total: payload.total_price, lines: payload.line_items map { sku: $.sku, qty: $.quantity } }]]></ee:set-payload></ee:message>
      </ee:transform>
      <anypoint-mq:publish config-ref="MQ_Config" destination="shopify-orders" />
      <logger level="INFO" message="Order queued" />
    </otherwise>
  </choice>
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Webhook failed: ' ++ error.description]" />
    </on-error-propagate>
  </error-handler>
</flow>

<flow name="shopify-health-flow">
  <http:listener config-ref="Bridge_Listener" path="/health" allowedMethods="GET" />
  <http:request config-ref="Shopify_Admin_Config" method="POST" path="/admin/api/\${shopify.apiVersion}/graphql.json">
    <http:body>#[output application/json --- { query: "{ shop { name } }" }]</http:body>
    <http:headers>#[{ 'X-Shopify-Access-Token': p('secure::shopify.accessToken') }]</http:headers>
  </http:request>
  <ee:transform>
    <ee:message><ee:set-payload>#[output application/json --- { status: "UP", shop: payload.data.shop.name }]</ee:set-payload></ee:message>
  </ee:transform>
</flow>`,
  },
}
