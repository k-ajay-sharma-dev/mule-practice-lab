// Studio fix tasks of the labs of Files, SFTP and batch, and of Databases and queues. See studio-fix.js for the shape of an entry.
// Every entry is a small project: the main file (the flow with the fault), global.xml, common.xml and config.yaml (see the end of this file).
// Skipped: p-files-azure-share (firewall and SAS token), p-files-sftp-rights (host key and folder rights on the server).
import { wrapMule } from '../../studio/lab-task.js'
import { chk } from '../studio-project/kit.js'

// ---- p-files-sftp-double-pickup
const PICKUP_BROKEN = `<sftp:config name="Stock_SFTP">
  <sftp:connection host="\${sftp.host}" username="\${sftp.user}" password="\${secure::sftp.password}"/>
</sftp:config>

<flow name="stock-receipts-flow">
  <sftp:listener config-ref="Stock_SFTP" directory="/in" watermarkEnabled="true">
    <scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy>
    <sftp:matcher filenamePattern="*.csv"/>
  </sftp:listener>
  <set-variable variableName="receiptFile" value="#[attributes.fileName]"/>
  <logger level="INFO" message="#['Read ' ++ vars.receiptFile]"/>
  <ee:transform doc:name="Rows to receipts">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/csv
output application/java
---
payload map (row) -> { sku: row.sku, warehouse: row.warehouse, received: row.received as Number }]]></ee:set-payload></ee:message>
  </ee:transform>
  <foreach>
    <db:update config-ref="Stock_DB"><db:sql>UPDATE stock SET on_hand = on_hand + :received WHERE sku = :sku</db:sql><db:input-parameters>#[{ received: payload.received, sku: payload.sku }]</db:input-parameters></db:update>
  </foreach>
</flow>`

const PICKUP_FIXED = `<os:object-store name="Receipt_Store" persistent="true"/>

<sftp:config name="Stock_SFTP">
  <sftp:connection host="\${sftp.host}" username="\${sftp.user}" password="\${secure::sftp.password}"/>
</sftp:config>

<flow name="stock-receipts-flow">
  <sftp:listener config-ref="Stock_SFTP" directory="/in" watermarkEnabled="true" moveToDirectory="/archive">
    <scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy>
    <sftp:matcher filenamePattern="*.csv"/>
  </sftp:listener>
  <set-variable variableName="receiptFile" value="#[attributes.fileName]"/>
  <idempotent-message-validator idExpression="#[vars.receiptFile]" objectStore="Receipt_Store"/>
  <logger level="INFO" message="#['Read ' ++ vars.receiptFile]"/>
  <ee:transform doc:name="Rows to receipts">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/csv
output application/java
---
payload map (row) -> { sku: row.sku, warehouse: row.warehouse, received: row.received as Number }]]></ee:set-payload></ee:message>
  </ee:transform>
  <foreach>
    <db:update config-ref="Stock_DB"><db:sql>UPDATE stock SET on_hand = on_hand + :received WHERE sku = :sku</db:sql><db:input-parameters>#[{ received: payload.received, sku: payload.sku }]</db:input-parameters></db:update>
  </foreach>
  <error-handler>
    <on-error-continue type="MULE:DUPLICATE_MESSAGE">
      <logger level="INFO" message="#['Skipped ' ++ vars.receiptFile ++ ', already booked']"/>
    </on-error-continue>
  </error-handler>
</flow>`

// ---- p-files-sftp-partial-file
const PARTIAL_BROKEN = `<sftp:config name="Stock_SFTP">
  <sftp:connection host="\${sftp.host}" username="\${sftp.user}" password="\${secure::sftp.password}"/>
</sftp:config>

<flow name="partner-stock-flow">
  <sftp:listener config-ref="Stock_SFTP" directory="/in" moveToDirectory="/archive">
    <scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy>
    <sftp:matcher filenamePattern="*.csv"/>
  </sftp:listener>
  <logger level="INFO" message="#['Loading ' ++ attributes.fileName]"/>
  <ee:transform doc:name="Rows to stock levels">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/csv
output application/java
---
payload map (row) -> { sku: row.sku, warehouse: row.warehouse, available: row.available as Number }]]></ee:set-payload></ee:message>
  </ee:transform>
  <foreach>
    <db:update config-ref="Stock_DB"><db:sql>UPDATE stock_level SET available = :available WHERE sku = :sku AND warehouse = :warehouse</db:sql><db:input-parameters>#[payload]</db:input-parameters></db:update>
  </foreach>
</flow>`

const PARTIAL_FIXED = PARTIAL_BROKEN.replace(
  'directory="/in" moveToDirectory="/archive">',
  'directory="/in" moveToDirectory="/archive" timeBetweenSizeCheck="2" timeBetweenSizeCheckUnit="SECONDS">',
)

// ---- p-files-sftp-archive
const ARCHIVE_BROKEN = `<sftp:config name="Stock_SFTP">
  <sftp:connection host="\${sftp.host}" username="\${sftp.user}" password="\${secure::sftp.password}"/>
</sftp:config>

<flow name="stock-archive-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <sftp:list config-ref="Stock_SFTP" directoryPath="/in">
    <sftp:matcher filenamePattern="*.csv"/>
  </sftp:list>
  <foreach collection="#[payload map $.attributes.path]">
    <set-variable variableName="filePath" value="#[payload]"/>
    <sftp:read config-ref="Stock_SFTP" path="#[vars.filePath]" doc:name="Read stock rows"/>
    <ee:transform doc:name="Rows to stock levels">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/csv
output application/json
---
payload map (row) -> { sku: row.sku, warehouse: row.warehouse, available: row.available as Number }]]></ee:set-payload></ee:message>
    </ee:transform>
    <http:request method="POST" config-ref="Stock_Service" path="/stock/levels" doc:name="Post stock levels"/>
    <sftp:move config-ref="Stock_SFTP" sourcePath="#[vars.filePath]" targetPath="/archive" doc:name="Archive file"/>
  </foreach>
</flow>`

const ARCHIVE_FIXED = ARCHIVE_BROKEN.replace(
  '    <sftp:read config-ref',
  '    <try>\n    <sftp:read config-ref',
).replace(
  'targetPath="/archive" doc:name="Archive file"/>',
  `targetPath="/archive" renameTo="#[((vars.filePath splitBy '/')[-1] splitBy '.')[0] ++ '_' ++ (now() as Number) ++ '.csv']" createParentDirectories="true" doc:name="Archive file"/>
    <error-handler>
      <on-error-continue type="MULE:EXPRESSION">
        <sftp:move config-ref="Stock_SFTP" sourcePath="#[vars.filePath]" targetPath="/error" createParentDirectories="true" doc:name="Move bad file aside"/>
      </on-error-continue>
    </error-handler>
    </try>`,
)

// ---- p-files-large-oom
const OOM_BROKEN = `<sftp:config name="Pos_SFTP">
  <sftp:connection host="\${sftp.host}" username="\${sftp.user}" password="\${secure::sftp.password}"/>
</sftp:config>

<flow name="pos-sales-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 2 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <sftp:read config-ref="Pos_SFTP" path="/in/pos-sales.csv" outputMimeType="application/csv">
    <repeatable-in-memory-stream initialBufferSize="1024" bufferSizeIncrement="512" maxBufferSize="3072" bufferUnit="MB"/>
  </sftp:read>
  <ee:transform doc:name="Sales by store">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload groupBy $.store mapObject (rows, store) -> { (store): rows map (sale) -> { till: sale.till, sku: sale.sku, qty: sale.qty as Number, amount: sale.amount as Number } }]]></ee:set-payload></ee:message>
  </ee:transform>
  <file:write config-ref="Out_Files" path="/out/sales.json"/>
  <sftp:move config-ref="Pos_SFTP" sourcePath="/in/pos-sales.csv" targetPath="/archive"/>
</flow>`

const OOM_FIXED = OOM_BROKEN.replace(
  '<repeatable-in-memory-stream initialBufferSize="1024" bufferSizeIncrement="512" maxBufferSize="3072" bufferUnit="MB"/>',
  '<repeatable-file-store-stream inMemorySize="512" bufferUnit="KB"/>',
).replace(
  `%dw 2.0
output application/json
---
payload groupBy $.store mapObject (rows, store) -> { (store): rows map (sale) -> { till: sale.till, sku: sale.sku, qty: sale.qty as Number, amount: sale.amount as Number } }`,
  `%dw 2.0
input payload application/csv streaming=true
output application/json deferred=true
---
payload map (sale) -> { store: sale.store, till: sale.till, sku: sale.sku, qty: sale.qty as Number, amount: sale.amount as Number }`,
)

// ---- p-files-batch-failed-records
const BATCH_FAILED_BROKEN = `<sftp:config name="Loyalty_SFTP">
  <sftp:connection host="\${sftp.host}" username="\${sftp.user}" password="\${secure::sftp.password}"/>
</sftp:config>

<flow name="loyalty-members-flow">
  <scheduler><scheduling-strategy><cron expression="0 30 1 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <sftp:read config-ref="Loyalty_SFTP" path="/in/loyalty-members.csv" outputMimeType="application/csv"/>
  <ee:transform doc:name="Rows to members">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map (row) -> { memberId: row.memberId, name: row.name, email: row.email, store: row.store, joined: row.joined as Date }]]></ee:set-payload></ee:message>
  </ee:transform>
  <batch:job jobName="loyalty-members-job" maxFailedRecords="-1" blockSize="100">
    <batch:process-records>
      <batch:step name="upsert-crm">
        <batch:aggregator size="200">
          <http:request method="POST" config-ref="Crm_API" path="/members/bulk"/>
        </batch:aggregator>
      </batch:step>
    </batch:process-records>
    <batch:on-complete>
      <logger level="INFO" message="Member load finished"/>
    </batch:on-complete>
  </batch:job>
</flow>`

