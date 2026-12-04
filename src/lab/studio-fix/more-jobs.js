// Studio fix tasks of more labs. See studio-fix.js for the shape of an entry.

const OPEN = 'Open Anypoint Studio from the console menu, under Lab tools. The project'

// p-job-db
const DB_BROKEN = `<db:config name="Orders_SQL_Config">
  <db:mssql-connection host="sql01.brightmart.lab" port="1443" databaseName="Orders" user="mule_etl" password="Nightly-2026"/>
</db:config>

<flow name="nightly-load-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 2 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <db:select config-ref="Orders_SQL_Config">
    <db:sql>SELECT order_id, customer_id, total FROM orders WHERE order_date = CAST(GETDATE() - 1 AS DATE)</db:sql>
  </db:select>
  <logger level="INFO" message="#['Loaded ' ++ sizeOf(payload) ++ ' orders']"/>
</flow>`

const DB_FIXED = DB_BROKEN.replace('host="sql01.brightmart.lab" port="1443"', 'host="\${db.host}" port="\${db.port}"')
  .replace('user="mule_etl" password="Nightly-2026"', 'user="\${db.user}" password="\${secure::db.password}"')

// p-job-overlap
const OVERLAP_BROKEN = `<flow name="price-sync-flow">
  <scheduler disallowConcurrentExecution="true"><scheduling-strategy><fixed-frequency frequency="10" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <logger level="INFO" message="Price sync started"/>
  <http:request method="GET" config-ref="Pricing_Config" path="/prices" responseTimeout="600000"/>
  <foreach>
    <db:update config-ref="Catalog_DB_Config">
      <db:sql>UPDATE catalog SET price = :price WHERE sku = :sku</db:sql>
      <db:input-parameters>#[{ sku: payload.sku, price: payload.price }]</db:input-parameters>
    </db:update>
  </foreach>
  <logger level="INFO" message="Price sync finished"/>
</flow>`

const OVERLAP_FIXED = OVERLAP_BROKEN.replace('frequency="10"', 'frequency="20"')

// p-job-timezone
const ZONE_BROKEN = `<flow name="store-report-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 6 * * ?"/></scheduling-strategy></scheduler>
  <db:select config-ref="Stores_DB_Config">
    <db:sql>SELECT store_id, SUM(total) AS total FROM sales WHERE sale_date = CAST(GETDATE() AS DATE) GROUP BY store_id</db:sql>
  </db:select>
  <email:send config-ref="Mail_SMTP_Config" fromAddress="reports@brightmart.example" subject="Store report"/>
  <logger level="INFO" message="Store report sent"/>
</flow>`

const ZONE_FIXED = ZONE_BROKEN.replace('<cron expression="0 0 6 * * ?"/>', '<cron expression="0 0 6 * * ?" timeZone="Asia/Kolkata"/>')

// p-job-dlq
const DLQ_BROKEN = `<http:request-config name="ERP_Config">
  <http:request-connection host="erp.brightmart.lab" port="443" protocol="HTTPS"/>
</http:request-config>

<flow name="order-events-flow">
  <anypoint-mq:subscriber config-ref="MQ_Config" destination="\${queue.name}" acknowledgementMode="MANUAL"/>
  <logger level="INFO" message="#['Creating order ' ++ payload.orderId]"/>
  <http:request method="POST" config-ref="ERP_Config" path="/v1/orders"/>
  <anypoint-mq:ack config-ref="MQ_Config" acknowledgementToken="#[attributes.ackToken]"/>
  <logger level="INFO" message="#['Order ' ++ payload.orderId ++ ' created in the ERP']"/>
</flow>`

const DLQ_FIXED = DLQ_BROKEN.replace('path="/v1/orders"', 'path="/v2/orders"')

// p-job-sftp
const SFTP_BROKEN = `<sftp:config name="Vendor_SFTP_Config">
  <sftp:connection host="sftp.vendor.example" port="22" username="brightmart" password="Vendor-Old-10"/>
</sftp:config>

<flow name="vendor-upload-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="1" timeUnit="HOURS"/></scheduling-strategy></scheduler>
  <logger level="INFO" message="Sending purchase orders"/>
  <sftp:write config-ref="Vendor_SFTP_Config" path="#['/inbound/po-' ++ now() as String {format: 'yyyyMMddHHmm'} ++ '.csv']"/>
  <logger level="INFO" message="Purchase orders sent"/>
</flow>`

