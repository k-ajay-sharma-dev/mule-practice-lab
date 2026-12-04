// Studio fix tasks of the labs of Failed jobs and API operations. See studio-fix.js for the shape of an entry.
// Every entry is a small project: the main file, global.xml, common.xml and config.yaml (built by upgrade in failures.js).
import { upgrade } from './failures.js'

const OOM_BROKEN = `<file:config name="Catalog_Share_Config">
  <file:connection workingDir="\${share.dir}"/>
</file:config>

<flow name="catalog-load-flow">
  <scheduler><scheduling-strategy><cron expression="0 15 4 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <logger level="INFO" message="Reading the catalogue file"/>
  <file:read config-ref="Catalog_Share_Config" path="catalog/catalogue.csv" outputMimeType="application/csv">
    <repeatable-in-memory-stream initialBufferSize="512" bufferSizeIncrement="512" maxBufferSize="2048" bufferUnit="MB"/>
  </file:read>
  <ee:transform doc:name="Rows to the catalogue shape">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map (row) -> { sku: row.sku, name: row.name, price: row.price as Number }]]></ee:set-payload></ee:message>
  </ee:transform>
  <db:bulk-insert config-ref="Catalog_DB_Config"><db:sql>INSERT INTO catalogue (sku, name, price) VALUES (:sku, :name, :price)</db:sql></db:bulk-insert>
</flow>`

const OOM_FIXED = OOM_BROKEN.replace(
  '<repeatable-in-memory-stream initialBufferSize="512" bufferSizeIncrement="512" maxBufferSize="2048" bufferUnit="MB"/>',
  '<repeatable-file-store-stream inMemorySize="512" bufferUnit="KB"/>',
)

const BATCH_BROKEN = `<flow name="invoice-batch-flow">
  <scheduler><scheduling-strategy><cron expression="0 30 1 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <file:read config-ref="Invoice_Share_Config" path="invoices/invoices.csv" outputMimeType="application/csv"/>
  <ee:transform doc:name="Rows to invoices">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map (row) -> {
  number: row.number,
  customer: row.customer,
  issued: row.issued as Date {format: "MM/dd/yyyy"},
  total: row.total as Number
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <batch:job jobName="invoice-load-job" maxFailedRecords="0" blockSize="100">
    <batch:process-records>
      <batch:step name="insert-invoice-step">
        <db:insert config-ref="ERP_DB_Config"><db:sql>INSERT INTO invoices (number, customer, issued, total) VALUES (:number, :customer, :issued, :total)</db:sql><db:input-parameters>#[payload]</db:input-parameters></db:insert>
      </batch:step>
    </batch:process-records>
    <batch:on-complete>
      <logger level="INFO" message="#['Finished: $(payload.processedRecords) processed, $(payload.successfulRecords) successful, $(payload.failedRecords) failed']"/>
    </batch:on-complete>
  </batch:job>
</flow>`

const BATCH_FIXED = BATCH_BROKEN.replace('maxFailedRecords="0"', 'maxFailedRecords="-1"').replace(
  `    <batch:process-records>
      <batch:step name="insert-invoice-step">
        <db:insert config-ref="ERP_DB_Config"><db:sql>INSERT INTO invoices (number, customer, issued, total) VALUES (:number, :customer, :issued, :total)</db:sql><db:input-parameters>#[payload]</db:input-parameters></db:insert>
      </batch:step>
    </batch:process-records>`,
  `    <batch:process-records>
      <batch:step name="insert-invoice-step">
        <db:insert config-ref="ERP_DB_Config"><db:sql>INSERT INTO invoices (number, customer, issued, total) VALUES (:number, :customer, :issued, :total)</db:sql><db:input-parameters>#[payload]</db:input-parameters></db:insert>
      </batch:step>
      <batch:step name="log-rejects-step" acceptPolicy="ONLY_FAILURES">
        <logger level="WARN" message="#['Invoice rejected: $(payload.number)']"/>
      </batch:step>
    </batch:process-records>`,
)

const RAW = {
  'p-job-batch': {
    after: 'Read the stop',
    app: 'invoice-batch',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project invoice-batch is open, and the Task tab tells what the nightly run must do. Open the flow in Configuration XML and read the settings of the batch job and its steps. Change them so that one bad invoice no longer ends the whole instance, and so that the bad ones are not silent.',
    brief: 'invoice-batch loads 500 invoices at 01:30. The log says 100 processed, 98 successful, 2 failed, and the other 400 invoices were never tried.\n\nFinance wants every good invoice loaded, and a trace of each invoice that was rejected. Look at the batch job element and at the steps inside it, and change the flow so that it does both. Keep the insert step as it is.',
    xml: BATCH_BROKEN,
    fixed: BATCH_FIXED,
    checks: [
      { label: 'A failed record does not stop the job instance', has: '<batch:job[^>]*maxFailedRecords="-1"' },
      { label: 'The limit of failed records is not zero', not: 'maxFailedRecords="0"' },
      { label: 'A step runs only for the records that failed', has: '<batch:step[^>]*acceptPolicy="ONLY_FAILURES"' },
      { label: 'The insert step is still in the job', has: '<batch:step[^>]*>.*<db:insert' },
    ],
  },
  'p-job-oom': {
    after: 'Choose the fix',
    app: 'catalog-file-load',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project catalog-file-load is open. The Task tab says what the run does to the replica. Open the flow in Configuration XML, find how the file is held while the flow reads it, and change it so that a file larger than the heap can still be read. The lines of the list tick when the project meets them.',
    brief: 'catalog-file-load reads a 1.4 GB file from the Azure File Share at 04:15 and writes the rows to the catalogue table. The replica has 0.2 vCores and a heap far smaller than the file, and it restarts in the middle of the run.\n\nLook at how the `file:read` operation holds the content. Change the flow so that the file is read as a stream that does not have to fit in memory, and keep the rest of the flow as it is.',
    xml: OOM_BROKEN,
    fixed: OOM_FIXED,
    checks: [
      { label: 'The file is read with a repeatable file store stream', has: '<repeatable-file-store-stream' },
      { label: 'The stream that grows in memory up to 2 GB is gone', not: '<repeatable-in-memory-stream' },
      { label: 'The flow still reads the file and writes the rows', has: '<file:read[^>]*>.*</file:read>.*<db:bulk-insert' },
    ],
  },
}

export const FIX = Object.fromEntries(Object.entries(RAW).map(([id, e]) => [id, upgrade(e)]))