const BATCH_FAILED_FIXED = BATCH_FAILED_BROKEN.replace(
  `      </batch:step>
    </batch:process-records>
    <batch:on-complete>
      <logger level="INFO" message="Member load finished"/>
    </batch:on-complete>`,
  `      </batch:step>
      <batch:step name="collect-failures" acceptPolicy="ONLY_FAILURES">
        <batch:aggregator size="500">
          <ee:transform doc:name="Failed members to CSV">
            <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload map (m) -> { memberId: m.memberId, name: m.name, error: error.description default "" }]]></ee:set-payload></ee:message>
          </ee:transform>
          <sftp:write config-ref="Loyalty_SFTP" path="/error/loyalty-members-failed.csv" mode="APPEND"/>
        </batch:aggregator>
      </batch:step>
    </batch:process-records>
    <batch:on-complete>
      <logger level="INFO" message="#['Loaded ' ++ payload.successfulRecords ++ ', failed ' ++ payload.failedRecords]"/>
    </batch:on-complete>`,
)

// ---- p-files-ftp-mode
const FTP_BROKEN = `<ftp:config name="Pos_FTP">
  <ftp:connection host="\${ftp.host}" port="21" username="\${ftp.user}" password="\${secure::ftp.password}" workingDir="/export" passive="false" transferMode="ASCII"/>
</ftp:config>

<flow name="sales-import-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <ftp:list config-ref="Pos_FTP" directoryPath="/export" doc:name="List sales files">
    <ftp:matcher filenamePattern="*.txt"/>
  </ftp:list>
  <foreach collection="#[payload map $.attributes.path]">
    <ftp:read config-ref="Pos_FTP" path="#[payload]" doc:name="Read sales totals"/>
    <ee:transform doc:name="Totals to rows">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
read(payload, "application/csv", {separator: "|"}) map (r) -> { store: r.STORE, day: r.DATE, total: r.TOTAL as Number }]]></ee:set-payload></ee:message>
    </ee:transform>
    <db:bulk-insert config-ref="Sales_DB"><db:sql>INSERT INTO daily_sales (store, day, total) VALUES (:store, :day, :total)</db:sql></db:bulk-insert>
  </foreach>
  <ftp:read config-ref="Pos_FTP" path="/export/receipts.zip" doc:name="Read receipt scans"/>
  <compression:extract doc:name="Extract receipt scans"/>
  <ftp:move config-ref="Pos_FTP" sourcePath="/export/receipts.zip" targetPath="/export/done"/>
</flow>`

const FTP_FIXED = FTP_BROKEN.replace('passive="false" transferMode="ASCII"', 'passive="true" transferMode="BINARY"')

// ---- p-batch-monitor-step
const MONITOR_BROKEN = `<flow name="product-sync-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 2 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <file:read config-ref="Supplier_Files" path="products/nightly.csv" outputMimeType="application/csv"/>
  <batch:job jobName="product-sync-job" maxFailedRecords="-1" blockSize="100">
    <batch:process-records>
      <batch:step name="map-and-load-price">
        <ee:transform doc:name="Row to product">
          <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ sku: payload.sku, supplier: payload.supplier, price: payload.price as Number }]]></ee:set-payload></ee:message>
        </ee:transform>
        <batch:aggregator size="200">
          <db:bulk-insert config-ref="Shop_DB"><db:sql>INSERT INTO dbo.product_price (sku, supplier, price) VALUES (:sku, :supplier, :price)</db:sql></db:bulk-insert>
        </batch:aggregator>
      </batch:step>
    </batch:process-records>
    <batch:on-complete>
      <logger level="INFO" message="#['Synced ' ++ payload.successfulRecords]"/>
    </batch:on-complete>
  </batch:job>
</flow>`

const MONITOR_FIXED = MONITOR_BROKEN.replace(
  'price: payload.price as Number }',
  'price: (payload.price replace "," with ".") as Number }',
).replace(
  `      </batch:step>
    </batch:process-records>`,
  `      </batch:step>
      <batch:step name="report-failures" acceptPolicy="ONLY_FAILURES">
        <db:insert config-ref="Shop_DB"><db:sql>INSERT INTO dbo.product_sync_rejects (sku, reason) VALUES (:sku, :reason)</db:sql><db:input-parameters>#[{ sku: payload.sku, reason: error.description }]</db:input-parameters></db:insert>
      </batch:step>
    </batch:process-records>`,
)

// ---- p-db-sql-deadlock
const DEADLOCK_BROKEN = `<flow name="payment-flow">
  <http:listener config-ref="HTTP_Listener" path="/payments/{orderId}"/>
  <set-variable variableName="orderId" value="#[attributes.uriParams.orderId]"/>
  <try transactionalAction="ALWAYS_BEGIN">
    <db:update config-ref="Orders_DB"><db:sql>UPDATE dbo.orders SET status = 'PAID' WHERE order_id = :orderId</db:sql><db:input-parameters>#[{ orderId: vars.orderId }]</db:input-parameters></db:update>
    <http:request method="POST" config-ref="Payment_Provider" path="/capture" doc:name="Capture payment"/>
    <db:update config-ref="Orders_DB"><db:sql>UPDATE dbo.stock SET on_hand = on_hand - 1 WHERE order_id = :orderId</db:sql><db:input-parameters>#[{ orderId: vars.orderId }]</db:input-parameters></db:update>
  </try>
</flow>

<flow name="reservation-flow">
  <http:listener config-ref="HTTP_Listener" path="/reservations/{orderId}"/>
  <set-variable variableName="orderId" value="#[attributes.uriParams.orderId]"/>
  <try transactionalAction="ALWAYS_BEGIN">
    <db:update config-ref="Orders_DB"><db:sql>UPDATE dbo.stock SET reserved = reserved + 1 WHERE order_id = :orderId</db:sql><db:input-parameters>#[{ orderId: vars.orderId }]</db:input-parameters></db:update>
    <db:update config-ref="Orders_DB"><db:sql>UPDATE dbo.orders SET reserved = 1 WHERE order_id = :orderId</db:sql><db:input-parameters>#[{ orderId: vars.orderId }]</db:input-parameters></db:update>
  </try>
</flow>`

const DEADLOCK_FIXED = `<flow name="payment-flow">
  <http:listener config-ref="HTTP_Listener" path="/payments/{orderId}"/>
  <set-variable variableName="orderId" value="#[attributes.uriParams.orderId]"/>
  <http:request method="POST" config-ref="Payment_Provider" path="/capture" doc:name="Capture payment"/>
  <until-successful maxRetries="3" millisBetweenRetries="200">
    <try>
    <try transactionalAction="ALWAYS_BEGIN">
      <db:update config-ref="Orders_DB"><db:sql>UPDATE dbo.orders SET status = 'PAID' WHERE order_id = :orderId</db:sql><db:input-parameters>#[{ orderId: vars.orderId }]</db:input-parameters></db:update>
      <db:update config-ref="Orders_DB"><db:sql>UPDATE dbo.stock SET on_hand = on_hand - 1 WHERE order_id = :orderId</db:sql><db:input-parameters>#[{ orderId: vars.orderId }]</db:input-parameters></db:update>
    </try>
      <error-handler>
        <on-error-propagate when="#[error.description contains '1205']"/>
        <on-error-continue>
          <set-variable variableName="dbError" value="#[error.description]"/>
        </on-error-continue>
      </error-handler>
    </try>
  </until-successful>
  <choice>
    <when expression="#[vars.dbError != null]">
      <raise-error type="APP:DATABASE_FAILED" description="#[vars.dbError]"/>
    </when>
  </choice>
</flow>

<flow name="reservation-flow">
  <http:listener config-ref="HTTP_Listener" path="/reservations/{orderId}"/>
  <set-variable variableName="orderId" value="#[attributes.uriParams.orderId]"/>
  <until-successful maxRetries="3" millisBetweenRetries="200">
    <try>
    <try transactionalAction="ALWAYS_BEGIN">
      <db:update config-ref="Orders_DB"><db:sql>UPDATE dbo.orders SET reserved = 1 WHERE order_id = :orderId</db:sql><db:input-parameters>#[{ orderId: vars.orderId }]</db:input-parameters></db:update>
      <db:update config-ref="Orders_DB"><db:sql>UPDATE dbo.stock SET reserved = reserved + 1 WHERE order_id = :orderId</db:sql><db:input-parameters>#[{ orderId: vars.orderId }]</db:input-parameters></db:update>
    </try>
      <error-handler>
        <on-error-propagate when="#[error.description contains '1205']"/>
        <on-error-continue>
          <set-variable variableName="dbError" value="#[error.description]"/>
        </on-error-continue>
      </error-handler>
    </try>
  </until-successful>
  <choice>
    <when expression="#[vars.dbError != null]">
      <raise-error type="APP:DATABASE_FAILED" description="#[vars.dbError]"/>
    </when>
  </choice>
</flow>`

// ---- p-db-oracle-paging
const ORACLE_BROKEN = `<flow name="customer-export-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 2 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <db:select config-ref="Oracle_DB" fetchSize="10">
    <db:sql>SELECT customer_id, name, email, country FROM brightmart.customers</db:sql>
  </db:select>
  <ee:transform doc:name="Build CSV">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload]]></ee:set-payload></ee:message>
  </ee:transform>
  <file:write config-ref="Share_Files" path="/export/customers.csv"/>
</flow>`

const ORACLE_FIXED = `<flow name="customer-export-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 2 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <db:select config-ref="Oracle_DB" fetchSize="1000">
    <db:sql>SELECT customer_id, name, email, country FROM brightmart.customers ORDER BY customer_id</db:sql>
  </db:select>
  <foreach batchSize="5000">
    <ee:transform doc:name="Build CSV of one piece">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/csv header=false
---
payload]]></ee:set-payload></ee:message>
    </ee:transform>
    <file:write config-ref="Share_Files" path="/export/customers.csv" mode="APPEND"/>
  </foreach>
</flow>`

