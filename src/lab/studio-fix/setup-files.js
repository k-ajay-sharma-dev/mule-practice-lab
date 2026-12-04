// Studio tasks of a group of labs. See studio-fix.js for the shape of an entry.
// Build tasks of the setup labs for files, Azure storage, Key Vault, mail and the two databases: the project is empty and `xml`
// is the model answer, the flow the team wrote.

const how = (app, extra) => `Open Anypoint Studio from the console menu under Lab tools and open the project ${app}. The Task tab holds the request of the team and a line for each component of the flow. ${extra} Each line ticks when your project has that component. If you are stuck, Show the model answer.`

export const FIX = {
  'p-setup-sftp': {
    after: 'Read the request',
    app: 'brightline-stock-intake',
    how: how('brightline-stock-intake', 'Build the flow on the canvas or in Configuration XML, with the connector configuration it needs.'),
    brief: 'Brightline Supply uploads a stock file to the SFTP server whenever its stock changes. The first line of each file is the header `sku,warehouse,available`.\n\nBuild the flow that picks the files up from the `in` folder, but only whole files: the link of Brightline is slow, so the listener checks the size twice before it reads. Each line becomes a stock row with a whole number for available. A picked up file is moved to `archive`.\n\nA file that does not parse, for example a line with `many` in the available column, must not stop the flow and must not be lost: move it to `error`, so Brightline can see it, and log the file name and the reason.\n\nHost, user, folders and the key come from properties, and the key is a secure property.',
    xml: `<sftp:config name="Brightline_SFTP">
  <sftp:connection host="\${sftp.host}" port="\${sftp.port}" username="\${sftp.user}"
      identityFile="\${secure::sftp.identityFile}" knownHostsFile="\${sftp.knownHosts}" />
</sftp:config>

<flow name="stock-listener-flow">
  <sftp:listener config-ref="Brightline_SFTP" directory="\${sftp.inDir}" moveToDirectory="\${sftp.moveToDirectory}"
      timeBetweenSizeCheck="\${sftp.timeBetweenSizeCheck}" timeBetweenSizeCheckUnit="SECONDS">
    <scheduling-strategy><fixed-frequency frequency="60000" /></scheduling-strategy>
    <sftp:matcher filenamePattern="*.csv" />
  </sftp:listener>
  <set-variable variableName="fileName" value="#[attributes.fileName]" />
  <ee:transform doc:name="CSV to stock rows">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/csv
output application/json
---
payload map (line) -> {
  sku: line.sku,
  warehouse: line.warehouse,
  available: line.available as Number {format: "#"}
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <logger level="INFO" message="#['Loaded $(sizeOf(payload)) stock lines from $(vars.fileName)']" />
  <error-handler>
    <on-error-continue type="EXPRESSION, CSV:PARSE">
      <logger level="WARN" message="#['Bad file $(vars.fileName): $(error.description)']" />
      <sftp:move config-ref="Brightline_SFTP" sourcePath="\${sftp.moveToDirectory}/#[vars.fileName]"
          targetDirectory="\${sftp.errorDir}" overwrite="true" />
    </on-error-continue>
  </error-handler>
</flow>`,
  },

  'p-setup-ftp': {
    after: 'Read the request',
    app: 'pos-export-intake',
    how: how('pos-export-intake', 'Build the flow on the canvas or in Configuration XML. Think about what an FTP connection needs to work from the cloud, and which transfer mode a zip file needs.'),
    brief: 'The tills of 40 stores send their sales to the old POS server over plain FTP. It writes one zip per store and night into the `outbox` folder.\n\nBuild the flow that polls the outbox every 5 minutes, reads each zip, extracts the receipts and logs how many it found. A zip that was handled goes to `done`. Connect in a way that works from CloudHub through a firewall, and transfer the files byte for byte.\n\nA zip that does not open (`COMPRESSION:INVALID_ARCHIVE`) must not stop the flow: log a warning with the file name and move the zip to `error`.\n\nHost, user and folders come from properties, and the password is a secure property.',
    xml: `<ftp:config name="POS_FTP">
  <ftp:connection host="\${ftp.host}" port="\${ftp.port}" username="\${ftp.user}"
      password="\${secure::ftp.password}" passive="\${ftp.passive}" transferMode="\${ftp.transferMode}" />
</ftp:config>

<flow name="pos-export-flow">
  <ftp:listener config-ref="POS_FTP" directory="\${ftp.inDir}" moveToDirectory="\${ftp.doneDir}">
    <scheduling-strategy><fixed-frequency frequency="300000" /></scheduling-strategy>
    <ftp:matcher filenamePattern="*.zip" />
  </ftp:listener>
  <set-variable variableName="zipName" value="#[attributes.fileName]" />
  <compression:extract>
    <compression:compressor>
      <compression:zip-extractor />
    </compression:compressor>
  </compression:extract>
  <ee:transform doc:name="Receipts to count">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ file: vars.zipName, receipts: sizeOf(payload pluck $) }]]></ee:set-payload></ee:message>
  </ee:transform>
  <logger level="INFO" message="#['Extracted $(payload.receipts) receipts from $(payload.file)']" />
  <error-handler>
    <on-error-continue type="COMPRESSION:INVALID_ARCHIVE">
      <logger level="WARN" message="#['Zip $(vars.zipName) does not open: $(error.description)']" />
      <ftp:move config-ref="POS_FTP" sourcePath="\${ftp.doneDir}/#[vars.zipName]"
          targetDirectory="\${ftp.errorDir}" overwrite="true" />
    </on-error-continue>
  </error-handler>
</flow>`,
  },

  'p-setup-azure-blob': {
    after: 'Read the request',
    app: 'customer-blob-export',
    how: how('customer-blob-export', 'Build the flow on the canvas or in Configuration XML. The SAS never sits in the project: decide where the flow gets it.'),
    brief: 'The CRM team wants the customers that changed each day in Azure Blob Storage, so the data team can load them. The flow runs every night at 02:00 UTC.\n\nBuild the flow: select the changed customers from the CRM database, split them into good rows and rejected rows (a row whose email is not valid is rejected), and upload one CSV blob with the good rows to the container under `daily/`, named with the date. The rejected rows, with the reason, go to a rejects blob under `daily/rejects/`, so they are not lost.\n\nThe app only creates blobs, it never reads or deletes them. The SAS comes from the Key Vault on each run, never from a property of the project. Failures are logged and counted as errors.',
    xml: `<abs:config name="Customer_Blob_Config">
  <abs:sas-connection accountName="\${blob.account}" sasToken="#[vars.sas]" />
</abs:config>
<db:config name="CRM_DB_Config">
  <db:my-sql-connection host="\${crm.host}" port="3306" user="\${crm.user}" password="\${secure::crm.password}" database="crm" />
</db:config>

<flow name="customer-export-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 2 * * ?" timeZone="UTC" /></scheduling-strategy></scheduler>
  <http:request method="GET" url="https://\${kv.name}.vault.azure.net/secrets/\${kv.secret.name}?api-version=7.4"
      doc:name="Read the SAS from Key Vault" />
  <set-variable variableName="sas" value="#[payload.value]" />
  <db:select config-ref="CRM_DB_Config">
    <db:sql>SELECT customer_id, name, email FROM customers WHERE changed_at >= DATEADD(day, -1, NOW())</db:sql>
  </db:select>
  <ee:transform doc:name="Good rows and rejects">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
var valid = (r) -> r.email matches /[^@\\s]+@[^@\\s]+\\.[a-z]{2,}/
---
{
  good: payload filter valid($),
  rejected: payload filter !valid($) map ($ ++ { reason: "email is not valid" })
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <set-variable variableName="rejected" value="#[payload.rejected]" />
  <abs:upload-blob config-ref="Customer_Blob_Config" containerName="\${blob.container}"
      blobName="#[p('blob.prefix') ++ '/customers-' ++ (now() as String {format: 'yyyy-MM-dd'}) ++ '.csv']">
    <abs:blob-content>#[write(payload.good, "application/csv")]</abs:blob-content>
  </abs:upload-blob>
  <choice>
    <when expression="#[sizeOf(vars.rejected) > 0]">
      <abs:upload-blob config-ref="Customer_Blob_Config" containerName="\${blob.container}"
          blobName="#[p('blob.prefix') ++ '/rejects/customers-' ++ (now() as String {format: 'yyyy-MM-dd'}) ++ '-rejects.csv']">
        <abs:blob-content>#[write(vars.rejected, "application/csv")]</abs:blob-content>
      </abs:upload-blob>
    </when>
  </choice>
  <logger level="INFO" message="#['Exported $(sizeOf(payload.good default [])) customers, rejected $(sizeOf(vars.rejected))']" />
</flow>`,
  },

  'p-setup-azure-files': {
    after: 'Read the request',
    app: 'scanner-share-sync',
    how: how('scanner-share-sync', 'Build the flow on the canvas or in Configuration XML. A CloudHub app has no mounted drive, so decide how the flow reaches the share.'),
    brief: 'The new handheld scanners in DUB-1 work on files on an Azure file share. Two flows serve them.\n\nThe first writes a pick list into `picks` on a schedule. The second looks for new scan files in `scans` every minute, reads each one and books the bin counts (`bin,sku,counted`, counted is a whole number). It remembers the files it has handled, because the SAS has no Delete.\n\nA scan file that does not parse must not stop the flow: log a warning with the line, keep a copy in `errors` and do not book it.\n\nThe account, the share, the directories and the SAS come from properties, and the SAS is a secure property.',
    xml: `<http:request-config name="Files_REST">
  <http:request-connection protocol="HTTPS" host="\${share.account}.file.core.windows.net" />
</http:request-config>
<os:object-store name="Handled_Scans" persistent="true" />

<flow name="picks-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="900000" /></scheduling-strategy></scheduler>
  <ee:transform doc:name="Pick list">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
[{ bin: "A-01-03", sku: "H-100", pick: 4 }, { bin: "A-02-11", sku: "H-200", pick: 1 }]]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request config-ref="Files_REST" method="PUT" path="/\${share.name}/\${share.picksDir}/picks.csv\${secure::share.sas}">
    <http:headers>#[{ "x-ms-type": "file", "x-ms-version": "2022-11-02" }]</http:headers>
  </http:request>
</flow>

<flow name="scans-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="60000" /></scheduling-strategy></scheduler>
  <http:request config-ref="Files_REST" method="GET" path="/\${share.name}/\${share.scansDir}\${secure::share.sas}&amp;restype=directory&amp;comp=list" />
  <foreach collection="#[payload.EnumerationResults.Entries.*File]">
    <set-variable variableName="scan" value="#[payload.Name]" />
    <os:contains key="#[vars.scan]" objectStore="Handled_Scans" target="seen" />
    <choice>
      <when expression="#[!vars.seen]">
        <http:request config-ref="Files_REST" method="GET" path="/\${share.name}/\${share.scansDir}/#[vars.scan]\${secure::share.sas}" />
        <ee:transform doc:name="Counts">
          <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/csv
output application/json
---
payload map (l) -> { bin: l.bin, sku: l.sku, counted: l.counted as Number }]]></ee:set-payload></ee:message>
        </ee:transform>
        <logger level="INFO" message="#['Booked $(sizeOf(payload)) bin counts from $(vars.scan)']" />
        <os:store key="#[vars.scan]" objectStore="Handled_Scans"><os:value>#[true]</os:value></os:store>
      </when>
    </choice>
  </foreach>
  <error-handler>
    <on-error-continue type="EXPRESSION">
      <logger level="WARN" message="#['Scan file $(vars.scan) does not parse: $(error.description)']" />
      <http:request config-ref="Files_REST" method="PUT" path="/\${share.name}/\${share.errorDir}/#[vars.scan]\${secure::share.sas}" />
    </on-error-continue>
  </error-handler>
</flow>`,
  },

  'p-setup-key-vault': {
    after: 'Read the request',
    app: 'order-history-sync',
    how: how('order-history-sync', 'Build the flow on the canvas or in Configuration XML. The database password must never sit in the project or in a property.'),
    brief: 'order-history-sync copies orders into the database `OrderHistory` as the login `svc_order_history`. Security wants the password of that login in the Azure Key Vault, never in the app.\n\nBuild the flow: on each run (every 5 minutes) it reads the secret by name from the vault with the app registration (client id and a secure client secret), without a version, so a rotation reaches the app without a redeploy. It then opens the database connection with that password and copies the new orders.\n\nIf the vault answers 403 because the current version is disabled, the app must fail loudly: log the status and let the error propagate so the error count rises. It must not fall back to an old value.\n\nHosts and names come from properties.',
    xml: `<http:request-config name="Vault_Config">
  <http:request-connection protocol="HTTPS" host="\${kv.name}.vault.azure.net" />
</http:request-config>
<http:request-config name="Login_Config">
  <http:request-connection protocol="HTTPS" host="login.microsoftonline.com" />
</http:request-config>
<db:config name="History_DB_Config">
  <db:mssql-connection host="\${db.host}" port="1433" databaseName="\${db.name}" user="svc_order_history" password="#[vars.dbPassword]" />
</db:config>

<flow name="history-sync-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="300000" /></scheduling-strategy></scheduler>
  <http:request config-ref="Login_Config" method="POST" path="/\${kv.tenant}/oauth2/v2.0/token">
    <http:body>#[output application/x-www-form-urlencoded --- { client_id: p('kv.client.id'), client_secret: p('secure::kv.client.secret'), scope: "https://vault.azure.net/.default", grant_type: "client_credentials" }]</http:body>
  </http:request>
  <set-variable variableName="token" value="#[payload.access_token]" />
  <http:request config-ref="Vault_Config" method="GET" path="/secrets/\${kv.secret.name}">
    <http:headers>#[{ Authorization: "Bearer " ++ vars.token }]</http:headers>
    <http:query-params>#[{ "api-version": "7.4" }]</http:query-params>
  </http:request>
  <set-variable variableName="dbPassword" value="#[payload.value]" />
  <db:select config-ref="History_DB_Config">
    <db:sql>SELECT order_id, customer_id, total FROM dbo.orders WHERE copied = 0</db:sql>
  </db:select>
  <logger level="INFO" message="#['Copied $(sizeOf(payload)) orders']" />
  <error-handler>
    <on-error-propagate type="HTTP:FORBIDDEN">
      <logger level="ERROR" message="#['Key Vault refused the read: $(error.description)']" />
    </on-error-propagate>
  </error-handler>
</flow>`,
  },

  'p-setup-mail': {
    after: 'Read the request',
    app: 'brightmart-order-mailer',
    how: how('brightmart-order-mailer', 'Build the flow on the canvas or in Configuration XML, with the SMTP and IMAP connector configurations it needs.'),
    brief: 'The service desk wants two things from one app.\n\nFirst, each web order gets a confirmation mail: an HTTP endpoint `POST /orders/{orderId}/confirmation` takes the customer email and name, sends the mail from the web shop mailbox over SMTP submission with STARTTLS, and answers 202.\n\nSecond, customers write to the same mailbox about returns. Every minute the app reads the unread mail over IMAPS. A mail with an `Order:` line becomes a return request and is moved to the folder `Processed`. A mail the app cannot read as a return goes to the folder `Error`, where the service desk answers it. Nothing is deleted.\n\nHosts, ports and users come from properties, and both passwords are secure properties.',
    xml: `<email:smtp-config name="Mailer_SMTP">
  <email:smtp-connection host="\${smtp.host}" port="\${smtp.port}" user="\${smtp.user}" password="\${secure::smtp.password}">
    <email:properties><email:property key="mail.smtp.starttls.enable" value="\${smtp.starttls}" /></email:properties>
  </email:smtp-connection>
</email:smtp-config>
<email:imap-config name="Mailer_IMAP">
  <email:imaps-connection host="\${imap.host}" port="\${imap.port}" user="\${imap.user}" password="\${secure::imap.password}" />
</email:imap-config>

<flow name="order-confirmation-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/orders/{orderId}/confirmation" allowedMethods="POST" />
  <set-variable variableName="orderId" value="#[attributes.uriParams.orderId]" />
  <email:send config-ref="Mailer_SMTP" fromAddress="\${smtp.user}" subject="#['Your Brightmart order ' ++ vars.orderId]">
    <email:to-addresses>#[[payload.email]]</email:to-addresses>
    <email:body contentType="text/plain"><email:content>#['Hello $(payload.name), we received your order $(vars.orderId).']</email:content></email:body>
  </email:send>
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ status: "sent", order: vars.orderId }]]></ee:set-payload></ee:message>
    <ee:variables><ee:set-variable variableName="httpStatus">202</ee:set-variable></ee:variables>
  </ee:transform>
</flow>

<flow name="customer-mail-flow">
  <email:listener-imap config-ref="Mailer_IMAP" folder="INBOX" moveToFolder="Processed">
    <scheduling-strategy><fixed-frequency frequency="60000" /></scheduling-strategy>
  </email:listener-imap>
  <set-variable variableName="mailId" value="#[attributes.id]" />
  <choice>
    <when expression="#[payload contains 'Order:']">
      <logger level="INFO" message="#['Return request from $(attributes.fromAddresses[0])']" />
    </when>
    <otherwise>
      <raise-error type="APP:UNREADABLE" description="No order line in the mail" />
    </otherwise>
  </choice>
  <error-handler>
    <on-error-continue type="APP:UNREADABLE">
      <logger level="WARN" message="#['Mail $(vars.mailId) kept for a person']" />
      <email:move-mail config-ref="Mailer_IMAP" emailId="#[vars.mailId]" sourceFolder="Processed" targetFolder="Error" />
    </on-error-continue>
  </error-handler>
</flow>`,
  },

  'p-setup-sqlserver': {
    after: 'Read the request',
    app: 'brightmart-mkt-orders-sapi',
    how: how('brightmart-mkt-orders-sapi', 'Build the flow on the canvas or in Configuration XML, with the Database configuration it needs.'),
    brief: 'Brightmart sells on Tidemark Marketplace. The marketplace calls `POST /orders` with a webhook for each order, for example `{"marketplaceRef":"TM-50001","customerId":"C-101","total":89.5}`. It sends the webhook again when it gets no 2xx, so the same order can come twice.\n\nBuild the flow: map the order to the columns of the table `dbo.orders` (order_id is made by the app, status starts as NEW) and insert it. Answer 201 with the new order_id.\n\nThe unique index on `marketplace_ref` refuses a second row. When the insert fails because of the duplicate, the app must not fail: look up the order_id stored the first time and answer 409 with it, and log the duplicate.\n\nA second flow answers `GET /health` with the result of a SELECT. The connection takes host, database, user and a pool size from properties, and the password is a secure property.',
    xml: `<db:config name="Orders_DB_Config">
  <db:mssql-connection host="\${db.host}" port="\${db.port}" databaseName="\${db.database}" user="\${db.user}" password="\${secure::db.password}">
    <db:pooling-profile maxPoolSize="\${db.pool.max}" />
  </db:mssql-connection>
</db:config>

<flow name="post-orders-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/orders" allowedMethods="POST" />
  <ee:transform doc:name="Order to row">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{
  orderId: "O-" ++ (now() as Number {unit: "milliseconds"}),
  ref: payload.marketplaceRef,
  customerId: payload.customerId,
  total: payload.total
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <db:insert config-ref="Orders_DB_Config" queryTimeout="\${db.queryTimeout}" queryTimeoutUnit="SECONDS">
    <db:sql>INSERT INTO dbo.orders (order_id, marketplace_ref, customer_id, status, total)
      VALUES (:orderId, :ref, :customerId, 'NEW', :total)</db:sql>
    <db:input-parameters>#[payload]</db:input-parameters>
  </db:insert>
  <ee:transform>
    <ee:message><ee:set-payload>#[output application/json --- { orderId: vars.orderId default payload.orderId }]</ee:set-payload></ee:message>
    <ee:variables><ee:set-variable variableName="httpStatus">201</ee:set-variable></ee:variables>
  </ee:transform>
  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION">
      <db:select config-ref="Orders_DB_Config">
        <db:sql>SELECT order_id FROM dbo.orders WHERE marketplace_ref = :ref</db:sql>
        <db:input-parameters>#[{ ref: payload.ref }]</db:input-parameters>
      </db:select>
      <logger level="WARN" message="#['Duplicate order, stored as ' ++ payload[0].order_id]" />
      <ee:transform>
        <ee:message><ee:set-payload>#[output application/json --- { orderId: payload[0].order_id }]</ee:set-payload></ee:message>
        <ee:variables><ee:set-variable variableName="httpStatus">409</ee:set-variable></ee:variables>
      </ee:transform>
    </on-error-continue>
  </error-handler>
</flow>

<flow name="get-health-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/health" allowedMethods="GET" />
  <db:select config-ref="Orders_DB_Config"><db:sql>SELECT 1 AS ok</db:sql></db:select>
</flow>`,
  },

  'p-setup-oracle': {
    after: 'Read the request',
    app: 'brightmart-carrier-events-sapi',
    how: how('brightmart-carrier-events-sapi', 'Build the flow on the canvas or in Configuration XML. Think about how an Oracle connection names the pluggable database.'),
    brief: 'The carriers send tracking events to `POST /tracking-events`, for example `{"shipmentId":500103,"status":"PICKED_UP","location":"Rotterdam"}`. About 300 events a minute arrive at peak.\n\nBuild the flow: in one transaction insert the event into `BRIGHTMART.SHIPMENT_EVENTS` and update the STATUS of the shipment in `BRIGHTMART.SHIPMENTS`, then answer 201. The app reads and writes only these two tables.\n\nAn event for a shipment that does not exist fails on the foreign key (ORA-02291). The transaction must roll back, nothing half written. The app logs the body for the carrier desk and answers 422.\n\nThe connection goes to the service name of the pluggable database, not to a SID. The URL, the user and a pool size come from properties, and the password is a secure property.',
    xml: `<db:config name="Tracking_DB_Config">
  <db:generic-connection url="\${db.url}" driverClassName="oracle.jdbc.OracleDriver" user="\${db.user}" password="\${secure::db.password}">
    <db:pooling-profile maxPoolSize="\${db.pool.max}" />
  </db:generic-connection>
</db:config>

<flow name="post-tracking-events-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/tracking-events" allowedMethods="POST" />
  <set-variable variableName="event" value="#[payload]" />
  <try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL">
    <db:insert config-ref="Tracking_DB_Config" queryTimeout="\${db.queryTimeout}" queryTimeoutUnit="SECONDS">
      <db:sql>INSERT INTO BRIGHTMART.SHIPMENT_EVENTS (EVENT_ID, SHIPMENT_ID, STATUS, EVENT_AT, LOCATION)
        VALUES (SHIPMENT_EVENTS_SEQ.NEXTVAL, :shipmentId, :status, SYSTIMESTAMP, :location)</db:sql>
      <db:input-parameters>#[vars.event]</db:input-parameters>
    </db:insert>
    <db:update config-ref="Tracking_DB_Config" queryTimeout="\${db.queryTimeout}" queryTimeoutUnit="SECONDS">
      <db:sql>UPDATE BRIGHTMART.SHIPMENTS SET STATUS = :status WHERE SHIPMENT_ID = :shipmentId</db:sql>
      <db:input-parameters>#[vars.event]</db:input-parameters>
    </db:update>
  </try>
  <ee:transform>
    <ee:message><ee:set-payload>#[output application/json --- { shipmentId: vars.event.shipmentId, status: "stored" }]</ee:set-payload></ee:message>
    <ee:variables><ee:set-variable variableName="httpStatus">201</ee:set-variable></ee:variables>
  </ee:transform>
  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION">
      <logger level="WARN" message="#['Rejected event: ' ++ write(vars.event, 'application/json') ++ ' ' ++ error.description]" />
      <ee:transform>
        <ee:message><ee:set-payload>#[output application/json --- { error: "Unknown shipment" }]</ee:set-payload></ee:message>
        <ee:variables><ee:set-variable variableName="httpStatus">422</ee:set-variable></ee:variables>
      </ee:transform>
    </on-error-continue>
  </error-handler>
</flow>`,
  },
}