const SFTP_FIXED = SFTP_BROKEN.replace('host="sftp.vendor.example" port="22" username="brightmart" password="Vendor-Old-10"', 'host="\${sftp.host}" port="22" username="\${sftp.user}" password="\${secure::sftp.password}"')

// p-fail-scheduler-twice
const TWICE_BROKEN = `<flow name="invoice-mail-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 1 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <db:select config-ref="Invoices_DB_Config">
    <db:sql>SELECT invoice_id, customer_email, total FROM invoices WHERE status = 'OPEN'</db:sql>
  </db:select>
  <foreach>
    <email:send config-ref="Mail_SMTP_Config" fromAddress="billing@brightmart.example" subject="Your invoice"/>
  </foreach>
  <logger level="INFO" message="Invoices mailed"/>
</flow>`

const TWICE_FIXED = `<os:object-store name="Sent_Invoices_Store" persistent="true" entryTtl="7" entryTtlUnit="DAYS"/>

<flow name="invoice-mail-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 1 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <db:select config-ref="Invoices_DB_Config">
    <db:sql>SELECT invoice_id, customer_email, total FROM invoices WHERE status = 'OPEN'</db:sql>
  </db:select>
  <foreach>
    <try>
      <idempotent-message-validator idExpression="#[payload.invoice_id]" objectStore="Sent_Invoices_Store"/>
      <email:send config-ref="Mail_SMTP_Config" fromAddress="billing@brightmart.example" subject="Your invoice"/>
      <error-handler>
        <on-error-continue type="MULE:DUPLICATE_MESSAGE">
          <logger level="WARN" message="#['Invoice ' ++ payload.invoice_id ++ ' was mailed before, skipped']"/>
        </on-error-continue>
      </error-handler>
    </try>
  </foreach>
  <logger level="INFO" message="Invoices mailed"/>
</flow>`

// p-hyb-cluster-scheduler
const HYB_BROKEN = `<flow name="invoice-mail-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 1 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <db:select config-ref="Invoices_DB_Config">
    <db:sql>SELECT invoice_id, customer_email, total FROM invoices WHERE status = 'OPEN'</db:sql>
  </db:select>
  <foreach>
    <email:send config-ref="Mail_SMTP_Config" fromAddress="billing@brightmart.example" subject="Your invoice"/>
  </foreach>
  <logger level="INFO" message="Invoices mailed"/>
</flow>`

const HYB_FIXED = `<os:object-store name="Sent_Invoices_Store" persistent="true"/>

<flow name="invoice-mail-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 1 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <db:select config-ref="Invoices_DB_Config">
    <db:sql>SELECT invoice_id, customer_email, total FROM invoices WHERE status = 'OPEN'</db:sql>
  </db:select>
  <foreach>
    <try>
      <os:store key="#[payload.invoice_id]" objectStore="Sent_Invoices_Store" failIfPresent="true">
        <os:value>#[now()]</os:value>
      </os:store>
      <email:send config-ref="Mail_SMTP_Config" fromAddress="billing@brightmart.example" subject="Your invoice"/>
      <error-handler>
        <on-error-continue type="OS:KEY_ALREADY_EXISTS">
          <logger level="WARN" message="#['Invoice ' ++ payload.invoice_id ++ ' was mailed before, skipped']"/>
        </on-error-continue>
      </error-handler>
    </try>
  </foreach>
  <logger level="INFO" message="Invoices mailed"/>
</flow>`