// ---- p-db-bulk-insert
const BULK_BROKEN = `<flow name="price-import-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 1 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <file:read config-ref="Price_Files" path="prices/nightly.csv" outputMimeType="application/csv"/>
  <db:execute-ddl config-ref="Pricing_DB"><db:sql>TRUNCATE TABLE staging.prices</db:sql></db:execute-ddl>
  <ee:transform doc:name="Rows to prices">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map (row) -> { sku: row.sku, price: row.price as Number }]]></ee:set-payload></ee:message>
  </ee:transform>
  <foreach>
    <db:insert config-ref="Pricing_DB"><db:sql>INSERT INTO staging.prices (sku, price) VALUES (:sku, :price)</db:sql><db:input-parameters>#[payload]</db:input-parameters></db:insert>
  </foreach>
</flow>`

const BULK_FIXED = BULK_BROKEN.replace(
  `  <foreach>
    <db:insert config-ref="Pricing_DB"><db:sql>INSERT INTO staging.prices (sku, price) VALUES (:sku, :price)</db:sql><db:input-parameters>#[payload]</db:input-parameters></db:insert>
  </foreach>`,
  `  <foreach batchSize="1000">
    <set-variable variableName="block" value="#[payload]"/>
    <try>
      <try transactionalAction="ALWAYS_BEGIN">
        <db:bulk-insert config-ref="Pricing_DB"><db:sql>INSERT INTO staging.prices (sku, price) VALUES (:sku, :price)</db:sql></db:bulk-insert>
        <error-handler><on-error-propagate/></error-handler>
      </try>
      <error-handler>
        <on-error-continue>
          <foreach collection="#[vars.block]">
            <try>
              <db:insert config-ref="Pricing_DB"><db:sql>INSERT INTO staging.prices (sku, price) VALUES (:sku, :price)</db:sql><db:input-parameters>#[payload]</db:input-parameters></db:insert>
              <error-handler><on-error-continue><logger level="WARN" message="#['Rejected ' ++ payload.sku]"/></on-error-continue></error-handler>
            </try>
          </foreach>
        </on-error-continue>
      </error-handler>
    </try>
  </foreach>`,
)

// ---- p-mq-fifo-order
const FIFO_BROKEN = `<anypoint-mq:config name="MQ_Config">
  <anypoint-mq:connection url="\${mq.url}" clientId="\${mq.clientId}" clientSecret="\${secure::mq.clientSecret}"/>
</anypoint-mq:config>

<flow name="order-status-flow">
  <anypoint-mq:subscriber config-ref="MQ_Config" destination="order-status" acknowledgementMode="AUTO"/>
  <ee:transform doc:name="Event">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/json
output application/java
---
{ orderId: payload.orderId, status: payload.status, sequence: payload.sequence as Number }]]></ee:set-payload></ee:message>
  </ee:transform>
  <logger level="INFO" message="#['Order ' ++ payload.orderId ++ ' is ' ++ payload.status]"/>
  <db:update config-ref="Orders_DB"><db:sql>UPDATE dbo.order_status SET status = :status, sequence = :sequence WHERE order_id = :orderId</db:sql><db:input-parameters>#[payload]</db:input-parameters></db:update>
</flow>`

const FIFO_FIXED = FIFO_BROKEN.replace(
  'WHERE order_id = :orderId</db:sql>',
  'WHERE order_id = :orderId AND sequence &lt; :sequence</db:sql>',
)

// ---- p-mq-dlq-redrive
const DLQ_BROKEN = `<anypoint-mq:config name="MQ_Config">
  <anypoint-mq:connection url="\${mq.url}" clientId="\${mq.clientId}" clientSecret="\${secure::mq.clientSecret}"/>
</anypoint-mq:config>

<flow name="invoice-sync-flow">
  <anypoint-mq:subscriber config-ref="MQ_Config" destination="invoice-events" acknowledgementMode="AUTO"/>
  <ee:transform doc:name="Invoice event">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/json
output application/json
---
{ invoice: payload.invoice, customer: payload.customer, amount: payload.amount }]]></ee:set-payload></ee:message>
  </ee:transform>
  <set-variable variableName="invoiceNo" value="#[payload.invoice]"/>
  <http:request method="POST" config-ref="Billing_API" path="/invoices" doc:name="Create invoice in billing"/>
  <logger level="INFO" message="#['Created ' ++ vars.invoiceNo]"/>
</flow>`

const DLQ_FIXED = `<os:object-store name="Invoice_Store" persistent="true"/>

<anypoint-mq:config name="MQ_Config">
  <anypoint-mq:connection url="\${mq.url}" clientId="\${mq.clientId}" clientSecret="\${secure::mq.clientSecret}"/>
</anypoint-mq:config>

<flow name="invoice-sync-flow">
  <anypoint-mq:subscriber config-ref="MQ_Config" destination="invoice-events" acknowledgementMode="AUTO"/>
  <ee:transform doc:name="Invoice event">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/json
output application/json
---
{ invoice: payload.invoice, customer: payload.customer, amount: payload.amount }]]></ee:set-payload></ee:message>
  </ee:transform>
  <set-variable variableName="invoiceNo" value="#[payload.invoice]"/>
  <os:contains key="#[vars.invoiceNo]" objectStore="Invoice_Store" target="known"/>
  <choice>
    <when expression="#[vars.known]">
      <logger level="INFO" message="#['Skipped ' ++ vars.invoiceNo ++ ', billing has it']"/>
    </when>
    <otherwise>
      <http:request method="POST" config-ref="Billing_API" path="/invoices" doc:name="Create invoice in billing"/>
      <os:store key="#[vars.invoiceNo]" objectStore="Invoice_Store"><os:value>#[true]</os:value></os:store>
      <logger level="INFO" message="#['Created ' ++ vars.invoiceNo]"/>
    </otherwise>
  </choice>
</flow>`

// ---- p-mq-poison
const POISON_BROKEN = `<anypoint-mq:config name="MQ_Config">
  <anypoint-mq:connection url="\${mq.url}" clientId="\${mq.clientId}" clientSecret="\${secure::mq.clientSecret}"/>
</anypoint-mq:config>

<flow name="shipment-label-flow">
  <anypoint-mq:subscriber config-ref="MQ_Config" destination="shipment-requests" acknowledgementMode="AUTO"/>
  <ee:transform doc:name="Request to label">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/json
output application/json
---
{ order: payload.order, address: payload.address.street ++ ", " ++ payload.address.city, parcels: payload.parcels as Number }]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request method="POST" config-ref="Carrier_API" path="/labels" doc:name="Create label"/>
  <logger level="INFO" message="#['Label created for ' ++ payload.order]"/>
  <error-handler>
    <on-error-propagate/>
  </error-handler>
</flow>`

const POISON_FIXED = POISON_BROKEN.replace(
  '  <ee:transform doc:name="Request to label">',
  '  <redelivery-policy maxRedeliveryCount="5"/>\n  <ee:transform doc:name="Request to label">',
).replace(
  '    <on-error-propagate/>',
  `    <on-error-continue type="MULE:EXPRESSION, MULE:REDELIVERY_EXHAUSTED">
      <logger level="ERROR" message="#['Bad shipment request, not retried: ' ++ write(payload, 'application/json')]"/>
    </on-error-continue>
    <on-error-propagate/>`,
)

// ---- p-db-console-blocking
const BLOCKING_BROKEN = `<flow name="refund-flow">
  <http:listener config-ref="HTTP_Listener" path="/refunds/{orderId}"/>
  <set-variable variableName="orderId" value="#[attributes.uriParams.orderId]"/>
  <try transactionalAction="ALWAYS_BEGIN">
    <db:update config-ref="Orders_DB"><db:sql>UPDATE dbo.orders SET status = 'REFUND_PENDING' WHERE order_id = :orderId</db:sql><db:input-parameters>#[{ orderId: vars.orderId }]</db:input-parameters></db:update>
    <db:update config-ref="Orders_DB"><db:sql>UPDATE dbo.stock SET on_hand = on_hand + 1 WHERE order_id = :orderId</db:sql><db:input-parameters>#[{ orderId: vars.orderId }]</db:input-parameters></db:update>
    <http:request method="POST" config-ref="Payment_Provider" path="/refunds" doc:name="Refund at the provider"/>
  </try>
  <ee:transform doc:name="Answer">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ order: vars.orderId, status: "accepted" }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

const BLOCKING_FIXED = `<flow name="refund-flow">
  <http:listener config-ref="HTTP_Listener" path="/refunds/{orderId}"/>
  <set-variable variableName="orderId" value="#[attributes.uriParams.orderId]"/>
  <try transactionalAction="ALWAYS_BEGIN">
    <db:update config-ref="Orders_DB" queryTimeout="5" queryTimeoutUnit="SECONDS"><db:sql>UPDATE dbo.orders SET status = 'REFUND_PENDING' WHERE order_id = :orderId</db:sql><db:input-parameters>#[{ orderId: vars.orderId }]</db:input-parameters></db:update>
    <db:update config-ref="Orders_DB" queryTimeout="5" queryTimeoutUnit="SECONDS"><db:sql>UPDATE dbo.stock SET on_hand = on_hand + 1 WHERE order_id = :orderId</db:sql><db:input-parameters>#[{ orderId: vars.orderId }]</db:input-parameters></db:update>
  </try>
  <http:request method="POST" config-ref="Payment_Provider" path="/refunds" doc:name="Refund at the provider"/>
  <ee:transform doc:name="Answer">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ order: vars.orderId, status: "accepted" }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

// ---- p-db-console-plan
const PLAN_BROKEN = `<flow name="settlement-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 2 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <set-variable variableName="day" value="#[(now() - |P1D|) as String {format: 'yyyy-MM-dd'}]"/>
  <set-variable variableName="nextDay" value="#[now() as String {format: 'yyyy-MM-dd'}]"/>
  <db:select config-ref="Orders_DB" fetchSize="500">
    <db:sql>SELECT line_id, order_id, sku, qty, amount FROM dbo.order_lines WHERE CONVERT(varchar(10), shipped_at, 23) = :day</db:sql>
    <db:input-parameters>#[{ day: vars.day, nextDay: vars.nextDay }]</db:input-parameters>
  </db:select>
  <ee:transform doc:name="Settlement file">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload]]></ee:set-payload></ee:message>
  </ee:transform>
  <file:write config-ref="Finance_Files" path="/settlement/lines.csv"/>
</flow>`

const PLAN_FIXED = PLAN_BROKEN.replace(
  'WHERE CONVERT(varchar(10), shipped_at, 23) = :day',
  'WHERE shipped_at &gt;= :day AND shipped_at &lt; :nextDay',
)

const RAW = {
  'p-files-sftp-double-pickup': {
    after: 'Scheduler and listener',
    app: 'stock-receipts-poll',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project stock-receipts-poll holds the flow of the app. The Task tab says what the flow must do with a file that two replicas read. Look at what the flow does with the file after it has read it and what stops a second read from booking the same quantities again. The lines of the list tick when the project meets them.',
    brief: 'stock-receipts-poll runs on 2 replicas without clustering. Both replicas start the `sftp:listener`, list /in in the same poll and read the same goods receipt file, so every quantity is added to the stock on hand twice. Nothing fails and the log has no ERROR line.\n\nChange the flow so that a file is booked once, whichever replica reads it, and so that a file that was read leaves /in. A file that was booked already must be skipped without an error.',
    xml: PICKUP_BROKEN,
    fixed: PICKUP_FIXED,
    checks: [
      { label: 'The listener moves or deletes each file once it is read', has: '<sftp:listener[^>]*(moveToDirectory=|autoDelete="true")' },
      { label: 'The file name is checked in a store before the quantities are booked', has: '<idempotent-message-validator|<os:contains' },
      { label: 'The store survives a restart', has: '<os:object-store', not: 'persistent="false"' },
      { label: 'The flow still adds the received quantities to the stock', has: '<db:update[^>]*>.*on_hand \\+ :received' },
    ],
  },

  'p-files-sftp-partial-file': {
    after: 'Find the cause',
    app: 'partner-stock-poll',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project partner-stock-poll holds the flow of the app. The Task tab says what happened to the file of the Rotterdam warehouse. Look at the settings of the listener that decides when a file is ready to be read. The lines of the list tick when the project meets them.',
    brief: 'partner-stock-poll polls /in every 5 minutes, sets the stock level of each row and moves the file to /archive. The Rotterdam warehouse system uploads its file over a slow line, so the listener reads the file while the upload is still running, loads the rows that are there and moves the file on. No error is logged.\n\nChange the flow so that the listener reads a file only when its size has stopped changing for a couple of seconds. Keep the move to /archive and the load of the rows as they are.',
    xml: PARTIAL_BROKEN,
    fixed: PARTIAL_FIXED,
    checks: [
      { label: 'The listener waits until the upload has finished', has: '<sftp:listener[^>]*timeBetweenSizeCheck="[1-9]' },
      { label: 'The file still goes to /archive after it is read', has: '<sftp:listener[^>]*moveToDirectory="/archive"' },
      { label: 'The flow still sets the stock level of each row', has: '<db:update[^>]*>.*SET available = :available' },
    ],
  },

  'p-files-sftp-archive': {
    after: 'Same name in the archive',
    app: 'stock-archive-poll',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project stock-archive-poll holds the flow of the app. The Task tab says what the move to /archive and the files that cannot be read must do. Open the flow in Configuration XML and look at the Archive file operation and at what the flow does when a file fails. The lines of the list tick when the project meets them.',
    brief: 'stock-archive-poll lists the CSV files in /in, posts the stock levels of each file and then moves the file to /archive. A corrected file with the name of a file that is in /archive already fails to move, so it stays in /in and is posted again on every poll. A file with a bad number fails on every poll and nobody hears about it.\n\nChange the flow so that both copies of a file name are kept in /archive, and so that a file that cannot be read is moved to the folder /error, which may not exist yet. Keep the posting before the move.',
    xml: ARCHIVE_BROKEN,
    fixed: ARCHIVE_FIXED,
    checks: [
      { label: 'The archive move gives each file a unique name', has: '<sftp:move[^>]*targetPath="/archive"[^>]*renameTo=' },
      { label: 'A file that cannot be read is moved to /error', has: '<on-error-(continue|propagate)[^>]*>.*<sftp:move[^>]*targetPath="/error"' },
      { label: 'The move creates a folder that is missing', has: '<sftp:move[^>]*createParentDirectories="true"' },
      { label: 'The stock levels are posted before the file is moved', has: '<http:request[^>]*>.*<sftp:move' },
    ],
  },

  'p-files-large-oom': {
    after: 'Why the heap filled up',
    app: 'pos-sales-nightly',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project pos-sales-nightly holds the flow of the app. The Task tab says what the 2 GB file does to the replica. Look at how the read keeps the content and at what the Transform does with it. The lines of the list tick when the project meets them.',
    brief: 'pos-sales-nightly reads the 2 GB sales file of the tills from the SFTP server at 02:00 and writes it as JSON for the data warehouse. The replica has 0.5 vCores, a heap of 1.3 GB and no room to grow, and it restarts in the middle of the run.\n\nChange the flow so that the file never has to be in the heap as a whole: the read must not hold the whole content in memory, and the Transform must read and write the rows in pieces. The warehouse sorts the sales itself, so the flow does not have to group them.',
    xml: OOM_BROKEN,
    fixed: OOM_FIXED,
    checks: [
      { label: 'The read does not keep the whole file in memory', has: '<repeatable-file-store-stream|<non-repeatable-stream', not: '<repeatable-in-memory-stream' },
      { label: 'The Transform reads and writes in pieces', has: 'streaming=true.*deferred=true|<batch:job' },
      { label: 'No step needs every sale at the same time', not: 'groupBy|orderBy|distinctBy|sizeOf\\(payload\\)' },
      { label: 'The flow still writes the sales to /out', has: '<file:write[^>]*/out/' },
    ],
  },

  'p-files-batch-failed-records': {
    after: 'Where to catch the records',
    app: 'loyalty-members-load',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project loyalty-members-load holds the Batch Job of the app. The Task tab says which members are lost and what the job must keep. Open the flow in Configuration XML and look at the steps of the job and at On Complete. The lines of the list tick when the project meets them.',
    brief: 'loyalty-members-load is a Batch Job that loads the members from /in/loyalty-members.csv into the CRM at 01:30. With maxFailedRecords at -1 the job goes on after a failed member, the run ends green, and nothing keeps the members that failed.\n\nChange the job so that every failed member is written, with its error, to a file in /error on the SFTP server, and so that On Complete logs how many members were loaded and how many failed. The good members keep loading and the job must not stop at the first failure.',
    xml: BATCH_FAILED_BROKEN,
    fixed: BATCH_FAILED_FIXED,
    checks: [
      { label: 'A step takes only the records that failed', has: '<batch:step[^>]*acceptPolicy="ONLY_FAILURES"' },
      { label: 'The failed members are written to a file in /error', has: 'acceptPolicy="ONLY_FAILURES".*<(sftp|file):write[^>]*/error' },
      { label: 'On Complete reports the loaded and the failed records', has: '<batch:on-complete>.*(failedRecords|successfulRecords)' },
      { label: 'The job does not stop at the first failed record', not: 'maxFailedRecords="0"' },
    ],
  },

  'p-files-ftp-mode': {
    after: 'Transfer mode',
    app: 'pos-sales-import',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project pos-sales-import holds the flow of the app. The Task tab says what the import does on CloudHub. Open the flow in Configuration XML and read the settings of the FTP connection. The lines of the list tick when the project meets them.',
    brief: 'pos-sales-import reads the sales totals and a ZIP of scanned receipts from the legacy POS server over FTP every 15 minutes. The connection settings come from an old job that ran in the data center. On CloudHub the list of the files fails with Accept timed out because the server cannot open the data connection back to the app, and a ZIP that was read arrives with other bytes and fails to extract.\n\nChange the connection so that the client opens the data connection itself and so that the bytes of every file are copied as they are. Keep the rest of the flow.',
    xml: FTP_BROKEN,
    fixed: FTP_FIXED,
    checks: [
      { label: 'The client opens the data connection (passive mode)', not: '<ftp:connection[^>]*passive="false"' },
      { label: 'The files are transferred byte for byte (BINARY)', not: '<ftp:connection[^>]*transferMode="ASCII"' },
      { label: 'The flow still lists, reads and extracts', has: '<ftp:list.*<ftp:read.*<compression:extract' },
    ],
  },

  'p-batch-monitor-step': {
    after: 'Try maxFailedRecords 0',
    app: 'brightmart-catalog-price-sync',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project brightmart-catalog-price-sync holds the flow and the Batch Job of the app. The Task tab says which prices are stuck and what the job must keep. Look at how the price is read and at the steps of the job. The lines of the list tick when the project meets them.',
    brief: 'brightmart-catalog-price-sync loads the nightly product file of five suppliers into the price table of the webshop. The job ends SUCCESSFUL every night, and the prices of one supplier never change. That supplier writes a price as `29,17`, with a comma, and the mapping fails for every one of its products. Nothing keeps the products that failed.\n\nChange the mapping so that a price with a decimal comma is read as a number. Add a last step that takes only the failed records and keeps each one with its error in the table dbo.product_sync_rejects. The job must not stop at the first failed record.',
    xml: MONITOR_BROKEN,
    fixed: MONITOR_FIXED,
    checks: [
      { label: 'A price with a decimal comma is read as a number', has: '(replace ?"," ?with ?"\\."|as Number ?\\{ ?format)' },
      { label: 'A step takes only the records that failed', has: '<batch:step[^>]*acceptPolicy="ONLY_FAILURES"' },
      { label: 'Each failed product is kept in dbo.product_sync_rejects', has: 'acceptPolicy="ONLY_FAILURES".*product_sync_rejects' },
      { label: 'The job does not stop at the first failed record', not: 'maxFailedRecords="0"' },
    ],
  },

  'p-db-sql-deadlock': {
    after: 'Find the cause',
    app: 'order-payments-sapi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-payments-sapi holds the payment flow and the reservation flow. The Task tab says which statements wait for each other. Open the flows in Configuration XML and compare what each one locks first, and what the transaction holds while it is open. The lines of the list tick when the project meets them.',
    brief: 'order-payments-sapi has a payment flow and a reservation flow. A payment updates dbo.orders and then dbo.stock, and a reservation updates dbo.stock and then dbo.orders, so two requests for one order wait for each other and SQL Server ends one with error 1205. The payment flow also calls the payment provider inside the transaction, which holds the locks for about a second.\n\nChange the flows so that both update dbo.orders first and dbo.stock second, so that the provider is called outside the transaction, and so that a deadlock victim, and only that error, is tried again a few times with a short pause. Any other error must end the call at once.',
    xml: DEADLOCK_BROKEN,
    fixed: DEADLOCK_FIXED,
    checks: [
      { label: 'The reservation flow updates dbo.orders before dbo.stock', has: '<flow name="reservation-flow"(?:(?!</flow>).)*UPDATE dbo\\.orders(?:(?!</flow>).)*UPDATE dbo\\.stock' },
      { label: 'The provider is not called inside the transaction', not: '<try[^>]*ALWAYS_BEGIN[^>]*>(?:(?!</try>).)*<http:request' },
      { label: 'A deadlock victim is tried again a few times', has: '<until-successful[^>]*maxRetries="[1-5]"' },
      { label: 'Only error 1205 is tried again', has: '1205' },
      { label: 'The payment flow still captures the payment at the provider', has: '<http:request[^>]*path="/capture"' },
    ],
  },

  'p-db-oracle-paging': {
    after: 'ROWNUM on an older database',
    app: 'customer-export-nightly',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project customer-export-nightly holds the flow of the app. The Task tab says what the export does to the replica. Open the flow in Configuration XML and follow the rows from the Select to the file. The lines of the list tick when the project meets them.',
    brief: 'customer-export-nightly writes every customer of Brightmart Retail from Oracle to a CSV file at 02:00. The table has more than 4 million rows. The Transform builds one CSV of all the rows, so they are in the heap together, and the replica of 0.1 vCores restarts in the middle of the run. The Select also reads only 10 rows in each round trip.\n\nChange the flow so that the rows are read in a fixed order on the customer ID, handled and written to the file in pieces of a few thousand rows, and so that the driver brings a few hundred rows or more in each round trip.',
    xml: ORACLE_BROKEN,
    fixed: ORACLE_FIXED,
    checks: [
      { label: 'The rows are handled in pieces, not as one CSV of every row', has: '<foreach[^>]*batchSize="|<batch:job|WHERE customer_id *>' },
      { label: 'Each piece is added to the file', has: '<file:write[^>]*mode="APPEND"|deferred=true' },
      { label: 'The driver reads a few hundred rows or more in a round trip', has: '<db:select[^>]*fetchSize="(\\d{3,4}|10000)"' },
      { label: 'The Select sorts on customer_id', has: 'ORDER BY customer_id' },
      { label: 'The flow still writes the file customers.csv', has: '<file:write[^>]*customers\\.csv' },
    ],
  },

  'p-db-bulk-insert': {
    after: 'Transaction size',
    app: 'price-file-import',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project price-file-import holds the flow of the app. The Task tab says what the import does to the staging table. Open the flow in Configuration XML and look at how the rows get into the table and at what happens when one row is bad. The lines of the list tick when the project meets them.',
    brief: 'price-file-import empties staging.prices on SQL Server at 01:00 and loads the 50,000 rows of the price file. It inserts the rows one at a time, which takes almost an hour. The file has one bad row on most nights.\n\nChange the flow so that the rows are sent in blocks of about a thousand with the bulk operation of the Database connector. A block must be in its own transaction, so that a bad row rolls back only its own block. A block that fails must then be inserted one row at a time, so that only the bad row is rejected and logged.',
    xml: BULK_BROKEN,
    fixed: BULK_FIXED,
    checks: [
      { label: 'The rows are inserted with Bulk insert', has: '<db:bulk-insert' },
      { label: 'The rows are grouped into blocks', has: '<foreach[^>]*batchSize="|<batch:aggregator' },
      { label: 'Each block has its own transaction', has: '<try[^>]*transactionalAction="ALWAYS_BEGIN"' },
      { label: 'A block that fails is inserted one row at a time', has: '<on-error-continue[^>]*>.*<db:insert' },
      { label: 'The staging table is still emptied before the load', has: 'TRUNCATE TABLE staging\\.prices' },
    ],
  },

  'p-mq-fifo-order': {
    after: 'What a FIFO queue costs',
    app: 'order-status-consumer',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-status-consumer holds the consumer flow of the app. The Task tab says what the events carry and what the consumer must do with an old one. Look at how the flow writes the status of an order. The lines of the list tick when the project meets them.',
    brief: 'order-status-consumer takes the events created, paid and shipped of each order from the standard queue order-status and writes the status to the order database. Two replicas work at the same time, so the paid event of an order can be written after the shipped event, and the order shows as paid. The publisher and the queue cannot change for now.\n\nEach event carries a `sequence` (created 1, paid 2, shipped 3). Change the flow so that an event never overwrites a status of the order that has a higher sequence, however late the event arrives. The consumer keeps reading order-status and still writes the status of every order.',
    xml: FIFO_BROKEN,
    fixed: FIFO_FIXED,
    checks: [
      { label: 'An event with an older sequence does not overwrite a newer status', has: '(<when[^>]*seq|where [^<]*seq)' },
      { label: 'The consumer still reads the queue order-status', has: '<anypoint-mq:subscriber[^>]*order-status' },
      { label: 'The flow still writes the status of the order', has: '<db:update[^>]*>.*SET status = :status' },
    ],
  },

  'p-mq-dlq-redrive': {
    after: 'Why idempotency matters on a redrive',
    app: 'invoice-sync-consumer',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project invoice-sync-consumer holds the consumer flow of the app. The Task tab says what a redrive does to an invoice that billing has already. Look at what the flow does before it calls billing and after billing has answered. The lines of the list tick when the project meets them.',
    brief: 'invoice-sync-consumer takes invoice events from the queue invoice-events and creates each invoice in billing. After the outage 300 invoices wait in the dead letter queue, and a redrive publishes them again. Billing wrote some of them before it slowed down, so the same invoice would be created and mailed to the customer twice.\n\nChange the flow so that it recognises an invoice number that it created before and skips it. The record of the invoice numbers must survive a restart and be shared by the two replicas, and an invoice number counts as created only after billing has accepted it, so that a failed call is tried again on a later delivery.',
    xml: DLQ_BROKEN,
    fixed: DLQ_FIXED,
    checks: [
      { label: 'The flow looks the invoice number up before it calls billing', has: '<os:contains|<idempotent-message-validator' },
      { label: 'The invoice number is the key', has: '(<os:contains|<os:store|<idempotent-message-validator)[^>]*(key|idExpression)="[^"]*(invoice)' },
      { label: 'The record is kept in an Object Store that survives a restart', has: '<os:object-store', not: 'persistent="false"' },
      { label: 'The flow still creates the invoice in billing', has: '<http:request[^>]*path="/invoices"' },
    ],
  },

  'p-mq-poison': {
    after: 'Bad message or temporary failure',
    app: 'shipment-label-consumer',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project shipment-label-consumer holds the consumer flow of the app. The Task tab says what one cut-off message does to the queue. Look at the error handler of the flow and at what limits the number of deliveries. The lines of the list tick when the project meets them.',
    brief: 'shipment-label-consumer takes shipment requests from the queue shipment-requests and creates a label at the carrier. One message has a payload that is cut off in the middle of the address. The Transform fails with MULE:EXPRESSION on every delivery, the error handler propagates it, the message goes back to the queue and comes back again and again. Good messages wait behind it.\n\nChange the flow so that a message is not delivered more than a few times, and so that a message with bad data is logged with its payload and acknowledged at once. A failure that a retry can fix, such as the carrier being down, must still nack the message so it is delivered again.',
    xml: POISON_BROKEN,
    fixed: POISON_FIXED,
    checks: [
      { label: 'A message is delivered only a few times', has: '<redelivery-policy[^>]*maxRedeliveryCount="([1-9]|10)"' },
      { label: 'A message with bad data is logged and acknowledged', has: '<on-error-continue[^>]*(MULE:EXPRESSION|REDELIVERY_EXHAUSTED)' },
      { label: 'A failure of the carrier is not swallowed', not: '<on-error-continue(?![^>]*(type|when)=)' },
      { label: 'The flow still creates the label', has: '<http:request[^>]*path="/labels"' },
    ],
  },

  'p-db-console-blocking': {
    after: 'What KILL does to the refund',
    app: 'brightmart-refund-sapi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project brightmart-refund-sapi holds the refund flow. The Task tab says what the open transaction holds. Open the flow in Configuration XML and look at what runs between the first update and the end of the transaction. The lines of the list tick when the project meets them.',
    brief: 'brightmart-refund-sapi updates dbo.orders and dbo.stock for a refund and calls the payment provider. The call to the provider sits inside the transaction. When the provider does not answer, the transaction stays open, its locks on the two tables stay, the read APIs wait for them and their connection pools fill up.\n\nChange the flow so that the transaction holds only the two updates and ends before the provider is called. The refund still calls the provider after the commit. A statement that meets a lock must give up after a few seconds and not wait for ever.',
    xml: BLOCKING_BROKEN,
    fixed: BLOCKING_FIXED,
    checks: [
      { label: 'The provider is not called inside the transaction', not: '<try[^>]*ALWAYS_BEGIN[^>]*>(?:(?!</try>).)*<http:request' },
      { label: 'The provider is still called after the transaction', has: '</try>.*<http:request' },
      { label: 'The two updates stay in one transaction', has: '<try[^>]*ALWAYS_BEGIN[^>]*>.*<db:update.*<db:update.*</try>' },
      { label: 'A statement that waits for a lock gives up after a few seconds', has: '<db:update[^>]*queryTimeout="([1-9]|[1-5]\\d|60)"' },
    ],
  },

  'p-db-console-plan': {
    after: 'The plan still scans',
    app: 'brightmart-nightly-settlement',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project brightmart-nightly-settlement holds the flow of the app. The Task tab says what the plan of the query showed. Open the flow in Configuration XML and read the WHERE of the Select. The lines of the list tick when the project meets them.',
    brief: 'brightmart-nightly-settlement reads the order lines shipped the day before from dbo.order_lines at 02:00 and writes the settlement file. The table has 60 million rows. Even with an index on shipped_at the plan scans the whole table, because the WHERE does something to the column before it compares it.\n\nChange the WHERE so that SQL Server can seek the index: compare the column itself with the two values the flow binds, `:day` and `:nextDay`, as a range that starts at the day and ends before the next day. Keep the columns of the Select and the input parameters.',
    xml: PLAN_BROKEN,
    fixed: PLAN_FIXED,
    checks: [
      { label: 'The WHERE compares shipped_at with the range from :day up to :nextDay', has: 'shipped_at *(&gt;|>)= *:day.*shipped_at *(&lt;|<) *:nextDay' },
      { label: 'The column is not wrapped in a function', not: '(convert|cast|year|month|datediff|format)\\s*\\([^)]*shipped_at' },
      { label: 'The Select keeps its columns', has: 'SELECT line_id, order_id, sku, qty, amount FROM dbo\\.order_lines' },
    ],
  },
}