export const FIX = {
  'p-job-db': {
    after: 'Find the cause',
    app: 'orders-nightly-load',
    how: `${OPEN} orders-nightly-load is open. The Task tab names the properties of the application. Open the flow in Configuration XML and read the database connection: ask which values the platform can change without a new build. The lines of the list tick when the project meets them.`,
    brief: 'orders-nightly-load copies the orders of yesterday from SQL Server at 02:00. Last night it failed with DB:CONNECTIVITY because the port was refused. The team had to guess where the port is set, and the password is readable in the XML.\n\nThe application has the properties `db.host`, `db.port`, `db.user` and the protected property `db.password`. Make the database connection take every value from them, so the port is changed in Runtime Manager and not in the code. Keep the schedule at 02:00 and the query.',
    xml: DB_BROKEN,
    fixed: DB_FIXED,
    checks: [
      { label: 'The host comes from db.host', has: 'host="\\$\\{db\\.host\\}"' },
      { label: 'The port comes from db.port', has: 'port="\\$\\{db\\.port\\}"' },
      { label: 'The password comes from the protected property db.password', has: 'password="\\$\\{secure::db\\.password\\}"' },
      { label: 'No port number or password is written in the connection', not: '<db:mssql-connection[^>]*(port="\\d|password="[^$])' },
      { label: 'The job still runs at 02:00', has: 'expression="0 0 2 \\* \\* \\?"' },
    ],
  },
  'p-job-overlap': {
    after: 'Choose a fix',
    app: 'price-sync',
    how: `${OPEN} price-sync is open. The Task tab gives the time one run takes. Open the flow in Configuration XML and read the scheduler: compare the interval with the length of a run, and think about what the protection against two runs at once does. The lines of the list tick when the project meets them.`,
    brief: 'price-sync should start every 10 minutes, but a run now takes 14 minutes, so every second start is skipped and prices arrive late. A teammate wants to switch the protection against two runs at the same time off. Two runs would write the same prices at once, so that protection stays.\n\nChange the schedule so that a run is always finished before the next start, with the run length of 14 minutes. Keep the unit in minutes.',
    xml: OVERLAP_BROKEN,
    fixed: OVERLAP_FIXED,
    checks: [
      { label: 'The interval is longer than a run of 14 minutes', has: '<fixed-frequency(?=[^>]*frequency="(1[5-9]|[2-9]\\d|\\d{3,})")(?=[^>]*timeUnit="MINUTES")' },
      { label: 'The protection against two runs at once stays', has: '<scheduler[^>]*disallowConcurrentExecution="true"' },
      { label: 'The protection is not switched off', not: 'disallowConcurrentExecution="false"' },
      { label: 'The flow still updates the catalogue', has: '<db:update[^>]*config-ref="Catalog_DB_Config"' },
    ],
  },
  'p-job-timezone': {
    after: 'Find the cause',
    app: 'store-report',
    how: `${OPEN} store-report is open. The Task tab says where the stores are. Open the flow in Configuration XML and read the cron scheduler: ask in which time zone the expression is read when nothing says so. The lines of the list tick when the project meets them.`,
    brief: 'store-report must be mailed at 06:00 in Kolkata. It arrives at 11:30 there, because the cron expression is read in UTC.\n\nMake the scheduler fire at 06:00 Kolkata time. Keep the expression `0 0 6 * * ?`, because a fixed shift of the hour in the expression breaks when daylight saving time changes somewhere else.',
    xml: ZONE_BROKEN,
    fixed: ZONE_FIXED,
    checks: [
      { label: 'The scheduler has the time zone Asia/Kolkata', has: '<cron[^>]*timeZone="Asia/Kolkata"' },
      { label: 'The expression still reads 06:00', has: '<cron[^>]*expression="0 0 6 \\* \\* \\?"' },
      { label: 'The hour is not shifted in the expression', not: 'expression="0 30 0 ' },
      { label: 'The flow still sends the report', has: '<email:send[^>]*config-ref="Mail_SMTP_Config"' },
    ],
  },
  'p-job-dlq': {
    after: 'Find the cause',
    app: 'order-events-consumer',
    how: `${OPEN} order-events-consumer is open. The Task tab says what the ERP release changed. Open the flow in Configuration XML and read the request that creates the order: the messages in the dead letter queue are fine, so look at where the request goes. The lines of the list tick when the project meets them.`,
    brief: 'order-events-consumer takes orders from the queue and creates them in the ERP. Since the ERP release this morning every call is answered with 404, each order is delivered 10 times and then lands in the dead letter queue. The ERP retired version 1 of its API and serves version 2.\n\nMake the flow call the version the ERP serves now. Keep the queue name from the property and acknowledge the message only after the ERP has created the order.',
    xml: DLQ_BROKEN,
    fixed: DLQ_FIXED,
    checks: [
      { label: 'The flow calls version 2 of the ERP', has: '<http:request[^>]*path="/v2/orders"' },
      { label: 'The retired version 1 is not called any more', not: '/v1/' },
      { label: 'The queue name still comes from the property', has: '<anypoint-mq:subscriber[^>]*destination="\\$\\{queue\\.name\\}"' },
      { label: 'The message is acknowledged after the request', has: '<http:request[^>]*/> <anypoint-mq:ack' },
    ],
  },
  'p-job-sftp': {
    after: 'Find the new password',
    app: 'vendor-sftp-upload',
    how: `${OPEN} vendor-sftp-upload is open. The Task tab names the properties of the application. Open the flow in Configuration XML and read the SFTP connection: the vendor will rotate the password again, so ask where that value should live. The lines of the list tick when the project meets them.`,
    brief: 'vendor-sftp-upload sends purchase orders every hour. Since 07:00 every run fails with SFTP:INVALID_CREDENTIALS because the vendor rotated the password. The old password is written in the XML and everybody who opens the project can read it.\n\nThe application has the properties `sftp.host` and `sftp.user` and the protected property `sftp.password`. Make the connection take host, user and password from them, so the next rotation is a change in Runtime Manager and not in the code. Keep the hourly schedule.',
    xml: SFTP_BROKEN,
    fixed: SFTP_FIXED,
    checks: [
      { label: 'The password comes from the protected property sftp.password', has: 'password="\\$\\{secure::sftp\\.password\\}"' },
      { label: 'The host comes from sftp.host', has: 'host="\\$\\{sftp\\.host\\}"' },
      { label: 'The user comes from sftp.user', has: 'username="\\$\\{sftp\\.user\\}"' },
      { label: 'No password is written in the connection', not: '<sftp:connection[^>]*password="[^$]' },
      { label: 'The job still runs every hour', has: '<fixed-frequency[^>]*frequency="1"[^>]*timeUnit="HOURS"' },
    ],
  },
  'p-fail-scheduler-twice': {
    after: 'Other fixes',
    app: 'invoice-mailer',
    how: `${OPEN} invoice-mailer is open. The Task tab says what Finance needs. Clustering is the fix in the console, but a run can still repeat when a node fails over: open the flow in Configuration XML and ask what stops the second mail of an invoice that was already sent. The lines of the list tick when the project meets them.`,
    brief: 'invoice-mailer emails the open invoices at 01:00. After the API went to 2 replicas without clustering, every customer got each invoice twice, because each replica ran the schedule. Clustering is switched on in Runtime Manager. The flow must also be safe when it runs twice, for example after a new primary replica takes over.\n\nKeep a marker for each invoice in a persistent Object Store, so an invoice that was mailed before is skipped and logged and the other invoices go on. Keep the schedule and the mail.',
    xml: TWICE_BROKEN,
    fixed: TWICE_FIXED,
    checks: [
      { label: 'A persistent Object Store keeps the sent invoices', has: '<os:object-store[^>]*persistent="true"' },
      { label: 'The invoice ID decides whether an invoice was sent', has: '<idempotent-message-validator[^>]*idExpression="#\\[payload\\.invoice_id\\]"' },
      { label: 'The check comes before the mail is sent', has: '<idempotent-message-validator[^>]*/>\\s*<email:send' },
      { label: 'A duplicate is skipped and the loop goes on', has: '<on-error-continue[^>]*type="MULE:DUPLICATE_MESSAGE"' },
      { label: 'The schedule at 01:00 stays', has: 'expression="0 0 1 \\* \\* \\?"' },
    ],
  },
  'p-hyb-cluster-scheduler': {
    after: 'Which node runs it',
    app: 'invoice-mailer',
    how: `${OPEN} invoice-mailer is open. The Task tab says what Finance needs. The cluster makes the primary node run the schedule, and a run can repeat when a new primary takes over. Open the flow in Configuration XML and ask what the nodes share that can remember a mailed invoice. The lines of the list tick when the project meets them.`,
    brief: 'invoice-mailer runs on the two servers of Brightmart and emails the open invoices at 01:00. Customers got each invoice twice while the servers were a server group. In a cluster the nodes share Object Store data, and the flow must use it: a run that repeats after a failover must not mail an invoice a second time.\n\nWrite a marker for each invoice into a persistent Object Store before the mail goes out, and fail when the marker is already there. An invoice that was mailed before is skipped and logged, and the other invoices go on. Keep the schedule and the mail.',
    xml: HYB_BROKEN,
    fixed: HYB_FIXED,
    checks: [
      { label: 'A persistent Object Store keeps the sent invoices', has: '<os:object-store[^>]*persistent="true"' },
      { label: 'The marker of an invoice is stored under its ID and fails when present', has: '<os:store(?=[^>]*key="#\\[payload\\.invoice_id\\]")(?=[^>]*failIfPresent="true")' },
      { label: 'A duplicate is skipped and the loop goes on', has: '<on-error-continue[^>]*type="OS:KEY_ALREADY_EXISTS"' },
      { label: 'The marker is written before the mail is sent', has: '</os:store>\\s*<email:send' },
      { label: 'The schedule at 01:00 stays', has: 'expression="0 0 1 \\* \\* \\?"' },
    ],
  },
}