// ---- the project around each flow: global.xml (properties, connector configs, a sub-flow), common.xml (shared sub-flows), config.yaml
const GLOBAL_PATH = 'src/main/mule/global.xml'
const SECURE = `<secure-properties:config name="Secure_Props" file="secure-\${env}.yaml" key="\${mule.key}">
  <secure-properties:encrypt algorithm="Blowfish"/>
</secure-properties:config>`
const LISTENER = `<http:listener-config name="HTTP_Listener">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>`
const db = (name, conn) => `<db:config name="${name}">\n  ${conn}\n</db:config>`
const dbMs = (name) => db(name, '<db:mssql-connection host="${db.host}" port="1433" user="${db.user}" password="${secure::db.password}" databaseName="${db.name}"/>')
const dbOra = (name) => db(name, '<db:oracle-connection host="${db.host}" port="1521" user="${db.user}" password="${secure::db.password}" instance="${db.instance}"/>')
const httpReq = (name, p) => `<http:request-config name="${name}">\n  <http:request-connection protocol="HTTPS" host="\${${p}.host}" port="443"/>\n</http:request-config>`
const fileCfg = (name, p) => `<file:config name="${name}">\n  <file:connection workingDir="\${${p}.dir}"/>\n</file:config>`

const GLOBAL = (cfg) => wrapMule(`<configuration-properties file="config.yaml"/>

${SECURE}

${LISTENER}

${cfg.join('\n\n')}

<sub-flow name="trace-start">
  <set-variable variableName="startedAt" value="#[now()]"/>
  <logger level="DEBUG" message="#['Started with correlation ID ' ++ correlationId]"/>
</sub-flow>`)

const COMMON = wrapMule(`<sub-flow name="log-with-correlation-id">
  <logger level="INFO" category="com.brightmart.audit" message="#['corr=' ++ correlationId ++ ' flow=' ++ flow.name]"/>
</sub-flow>

<sub-flow name="new-run-id">
  <set-variable variableName="runId" value="#[uuid()]"/>
</sub-flow>`)

const yml = (o) => Object.entries(o).map(([k, v]) => `${k}:\n` + Object.entries(v).map(([a, b]) => `  ${a}: "${b}"`).join('\n')).join('\n') + '\n'
const sftpY = (user) => ({ sftp: { host: 'sftp.brightmart.lab', user } })
const dbY = (name, user) => ({ db: { host: 'sql01.brightmart.lab', user, name } })
const mqY = { mq: { url: 'https://mq-eu.anypoint.mulesoft.com/api/v1', clientId: 'brightmart-consumer' } }
const hostY = (k) => ({ [k]: { host: `${k}.brightmart.lab` } })
const dirY = (k, d) => ({ [k]: { dir: d } })

// the config elements (connectors, object stores) of a flow text go to global.xml, the rest is the main file; the flow of the main file calls the shared sub-flows
const CFG_RE = /<(\w[\w-]*:(?:config|object-store))\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)\s*/g
const parts = (xml) => ({ cfg: (xml.match(CFG_RE) ?? []).map((s) => s.trim()), flows: xml.replace(CFG_RE, '').trim() })

function wire(x) {
  const m = /<flow\b[^>]*>\s*/.exec(x)
  const start = m.index + m[0].length
  const open = /^<([\w:-]+)[^>]*?(\/?)>/.exec(x.slice(start))
  let end = start + open[0].length
  if (!open[2]) {
    const re = new RegExp(`<(/?)${open[1]}\\b[^>]*?(/?)>`, 'g')
    re.lastIndex = end
    for (let depth = 1, t; depth && (t = re.exec(x));) {
      if (t[2]) continue
      depth += t[1] ? -1 : 1
      end = re.lastIndex
    }
  }
  const policy = /^\s*<redelivery-policy[^>]*\/>/.exec(x.slice(end))
  if (policy) end += policy[0].length
  const refs = ['trace-start', 'log-with-correlation-id', 'new-run-id'].map((r) => `\n  <flow-ref name="${r}"/>`).join('')
  return x.slice(0, end) + refs + x.slice(end)
}

const LAYOUT = 'The project has the main file, a global file with the connector configurations and the properties, a common file with shared sub-flows, and config.yaml.'
const MORE = 'The project has more than one file, so open the others in the Package Explorer too.'

function upgrade(e, x) {
  const b = parts(e.xml)
  const f = parts(e.fixed)
  const files = {
    [GLOBAL_PATH]: GLOBAL([...b.cfg, ...x.cfg]),
    'src/main/mule/common.xml': COMMON,
    'src/main/resources/config.yaml': yml({ http: { port: '8081' }, ...x.yaml }),
  }
  const fixedGlobal = GLOBAL([...f.cfg, ...x.cfg])
  const scope = Object.entries(x.scope ?? {})
  const checks = [
    ...e.checks.map((c) => {
      const hit = scope.find(([k]) => c.label.includes(k))
      return { group: 'The fix', ...c, ...(hit ? { in: hit[1] } : {}) }
    }),
    chk('Healthy parts', 'The properties file is still read', { in: 'global.xml', has: '<configuration-properties file="config.yaml"' }),
    chk('Healthy parts', 'The connector configuration is in the global file', { in: 'global.xml', has: x.cfgRef }),
    chk('Healthy parts', 'The flow still logs with the correlation ID', { flow: x.flow, has: '<flow-ref name="log-with-correlation-id"' }),
    chk('Healthy parts', 'The connection properties are in config.yaml', { in: 'config.yaml', has: x.yamlKey }),
  ]
  return {
    ...e,
    how: `${e.how} ${MORE}`,
    brief: `${e.brief}\n\n${LAYOUT}`,
    xml: wire(b.flows),
    files,
    fixed: wire(f.flows),
    ...(fixedGlobal !== files[GLOBAL_PATH] ? { fixedFiles: { [GLOBAL_PATH]: fixedGlobal } } : {}),
    checks,
  }
}

const SFTP_CFG = (n) => `<sftp:config name="${n}"`
const EXTRA = {
  'p-files-sftp-double-pickup': { flow: 'stock-receipts-flow', cfg: [dbMs('Stock_DB')], yaml: { ...sftpY('svc-stock'), ...dbY('Stock', 'svc_stock') }, cfgRef: SFTP_CFG('Stock_SFTP'), yamlKey: 'sftp: host:', scope: { 'store survives': 'global.xml' } },
  'p-files-sftp-partial-file': { flow: 'partner-stock-flow', cfg: [dbMs('Stock_DB')], yaml: { ...sftpY('svc-partner'), ...dbY('Stock', 'svc_stock') }, cfgRef: SFTP_CFG('Stock_SFTP'), yamlKey: 'sftp: host:' },
  'p-files-sftp-archive': { flow: 'stock-archive-flow', cfg: [httpReq('Stock_Service', 'stock')], yaml: { ...sftpY('svc-stock'), ...hostY('stock') }, cfgRef: SFTP_CFG('Stock_SFTP'), yamlKey: 'sftp: host:' },
  'p-files-large-oom': { flow: 'pos-sales-flow', cfg: [fileCfg('Out_Files', 'out')], yaml: { ...sftpY('svc-pos'), ...dirY('out', '/data/out') }, cfgRef: SFTP_CFG('Pos_SFTP'), yamlKey: 'sftp: host:' },
  'p-files-batch-failed-records': { flow: 'loyalty-members-flow', cfg: [httpReq('Crm_API', 'crm')], yaml: { ...sftpY('svc-loyalty'), ...hostY('crm') }, cfgRef: SFTP_CFG('Loyalty_SFTP'), yamlKey: 'sftp: host:' },
  'p-files-ftp-mode': { flow: 'sales-import-flow', cfg: [dbMs('Sales_DB')], yaml: { ftp: { host: 'ftp.brightmart.lab', user: 'legacy_pos' }, ...dbY('Sales', 'svc_sales') }, cfgRef: '<ftp:config name="Pos_FTP"', yamlKey: 'ftp: host:', scope: { 'data connection': 'global.xml', 'byte for byte': 'global.xml' } },
  'p-batch-monitor-step': { flow: 'product-sync-flow', cfg: [fileCfg('Supplier_Files', 'suppliers'), dbMs('Shop_DB')], yaml: { ...dirY('suppliers', '/data/suppliers'), ...dbY('Shop', 'svc_catalog') }, cfgRef: '<db:config name="Shop_DB"', yamlKey: 'db: host:' },
  'p-db-sql-deadlock': { flow: 'payment-flow', cfg: [dbMs('Orders_DB'), httpReq('Payment_Provider', 'payments')], yaml: { ...dbY('Orders', 'svc_orders'), ...hostY('payments') }, cfgRef: '<db:config name="Orders_DB"', yamlKey: 'db: host:' },
  'p-db-oracle-paging': { flow: 'customer-export-flow', cfg: [dbOra('Oracle_DB'), fileCfg('Share_Files', 'share')], yaml: { db: { host: 'ora01.brightmart.lab', user: 'svc_export', instance: 'BRIGHT' }, ...dirY('share', '/mnt/share') }, cfgRef: '<db:config name="Oracle_DB"', yamlKey: 'db: host:' },
  'p-db-bulk-insert': { flow: 'price-import-flow', cfg: [fileCfg('Price_Files', 'prices'), dbMs('Pricing_DB')], yaml: { ...dirY('prices', '/data/prices'), ...dbY('Pricing', 'svc_pricing') }, cfgRef: '<db:config name="Pricing_DB"', yamlKey: 'db: host:' },
  'p-mq-fifo-order': { flow: 'order-status-flow', cfg: [dbMs('Orders_DB')], yaml: { ...mqY, ...dbY('Orders', 'svc_orders') }, cfgRef: '<anypoint-mq:config name="MQ_Config"', yamlKey: 'mq: url:' },
  'p-mq-dlq-redrive': { flow: 'invoice-sync-flow', cfg: [httpReq('Billing_API', 'billing')], yaml: { ...mqY, ...hostY('billing') }, cfgRef: '<anypoint-mq:config name="MQ_Config"', yamlKey: 'mq: url:', scope: { 'Object Store': 'global.xml' } },
  'p-mq-poison': { flow: 'shipment-label-flow', cfg: [httpReq('Carrier_API', 'carrier')], yaml: { ...mqY, ...hostY('carrier') }, cfgRef: '<anypoint-mq:config name="MQ_Config"', yamlKey: 'mq: url:' },
  'p-db-console-blocking': { flow: 'refund-flow', cfg: [dbMs('Orders_DB'), httpReq('Payment_Provider', 'payments')], yaml: { ...dbY('Orders', 'svc_orders'), ...hostY('payments') }, cfgRef: '<db:config name="Orders_DB"', yamlKey: 'db: host:' },
  'p-db-console-plan': { flow: 'settlement-flow', cfg: [dbMs('Orders_DB'), fileCfg('Finance_Files', 'finance')], yaml: { ...dbY('Orders', 'svc_orders'), ...dirY('finance', '/mnt/finance') }, cfgRef: '<db:config name="Orders_DB"', yamlKey: 'db: host:' },
}

// ---- what Run and Debug runs against: the backend of each lab, the failure cases, requests and the runs of the fixed project
const secure = (...k) => Object.fromEntries(k.map((x) => [`secure::${x}.password`, 'lab-password']))
const mqProps = { 'secure::mq.clientSecret': 'lab-secret' }
const table = (key, rows) => ({ key, rows })
const nightly = (flow) => ({ schedule: { flow } })
const file = (path, content) => ({ file: { path, content } })
const mq = (destination, payload, more) => ({ message: { kind: 'mq', destination, payload, ...more } })
const get = (path) => ({ http: { method: 'GET', path } })
const dbDown = { label: 'The database is down', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } }
const answers = (path, respond, more) => ({ systems: { http: [{ method: 'POST', path, respond, ...more }] } })
const unavailable = { status: 503, body: { message: 'Unavailable' } }
const req = (label, trigger) => (trigger.http ? { label, http: trigger.http } : { label, trigger })
const run = (label, trigger, expect, c) => ({ label, ...(c && { case: c }), trigger, expect })

const RECEIPT = file('/in/receipts-0412.csv', 'sku,warehouse,received\nBM-1001,AMS,40\nBM-1002,AMS,12\n')
const RTM = file('/in/stock-rtm.csv', 'sku,warehouse,available\nBM-1001,RTM,25\nBM-1002,RTM,8\nBM-1003,RTM,60\n')
const RTM_HALF = file('/in/stock-rtm.csv', 'sku,warehouse,available\nBM-1001,RTM,25\n')
const POS = 'store,till,sku,qty,amount\nAMS01,1,BM-1001,2,19.90\nRTM02,3,BM-1002,1,5.50\n'
const MEMBERS = 'memberId,name,email,store,joined\nM-1,Anna Visser,anna@example.com,AMS01,2026-03-14\nM-2,Bram Smit,bram@example.com,RTM02,2026-05-02\n'
const status = (s, sequence) => mq('order-status', { orderId: 'BM-9001', status: s, sequence })
const INVOICE = mq('invoice-events', { invoice: 'INV-5001', customer: 'C-100', amount: 120.5 })
const LABEL = mq('shipment-requests', { order: 'BM-7001', address: { street: 'Kade 4', city: 'Rotterdam' }, parcels: 2 })
const CUT_LABEL = mq('shipment-requests', '{"order":"BM-7002","address":{"street":"Ka', { mime: 'application/json' })
// given as rows, so that the price with a decimal comma stays one value
const PRICES = [{ sku: 'BM-1001', supplier: 'Noordhout', price: '12.50' }, { sku: 'BM-2001', supplier: 'Vanderberg', price: '29,17' }]

const SIM = {
  'p-files-sftp-double-pickup': {
    scenario: { systems: { db: { tables: { stock: table('sku', [{ sku: 'BM-1001', on_hand: 100 }, { sku: 'BM-1002', on_hand: 30 }]) } } }, properties: secure('sftp', 'db') },
    cases: [{ label: 'The other replica booked this file already', patch: { systems: { objectStore: { Receipt_Store: { 'receipts-0412.csv': true } } } } }],
    requests: [req('A goods receipt file arrives', RECEIPT), req('A second receipt file arrives', file('/in/receipts-0413.csv', 'sku,warehouse,received\nBM-1001,AMS,5\n'))],
    runs: [
      run('A new file is booked', RECEIPT, { logHas: 'Read receipts-0412\\.csv' }),
      run('A booked file is skipped', RECEIPT, { logHas: 'Skipped receipts-0412\\.csv', handled: 'DUPLICATE_MESSAGE' }, 'The other replica booked this file already'),
    ],
  },
  'p-files-sftp-partial-file': {
    scenario: {
      systems: { db: { tables: { stock_level: table(['sku', 'warehouse'], [{ sku: 'BM-1001', warehouse: 'RTM', available: 10 }, { sku: 'BM-1002', warehouse: 'RTM', available: 5 }, { sku: 'BM-1003', warehouse: 'RTM', available: 0 }]) } } },
      properties: secure('sftp', 'db'),
    },
    cases: [dbDown],
    requests: [req('The whole Rotterdam file', RTM), req('The file as it is halfway through the upload', RTM_HALF)],
    runs: [
      run('The whole file is loaded', RTM, { logHas: 'Loading stock-rtm\\.csv' }),
      run('A database outage is reported', RTM, { logHas: 'DB:CONNECTIVITY' }, dbDown.label),
    ],
  },
  'p-files-sftp-archive': {
    scenario: {
      systems: {
        files: { '/in/stock-ams.csv': 'sku,warehouse,available\nBM-1001,AMS,25\n', '/archive/stock-ams.csv': 'sku,warehouse,available\nBM-1001,AMS,20\n' },
        http: [{ method: 'POST', path: '/stock/levels', respond: { status: 200, body: { accepted: true } } }],
      },
      properties: secure('sftp'),
    },
    cases: [
      { label: 'The file has a bad number', patch: { systems: { files: { '/in/stock-ams.csv': 'sku,warehouse,available\nBM-1001,AMS,twenty\n' } } } },
      { label: 'The stock service answers 503', patch: answers('/stock/levels', unavailable) },
    ],
    requests: [req('Run the poll', nightly('stock-archive-flow')), req('Send the poll once more', nightly('stock-archive-flow'))],
    runs: [
      run('A corrected file is posted and archived', nightly('stock-archive-flow'), { logHas: 'flow=log-with-correlation-id' }),
      run('A file with a bad number goes to /error', nightly('stock-archive-flow'), { handled: 'MULE:EXPRESSION' }, 'The file has a bad number'),
      run('A service outage is reported', nightly('stock-archive-flow'), { logHas: 'HTTP:SERVICE_UNAVAILABLE' }, 'The stock service answers 503'),
    ],
  },
  'p-files-large-oom': {
    scenario: { systems: { files: { '/in/pos-sales.csv': POS } }, properties: secure('sftp') },
    cases: [{ label: 'The sales file has not arrived', patch: { systems: { files: { '/in/pos-sales.csv': null } } } }],
    requests: [req('Run the night job', nightly('pos-sales-flow')), req('Run the night job once more', nightly('pos-sales-flow'))],
    runs: [
      run('The sales are written', nightly('pos-sales-flow'), { logHas: 'flow=log-with-correlation-id' }),
      run('A missing file is reported', nightly('pos-sales-flow'), { logHas: 'SFTP:ILLEGAL_PATH' }, 'The sales file has not arrived'),
    ],
  },
  'p-files-batch-failed-records': {
    scenario: { systems: { files: { '/in/loyalty-members.csv': MEMBERS }, http: [{ method: 'POST', path: '/members/bulk', respond: { status: 200, body: { ok: true } } }] }, properties: secure('sftp') },
    cases: [{ label: 'The CRM answers 503', patch: answers('/members/bulk', unavailable) }],
    requests: [req('Run the member load', nightly('loyalty-members-flow')), req('Run the member load once more', nightly('loyalty-members-flow'))],
    runs: [
      run('All members load', nightly('loyalty-members-flow'), { logHas: 'Loaded 2, failed 0' }),
      run('Failed members are counted and kept', nightly('loyalty-members-flow'), { logHas: 'Loaded 0, failed 2' }, 'The CRM answers 503'),
    ],
  },
  'p-files-ftp-mode': {
    scenario: {
      systems: { files: { '/export/sales-ams.txt': 'STORE|DATE|TOTAL\nAMS01|2026-11-12|1520.40\n', '/export/receipts.zip': 'PK-receipt-scans' }, db: { tables: { daily_sales: table(['store', 'day'], []) } } },
      properties: secure('ftp', 'db'),
    },
    cases: [{ label: 'The receipt ZIP is missing', patch: { systems: { files: { '/export/receipts.zip': null } } } }],
    requests: [req('Run the import', nightly('sales-import-flow')), req('Run the import once more', nightly('sales-import-flow'))],
    runs: [
      run('The totals and the ZIP are read', nightly('sales-import-flow'), { logHas: 'flow=log-with-correlation-id' }),
      run('A missing ZIP is reported', nightly('sales-import-flow'), { logHas: 'FTP:ILLEGAL_PATH' }, 'The receipt ZIP is missing'),
    ],
  },
  'p-batch-monitor-step': {
    scenario: { systems: { files: { 'products/nightly.csv': PRICES }, db: { tables: { product_price: table('sku', []), product_sync_rejects: table('sku', []) } } }, properties: secure('db') },
    cases: [{ label: 'A price that is not a number', patch: { systems: { files: { 'products/nightly.csv': [PRICES[0], { sku: 'BM-3001', supplier: 'Kuiper', price: 'unknown' }] } } } }],
    requests: [req('Run the price sync', nightly('product-sync-flow')), req('Run the price sync once more', nightly('product-sync-flow'))],
    runs: [
      run('Both suppliers are synced', nightly('product-sync-flow'), { logHas: 'Synced 2' }),
      run('A bad price fails only its own record', nightly('product-sync-flow'), { logHas: 'Synced 1' }, 'A price that is not a number'),
    ],
  },
  'p-db-sql-deadlock': {
    scenario: {
      systems: {
        db: { tables: { orders: table('order_id', [{ order_id: 'BM-1', status: 'NEW', reserved: 0 }]), stock: table('order_id', [{ order_id: 'BM-1', on_hand: 5, reserved: 0 }]) } },
        http: [{ method: 'POST', path: '/capture', respond: { status: 200, body: { captured: true } } }],
      },
      properties: secure('db'),
    },
    cases: [
      { label: 'SQL Server picks the call as deadlock victim', patch: { systems: { db: { failWhen: [{ match: 'UPDATE dbo.stock', description: 'Transaction was deadlocked on lock resources and has been chosen as the deadlock victim. Error 1205.' }] } } } },
      { label: 'The stock update breaks a constraint', patch: { systems: { db: { failWhen: [{ match: 'UPDATE dbo.stock', description: 'The UPDATE statement conflicted with a CHECK constraint. Error 547.' }] } } } },
    ],
    requests: [req('Pay order BM-1', get('/payments/BM-1')), req('Reserve stock for order BM-1', get('/reservations/BM-1'))],
    runs: [
      run('A payment goes through', get('/payments/BM-1'), { status: 200 }),
      run('A reservation goes through', get('/reservations/BM-1'), { status: 200 }),
      run('A victim is tried again', get('/payments/BM-1'), { status: 500, logHas: 'attempt 4 of 4' }, 'SQL Server picks the call as deadlock victim'),
      run('Another error ends the call at once', get('/payments/BM-1'), { status: 500, logHas: 'Error 547', handled: 'DB:QUERY_EXECUTION' }, 'The stock update breaks a constraint'),
    ],
  },
  'p-db-oracle-paging': {
    scenario: {
      systems: { db: { tables: { customers: table('customer_id', [{ customer_id: 2, name: 'Bram Smit', email: 'bram@example.com', country: 'NL' }, { customer_id: 1, name: 'Anna Visser', email: 'anna@example.com', country: 'NL' }]) } } },
      properties: secure('db'),
    },
    cases: [dbDown],
    requests: [req('Run the export', nightly('customer-export-flow')), req('Run the export once more', nightly('customer-export-flow'))],
    runs: [
      run('The customers are exported', nightly('customer-export-flow'), { logHas: 'flow=log-with-correlation-id' }),
      run('A database outage is reported', nightly('customer-export-flow'), { logHas: 'DB:CONNECTIVITY' }, dbDown.label),
    ],
  },
  'p-db-bulk-insert': {
    scenario: { systems: { files: { 'prices/nightly.csv': 'sku,price\nBM-1001,9.95\nBM-1002,4.50\nBM-1003,12.00\n' }, db: { tables: { prices: table('sku', []) } } }, properties: secure('db') },
    cases: [{ label: 'One row has a SKU that is there already', patch: { systems: { files: { 'prices/nightly.csv': 'sku,price\nBM-1001,9.95\nBM-1001,9.99\nBM-1003,12.00\n' } } } }],
    requests: [req('Run the price import', nightly('price-import-flow')), req('Run the price import once more', nightly('price-import-flow'))],
    runs: [
      run('The file is loaded', nightly('price-import-flow'), { logHas: 'flow=log-with-correlation-id' }),
      run('Only the bad row is rejected', nightly('price-import-flow'), { logHas: 'Rejected BM-1001', handled: 'DB:QUERY_EXECUTION' }, 'One row has a SKU that is there already'),
    ],
  },
  'p-mq-fifo-order': {
    scenario: { systems: { db: { tables: { order_status: table('order_id', [{ order_id: 'BM-9001', status: 'shipped', sequence: 3 }]) } } }, properties: { ...mqProps, ...secure('db') } },
    cases: [dbDown],
    requests: [req('The late paid event', status('paid', 2)), req('The shipped event', status('shipped', 3))],
    runs: [
      run('A late event is taken', status('paid', 2), { logHas: 'Order BM-9001 is paid' }),
      run('A database outage fails the message', status('shipped', 3), { logHas: 'DB:CONNECTIVITY' }, dbDown.label),
    ],
  },
  'p-mq-dlq-redrive': {
    scenario: { systems: { http: [{ method: 'POST', path: '/invoices', respond: { status: 201, body: { created: true } } }] }, properties: mqProps },
    cases: [
      { label: 'Billing answers 503', patch: answers('/invoices', unavailable) },
    ],
    requests: [req('Invoice INV-5001 arrives', INVOICE), req('Invoice INV-5002 arrives', mq('invoice-events', { invoice: 'INV-5002', customer: 'C-101', amount: 80 }))],
    runs: [
      run('A new invoice is created', INVOICE, { logHas: 'Created INV-5001' }),
      run('A failed call fails the delivery', INVOICE, { logHas: 'HTTP:SERVICE_UNAVAILABLE' }, 'Billing answers 503'),
    ],
  },
  'p-mq-poison': {
    scenario: { systems: { http: [{ method: 'POST', path: '/labels', respond: { status: 201, body: { order: 'BM-7001', labelId: 'L-1' } } }] }, properties: mqProps },
    cases: [{ label: 'The carrier is down', patch: { systems: { http: [{ method: 'POST', path: '/labels', respond: { fault: 'CONNECTIVITY' } }] } } }],
    requests: [req('A good shipment request', LABEL), req('The cut off message', CUT_LABEL)],
    runs: [
      run('A label is created', LABEL, { logHas: 'Label created for BM-7001' }),
      run('The cut off message is logged and acknowledged', CUT_LABEL, { logHas: 'not retried', handled: 'MULE:EXPRESSION' }),
      run('A carrier outage is not swallowed', LABEL, { handled: 'HTTP:CONNECTIVITY' }, 'The carrier is down'),
    ],
  },
  'p-db-console-blocking': {
    scenario: {
      systems: {
        db: { tables: { orders: table('order_id', [{ order_id: 'BM-1', status: 'PAID' }]), stock: table('order_id', [{ order_id: 'BM-1', on_hand: 4 }]) } },
        http: [{ method: 'POST', path: '/refunds', respond: { status: 200, body: { refunded: true } } }],
      },
      properties: secure('db'),
    },
    cases: [{ label: 'The payment provider does not answer', patch: answers('/refunds', { status: 200, body: {} }, { latencyMs: 60000 }) }],
    requests: [req('Refund order BM-1', get('/refunds/BM-1')), req('Refund an unknown order', get('/refunds/BM-99'))],
    runs: [
      run('A refund is accepted', get('/refunds/BM-1'), { status: 200, bodyHas: 'BM-1.*accepted' }),
      run('A silent provider ends with a timeout', get('/refunds/BM-1'), { status: 500, logHas: 'HTTP:TIMEOUT' }, 'The payment provider does not answer'),
    ],
  },
  'p-db-console-plan': {
    scenario: {
      systems: { db: { tables: { order_lines: table('line_id', [{ line_id: 1, order_id: 'BM-1', sku: 'BM-1001', qty: 2, amount: 19.9, shipped_at: '2026-11-12T14:05:00' }, { line_id: 2, order_id: 'BM-2', sku: 'BM-1002', qty: 1, amount: 5.5, shipped_at: '2026-11-10T09:00:00' }]) } } },
      properties: secure('db'),
    },
    cases: [dbDown],
    requests: [req('Run the settlement', nightly('settlement-flow')), req('Run the settlement once more', nightly('settlement-flow'))],
    runs: [
      run('The settlement file is written', nightly('settlement-flow'), { logHas: 'flow=log-with-correlation-id' }),
      run('A database outage is reported', nightly('settlement-flow'), { logHas: 'DB:CONNECTIVITY' }, dbDown.label),
    ],
  },
}

export const FIX = Object.fromEntries(Object.entries(RAW).map(([id, e]) => [id, { ...upgrade(e, EXTRA[id]), ...SIM[id] }]))
