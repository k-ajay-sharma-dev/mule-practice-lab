// Batch job and large file failures: a Mule Batch Job that loads a big vendor file record by record. Block size and
// memory, one bad record that stops the whole job, a commit per record in place of an aggregator, a job started twice
// on the same file, and variables that do not reach On Complete. The data shape is documented in systems/sftp.js.

export default [
  {
    id: 'batch-blocksize-memory',
    title: 'Big records and the default block size run out of memory',
    severity: 'P1',
    error: 'java.lang.OutOfMemoryError: Java heap space (batch queue loading)',
    symptom: 'The product job crashes the worker a few minutes after it starts. Small record files never did this.',
    story:
      'product-batch-load reads the product file of Brightmart and loads it with a Batch Job. Each record used to be a few hundred bytes. This month Brightmart added full descriptions and base64 images, so each record is about 1.5 MB. The job keeps blockSize 100 and the default 16 threads. The worker is 1 vCore.',
    app: 'product-batch-load',
    flow: {
      name: 'product-batchFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', '/upload/products_*.json'],
        ['load', 'Batch Job', 'blockSize 100, maxConcurrency default (2 per core)'],
        ['step', 'Batch Step', 'map and call the product API'],
        ['agg', 'Batch Aggregator', 'size 100, bulk upsert'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'SFTP On New or Updated File', '/upload/products_*.json, streaming'],
        ['load', 'Batch Job', 'blockSize 10, maxConcurrency 4'],
        ['step', 'Batch Step', 'map and call the product API'],
        ['agg', 'Batch Aggregator', 'size 10, bulk upsert'],
      ],
    },
    failAt: 'step',
    metrics: [
      { id: 'heap', label: 'Heap used (%)', start: 96, broken: 0, patched: -12, fixed: -14, max: 100 },
      { id: 'restarts', label: 'Worker restarts', start: 3, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'loaded', label: 'Products loaded (thousands)', start: 0, broken: 0, patched: 1, fixed: 2, max: 48 },
    ],
    logs: {
      start: [['ERROR', 'java.lang.OutOfMemoryError: Java heap space'], ['WARN', 'Worker restarted by CloudHub: out of memory']],
      broken: [
        ['INFO', 'product-batchFlow: batch job instance {id} created, 48210 records'],
        ['WARN', 'GC overhead: 92% of time in garbage collection, 16 blocks of 100 records in memory'],
        ['ERROR', 'java.lang.OutOfMemoryError: Java heap space'],
      ],
      patched: [['INFO', 'product-batchFlow: products_{n}.json (part file) done']],
      fixed: [['INFO', 'product-batchFlow: block of 10 records done, heap 41%']],
    },
    evidence: [
      { title: 'The arithmetic', text: 'Record size:            about 1.5 MB\nblockSize:              100 records\nBlocks in work at once: 16 (default threads on this worker)\nIn memory:              16 x 100 x 1.5 MB = 2.4 GB\nHeap on 1 vCore:        1.5 GB' },
      { title: 'The job in product-batch.xml', text: '<batch:job jobName="product-batch" blockSize="100">\n  <batch:process-records>\n    <batch:step name="map-and-send">...</batch:step>\n  </batch:process-records>\n</batch:job>' },
    ],
    quick: {
      options: [
        { label: 'Move the file to /hold, ask Brightmart to send it in files of 5,000 products, and load them one by one', ok: true, note: 'Smaller files go through on the same worker. Each full file next month crashes it again.', log: [['INFO', 'sftp> rename /upload/products_20261103.json /hold/'], ['INFO', 'Brightmart: 10 files of 5000 products sent']] },
        { label: 'Scale the worker to 4 vCores', ok: false, note: 'A bigger worker also gets more threads, so more blocks are in memory at once. Memory use grows with it and it crashes all the same.', log: [['INFO', 'Scaling product-batch-load to 4 vCores'], ['WARN', 'Heap used 94% and growing']] },
        { label: 'Restart the application', ok: false, note: 'The file is still in /upload and the job starts again with the same settings.', log: [['ERROR', 'java.lang.OutOfMemoryError: Java heap space']] },
      ],
      relapse: 10,
      back: [['INFO', 'Brightmart: full product file sent again, 49000 records'], ['ERROR', 'java.lang.OutOfMemoryError: Java heap space']],
    },
    permanent: {
      file: 'src/main/mule/product-batch.xml',
      where: 'Anypoint Studio: the Batch Job General tab (Block Size, Max Concurrency) and its aggregator',
      lang: 'xml',
      before: `<batch:job jobName="product-batch" blockSize="100">
  <batch:process-records>
    <batch:step name="map-and-send">
      <ee:transform doc:name="to product API"/>
      <batch:aggregator size="100">
        <http:request config-ref="Product_API" method="POST" path="/products/bulk"/>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>`,
      options: [
        {
          label: 'Size the block to the record: blockSize 10, maxConcurrency 4, aggregator 10',
          ok: true,
          note: 'Memory in use is threads x block size x record size. With 4 threads and blocks of 10 records of 1.5 MB, about 60 MB of records are in work at a time. The aggregator matches the block so a bulk call stays small. Throughput is fine because each record is heavy.',
          after: `<batch:job jobName="product-batch"
    blockSize="\${batch.product.blockSize}"
    maxConcurrency="\${batch.product.threads}">
  <batch:process-records>
    <batch:step name="map-and-send">
      <ee:transform doc:name="to product API"/>
      <batch:aggregator size="10">
        <http:request config-ref="Product_API" method="POST" path="/products/bulk"/>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>
<!-- config-prod.yaml: batch.product.blockSize: "10", batch.product.threads: "4" -->`,
        },
        {
          label: 'Raise blockSize to 1000 so there are fewer blocks',
          ok: false,
          note: 'Fewer blocks, but each one is 10 times bigger. 16 blocks of 1,000 records of 1.5 MB is far more than any heap.',
          after: `<batch:job jobName="product-batch" blockSize="1000">
  <batch:process-records>
    <batch:step name="map-and-send">
      <ee:transform doc:name="to product API"/>
      <batch:aggregator size="100">
        <http:request config-ref="Product_API" method="POST" path="/products/bulk"/>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
        {
          label: 'Use streaming="true" on the aggregator',
          ok: false,
          note: 'A streaming aggregator collects every record of the job before it runs once. It does not reduce the blocks in work, and holding all records for the last call needs even more memory here.',
          after: `<batch:job jobName="product-batch" blockSize="100">
  <batch:process-records>
    <batch:step name="map-and-send">
      <ee:transform doc:name="to product API"/>
      <batch:aggregator streaming="true">
        <http:request config-ref="Product_API" method="POST" path="/products/bulk"/>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Brightmart: full product file, 49000 records of about 1.5 MB'],
      ['DEBUG', 'product-batch: 4 threads, blocks of 10 records, heap 44%'],
      ['INFO', 'product-batch: instance done, 49000 successful, 0 failed, heap never above 52%'],
    ],
    cause: 'A Batch Job loads records in blocks and works on several blocks in parallel. With blockSize 100, 16 threads and records of 1.5 MB, about 2.4 GB of records sit in memory, more than the 1.5 GB heap. The default block size suits small records only.',
    runbook: {
      quick: 'Move the file aside and load it in smaller files.',
      permanent: 'Size the job to the records: a small blockSize for big records, maxConcurrency set to what the worker and the target can take, an aggregator size that matches, all as properties.',
      where: ['src/main/mule/product-batch.xml: blockSize, maxConcurrency and batch:aggregator size', 'src/main/resources/config-prod.yaml: batch.product.*'],
      prevent: ['Test with the largest record the partner may send, not only the average', 'Ask partners to send images as links, not inside the record'],
    },
  },

  {
    id: 'batch-max-failed-zero',
    title: 'One bad record stops the whole job',
    severity: 'P2',
    error: 'Batch job instance stopped: max failed records (0) reached',
    symptom: 'The nightly price job stops after a few hundred records. 39,000 prices are not loaded because of one row.',
    story:
      'price-batch-load loads 40,000 prices for Brightmart each night. The job has the default maxFailedRecords 0. Tonight record 612 has a price of "N/A". The record fails, the job stops, and the remaining 39,388 records are never processed. The stores open with yesterday\'s prices.',
    app: 'price-batch-load',
    flow: {
      name: 'price-batchFlow',
      steps: [
        ['src', 'Scheduler', 'every night at 01:00, reads /upload/prices.csv'],
        ['load', 'Batch Job', 'maxFailedRecords 0 (default)'],
        ['step', 'Batch Step', 'validate and map, price as Number'],
        ['agg', 'Batch Aggregator', 'bulk upsert into PRICE'],
      ],
      handler: null,
      after: [
        ['src', 'Scheduler', 'every night at 01:00, reads /upload/prices.csv'],
        ['load', 'Batch Job', 'maxFailedRecords 500'],
        ['step', 'Batch Step', 'validate and map, then bulk upsert'],
        ['rej', 'Batch Step', 'ONLY_FAILURES: write to PRICE_REJECTS'],
      ],
    },
    failAt: 'step',
    metrics: [
      { id: 'loaded', label: 'Prices loaded tonight', start: 612, broken: 0, patched: 2000, fixed: 2500, max: 39999 },
      { id: 'stale', label: 'Prices left at yesterday\'s value', start: 39388, broken: 0, patched: -2000, fixed: -2500 },
      { id: 'rejects', label: 'Records in PRICE_REJECTS', start: 0, broken: 0, patched: 0, fixed: 0, retest: 1 },
    ],
    logs: {
      start: [
        ['ERROR', 'price-batch: record 612 failed in step validate-and-map: Cannot coerce String (N/A) to Number'],
        ['ERROR', 'price-batch: instance {id} stopped, max failed records (0) reached, 612 processed of 40000'],
      ],
      broken: [
        ['WARN', 'Store support: shelf labels show yesterday\'s prices'],
        ['DEBUG', 'price-batch: no instance running'],
      ],
      patched: [['INFO', 'price-batch: rerun instance, block {n} upserted']],
      fixed: [['INFO', 'price-batch: block {n} upserted']],
    },
    evidence: [
      { title: 'prices.csv, record 612', text: 'sku,store,price,valid_from\nSKU-20931,S041,N/A,2026-11-04' },
      { title: 'The job in price-batch.xml', text: '<batch:job jobName="price-batch">\n  <batch:process-records>\n    <batch:step name="validate-and-map">...</batch:step>\n  </batch:process-records>\n</batch:job>' },
    ],
    quick: {
      options: [
        { label: 'Remove record 612 from a copy of the file, put it back in /upload and run the job by hand', ok: true, note: 'The other 39,999 prices are loaded before the stores open. The next bad record stops the next night in the same way.', log: [['INFO', 'Manual: prices.csv without record 612 placed in /upload'], ['INFO', 'price-batch: rerun instance created, 39999 records']] },
        { label: 'Run the job again', ok: false, note: 'The same record fails first and the job stops at the same point.', log: [['ERROR', 'price-batch: instance stopped, max failed records (0) reached']] },
        { label: 'Set the price of record 612 to 0 in the file', ok: false, note: 'A price of 0 goes on the shelf label. Making up data is worse than leaving one price for the vendor to fix.' },
      ],
      relapse: 10,
      back: [['ERROR', 'price-batch: record 2207 failed: Cannot coerce String (-) to Number'], ['ERROR', 'price-batch: instance stopped, max failed records (0) reached']],
    },
    permanent: {
      file: 'src/main/mule/price-batch.xml',
      where: 'Anypoint Studio: the Batch Job General tab (Max Failed Records) and a new step for failed records',
      lang: 'xml',
      before: `<batch:job jobName="price-batch">
  <batch:process-records>
    <batch:step name="validate-and-map">
      <ee:transform doc:name="price as Number"/>
      <batch:aggregator size="500">
        <db:bulk-update config-ref="Price_DB">...</db:bulk-update>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>`,
      options: [
        {
          label: 'Allow up to 500 failed records, collect them in a step for failures only, report them in On Complete',
          ok: true,
          note: 'maxFailedRecords 500 lets the job go on past a few bad rows. The last step has acceptPolicy ONLY_FAILURES, so only the failed records reach it, and it writes them with their error to PRICE_REJECTS. If more than 500 fail, the file is truly broken and the job stops, as it should.',
          after: `<batch:job jobName="price-batch" maxFailedRecords="\${batch.price.maxFailed}">
  <batch:process-records>
    <batch:step name="validate-and-map">
      <ee:transform doc:name="price as Number"/>
      <batch:aggregator size="500">
        <db:bulk-update config-ref="Price_DB">...</db:bulk-update>
      </batch:aggregator>
    </batch:step>
    <batch:step name="collect-rejects" acceptPolicy="ONLY_FAILURES">
      <db:insert config-ref="Price_DB">
        <db:sql>INSERT INTO PRICE_REJECTS (sku, store, raw_price, loaded_at)
                VALUES (:sku, :store, :price, CURRENT_TIMESTAMP)</db:sql>
        <db:input-parameters>#[payload]</db:input-parameters>
      </db:insert>
    </batch:step>
  </batch:process-records>
  <batch:on-complete>
    <flow-ref name="send-batch-summary"/>
  </batch:on-complete>
</batch:job>
<!-- config-prod.yaml: batch.price.maxFailed: "500" -->`,
        },
        {
          label: 'Set maxFailedRecords="-1" and nothing else',
          ok: false,
          note: 'The job never stops, even when every record fails because the vendor changed the columns, and nobody learns which prices were skipped.',
          after: `<batch:job jobName="price-batch" maxFailedRecords="-1">
  <batch:process-records>
    <batch:step name="validate-and-map">
      <ee:transform doc:name="price as Number"/>
      <batch:aggregator size="500">
        <db:bulk-update config-ref="Price_DB">...</db:bulk-update>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
        {
          label: 'Wrap the transform in a try with On Error Continue that sets the price to 0',
          ok: false,
          note: 'The job goes on, and bad rows become price 0 on the shelf. The record is not marked as failed, so there is no trace of it.',
          after: `<batch:job jobName="price-batch">
  <batch:process-records>
    <batch:step name="validate-and-map">
      <try>
        <ee:transform doc:name="price as Number"/>
        <error-handler>
          <on-error-continue>
            <set-payload value="#[payload ++ { price: 0 }]"/>
          </on-error-continue>
        </error-handler>
      </try>
      <batch:aggregator size="500">
        <db:bulk-update config-ref="Price_DB">...</db:bulk-update>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
      ],
    },
    retest: [
      ['ERROR', 'price-batch: record 2207 failed in step validate-and-map: Cannot coerce String (-) to Number'],
      ['INFO', 'price-batch: record 2207 written to PRICE_REJECTS by collect-rejects'],
      ['INFO', 'price-batch: instance done, 39999 successful, 1 failed, summary mailed to the price team'],
    ],
    cause: 'maxFailedRecords defaults to 0: the first failed record stops the job instance and the records not yet processed are never loaded. A single bad value in a 40,000 row file blocked the whole night.',
    runbook: {
      quick: 'Take the bad record out of the file and rerun the job, then send the record to the vendor.',
      permanent: 'Set maxFailedRecords to a threshold that tolerates a few bad rows and stops on a broken file, add a step with acceptPolicy ONLY_FAILURES that stores the failed records, and report the counts in On Complete.',
      where: ['src/main/mule/price-batch.xml: maxFailedRecords, a collect-rejects step, batch:on-complete'],
      prevent: ['Send the rejects back to the vendor every morning', 'Alert when failed records pass 1% of a file'],
    },
  },

  {
    id: 'batch-no-aggregator',
    title: 'One database call per record takes all night',
    severity: 'P3',
    error: 'No error: the job finishes at 09:40, after the stores open',
    symptom: 'The stock job takes over 8 hours. The database team sees 2 million single row inserts.',
    story:
      'stock-batch-load loads the nightly stock file of Bayline Carriers, about 2 million rows, with a Batch Job. Each record calls db:insert in the step. The job used to take 2 hours with 400,000 rows. Volume grew and it now ends at 09:40, so the stock in the morning is wrong.',
    app: 'stock-batch-load',
    flow: {
      name: 'stock-batchFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', '/upload/stock_*.csv'],
        ['load', 'Batch Job', 'blockSize 100'],
        ['step', 'Batch Step', 'Database Insert, one row per call'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'SFTP On New or Updated File', '/upload/stock_*.csv'],
        ['load', 'Batch Job', 'blockSize 500'],
        ['step', 'Batch Step', 'map the record'],
        ['agg', 'Batch Aggregator', 'size 500, Database Bulk insert'],
      ],
    },
    failAt: 'step',
    metrics: [
      { id: 'calls', label: 'Database calls per minute (thousands)', start: 4, broken: 0, patched: 0, fixed: -3.9 },
      { id: 'rows', label: 'Rows loaded (thousands)', start: 600, broken: 4, patched: 4, fixed: 60, max: 2000 },
      { id: 'late', label: 'Minutes past the 06:00 deadline', start: 0, broken: 2, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [['INFO', 'stock-batch: instance {id} created, 2003118 records']],
      broken: [
        ['DEBUG', 'stock-batch: record {n} inserted, 3 ms round trip'],
        ['INFO', 'stock-batch: 4000 records a minute'],
      ],
      patched: [['INFO', 'stock-batch: still loading, store stock set from yesterday']],
      fixed: [['INFO', 'stock-batch: aggregator of 500 records, bulk insert {n} done in 120 ms']],
    },
    evidence: [
      { title: 'Database team', text: 'stock-batch-load: 2,003,118 INSERT statements tonight, one row each, average 3 ms including the network round trip.' },
      { title: 'The step in stock-batch.xml', text: '<batch:step name="load-stock">\n  <db:insert config-ref="Stock_DB">\n    <db:sql>INSERT INTO STOCK (sku, store, qty) VALUES (:sku, :store, :qty)</db:sql>\n    <db:input-parameters>#[payload]</db:input-parameters>\n  </db:insert>\n</batch:step>' },
    ],
    quick: {
      options: [
        { label: 'Tell the stores to use yesterday\'s stock until the job ends, and start tomorrow\'s job 2 hours earlier', ok: true, note: 'The morning is covered and the job ends before 08:00 tomorrow. As volume grows it is late again.', log: [['INFO', 'Store support: use yesterday\'s stock until 10:00'], ['INFO', 'Scheduler: stock-batch start moved to 23:00']] },
        { label: 'Raise maxConcurrency of the job to 32', ok: false, note: 'Twice the threads compete for the same database pool and the same table locks. The round trip per row stays, and the database team sees twice the load.' },
        { label: 'Raise the database pool to 50 connections', ok: false, note: 'The job has no more threads than before, so the extra connections stay idle. The cost is the call per row.' },
      ],
      relapse: 10,
      back: [['INFO', 'stock-batch: 2.1 million rows tonight'], ['WARN', 'stock-batch: still running at 08:10']],
    },
    permanent: {
      file: 'src/main/mule/stock-batch.xml',
      where: 'Anypoint Studio: the load-stock Batch Step, with a Batch Aggregator around the insert',
      lang: 'xml',
      before: `<batch:job jobName="stock-batch">
  <batch:process-records>
    <batch:step name="load-stock">
      <db:insert config-ref="Stock_DB">
        <db:sql>INSERT INTO STOCK (sku, store, qty) VALUES (:sku, :store, :qty)</db:sql>
        <db:input-parameters>#[payload]</db:input-parameters>
      </db:insert>
    </batch:step>
  </batch:process-records>
</batch:job>`,
      options: [
        {
          label: 'Aggregate 500 records and send one bulk insert per group',
          ok: true,
          note: 'The aggregator collects 500 records and hands them over as one list, and db:bulk-insert sends them as one JDBC batch. 2 million calls become 4,000. The job ends in about 35 minutes.',
          after: `<batch:job jobName="stock-batch" blockSize="500">
  <batch:process-records>
    <batch:step name="load-stock">
      <batch:aggregator size="500">
        <db:bulk-insert config-ref="Stock_DB">
          <db:sql>INSERT INTO STOCK (sku, store, qty) VALUES (:sku, :store, :qty)</db:sql>
        </db:bulk-insert>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
        {
          label: 'Raise blockSize to 2000',
          ok: false,
          note: 'The block size is how many records are read into a block, not how many go to the database at once. Each record still makes its own insert.',
          after: `<batch:job jobName="stock-batch" blockSize="2000">
  <batch:process-records>
    <batch:step name="load-stock">
      <db:insert config-ref="Stock_DB">
        <db:sql>INSERT INTO STOCK (sku, store, qty) VALUES (:sku, :store, :qty)</db:sql>
        <db:input-parameters>#[payload]</db:input-parameters>
      </db:insert>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
        {
          label: 'Use a streaming aggregator with one bulk insert at the end',
          ok: false,
          note: 'One insert of 2 million rows in a single call holds one huge transaction, fills the undo space and fails at the end, losing everything. A fixed size keeps each call small.',
          after: `<batch:job jobName="stock-batch">
  <batch:process-records>
    <batch:step name="load-stock">
      <batch:aggregator streaming="true">
        <db:bulk-insert config-ref="Stock_DB">
          <db:sql>INSERT INTO STOCK (sku, store, qty) VALUES (:sku, :store, :qty)</db:sql>
        </db:bulk-insert>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
      ],
    },
    retest: [
      ['INFO', 'stock-batch: instance created, 2240118 records (month end)'],
      ['DEBUG', 'stock-batch: aggregator size 500, 4481 bulk inserts'],
      ['INFO', 'stock-batch: instance done at 01:38, 2240118 successful'],
    ],
    cause: 'The step inserts one record per database call. Each call costs a network round trip and a statement, so the time grows with the row count. At 2 million rows the job runs past the morning deadline.',
    runbook: {
      quick: 'Start the job earlier and tell the stores which stock to use until it ends.',
      permanent: 'Put a Batch Aggregator with a fixed size (a few hundred records) around a Database Bulk insert, so each call carries many rows.',
      where: ['src/main/mule/stock-batch.xml: batch:aggregator and db:bulk-insert in load-stock'],
      prevent: ['Track the job end time and alert when it passes 05:00', 'Load test with twice the current volume each year'],
    },
  },

  {
    id: 'batch-started-twice',
    title: 'A redeploy starts the job twice on the same file',
    severity: 'P2',
    error: 'No error: every invoice line is loaded twice',
    symptom: 'After a redeploy in the middle of the night, invoice totals in finance are double.',
    story:
      'invoice-batch-load polls /upload every 5 minutes, starts a Batch Job on the invoice file, and moves the file to /archive in On Complete. At 02:20 the app was redeployed while a job was running. The new version polled /upload, found the same file and started a new job, while the queued records of the first job carried on. Every line was loaded twice.',
    app: 'invoice-batch-load',
    flow: {
      name: 'invoice-batchFlow',
      steps: [
        ['src', 'Scheduler + SFTP List', 'every 5 minutes, /upload'],
        ['load', 'Batch Job', 'invoice lines'],
        ['step', 'Batch Step', 'Database Insert into INVOICE_LINE'],
        ['done', 'On Complete', 'move the file to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'SFTP On New or Updated File', '/upload, moved to /processing first'],
        ['load', 'Batch Job', 'invoice lines, job instance id from the file name'],
        ['step', 'Batch Step', 'MERGE on invoice and line number'],
        ['done', 'On Complete', 'move from /processing to /archive'],
      ],
    },
    failAt: 'load',
    metrics: [
      { id: 'lines', label: 'Invoice lines in the file', start: 82000, broken: 0, patched: 0, fixed: 0 },
      { id: 'dupes', label: 'Duplicate lines in INVOICE_LINE', start: 41000, broken: 1500, patched: -20000, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'invoice-batch: instance 6f1e created for inv_20261103.csv, 82000 records'],
        ['INFO', 'Redeploy of invoice-batch-load started'],
        ['INFO', 'invoice-batch: instance a07c created for inv_20261103.csv, 82000 records'],
      ],
      broken: [
        ['INFO', 'invoice-batch 6f1e: block {n} inserted'],
        ['INFO', 'invoice-batch a07c: block {n} inserted'],
      ],
      patched: [['INFO', 'Cleanup: duplicate lines of instance a07c deleted, batch {n}']],
      fixed: [['INFO', 'invoice-batch: block {n} merged']],
    },
    evidence: [
      { title: 'SELECT invoice_no, line_no, COUNT(*) FROM INVOICE_LINE GROUP BY invoice_no, line_no HAVING COUNT(*) > 1', text: 'INVOICE_NO  LINE_NO  COUNT(*)\nINV-883120  1        2\nINV-883120  2        2\n... 41,000 rows' },
      { title: 'The flow in invoice-batch.xml', text: '<scheduler>...every 5 minutes...</scheduler>\n<sftp:list config-ref="Vendor_SFTP" directoryPath="/upload"/>\n<foreach>\n  <sftp:read path="#[payload.attributes.path]"/>\n  <batch:job jobName="invoice-batch">...</batch:job>\n</foreach>' },
    ],
    quick: {
      options: [
        { label: 'Stop the second instance in Runtime Manager, delete its rows by load id, and let the first one finish', ok: true, note: 'The table is right again tonight. The next redeploy or restart during a job does the same.', log: [['INFO', 'Runtime Manager: batch instance a07c stopped'], ['INFO', 'DELETE FROM INVOICE_LINE WHERE load_id = \'a07c\'']] },
        { label: 'Never redeploy at night', ok: false, note: 'A worker restart by the platform or a crash does the same thing, and nobody chooses when those happen.' },
        { label: 'Delete the file from /upload', ok: false, note: 'Both jobs already have their records queued. Deleting the file stops nothing, and the first job cannot move it to /archive any more.' },
      ],
      relapse: 10,
      back: [['WARN', 'Worker restarted by the platform during the invoice job'], ['INFO', 'invoice-batch: second instance created for inv_20261104.csv']],
    },
    permanent: {
      file: 'src/main/mule/invoice-batch.xml',
      where: 'Anypoint Studio: the source of invoice-batchFlow, the Batch Job and its step',
      lang: 'xml',
      before: `<flow name="invoice-batchFlow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="300000"/></scheduling-strategy>
  </scheduler>
  <sftp:list config-ref="Vendor_SFTP" directoryPath="/upload"/>
  <foreach>
    <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]"/>
    <batch:job jobName="invoice-batch">
      <batch:process-records>
        <batch:step name="load-lines">
          <db:insert config-ref="Finance_DB">...</db:insert>
        </batch:step>
      </batch:process-records>
      <batch:on-complete>
        <sftp:move config-ref="Vendor_SFTP" sourcePath="#[vars.path]" targetPath="/archive"/>
      </batch:on-complete>
    </batch:job>
  </foreach>
</flow>`,
      options: [
        {
          label: 'Move the file to /processing before the job, name the job instance after the file, and MERGE each line',
          ok: true,
          note: 'The listener moves the file out of /upload when it picks it, so no poll after a restart sees it again. jobInstanceId from the file name makes a second start of the same file visible in the log. The MERGE on invoice and line number means a record that runs twice updates the same row in place of adding one.',
          after: `<flow name="invoice-batchFlow">
  <sftp:listener config-ref="Vendor_SFTP" directory="/upload"
      moveToDirectory="/processing" primaryNodeOnly="true">
    <scheduling-strategy><fixed-frequency frequency="300000"/></scheduling-strategy>
  </sftp:listener>
  <set-variable variableName="fileName" value="#[attributes.fileName]"/>
  <batch:job jobName="invoice-batch"
      jobInstanceId="#[attributes.fileName]">
    <batch:process-records>
      <batch:step name="load-lines">
        <db:update config-ref="Finance_DB">
          <db:sql>MERGE INTO INVOICE_LINE t
  USING (SELECT :invoiceNo invoice_no, :lineNo line_no FROM dual) s
  ON (t.invoice_no = s.invoice_no AND t.line_no = s.line_no)
  WHEN MATCHED THEN UPDATE SET t.amount = :amount
  WHEN NOT MATCHED THEN INSERT (invoice_no, line_no, amount)
    VALUES (:invoiceNo, :lineNo, :amount)</db:sql>
        </db:update>
      </batch:step>
    </batch:process-records>
    <batch:on-complete>
      <sftp:move config-ref="Vendor_SFTP"
          sourcePath="#['/processing/' ++ vars.fileName]" targetPath="/archive"/>
    </batch:on-complete>
  </batch:job>
</flow>`,
        },
        {
          label: 'Set disallowConcurrentExecution="true" on the scheduler',
          ok: false,
          note: 'The scheduler starts the job and returns, so it is not running when the next poll comes. And after a redeploy the new scheduler knows nothing of the old job.',
          after: `<flow name="invoice-batchFlow">
  <scheduler disallowConcurrentExecution="true">
    <scheduling-strategy><fixed-frequency frequency="300000"/></scheduling-strategy>
  </scheduler>
  <sftp:list config-ref="Vendor_SFTP" directoryPath="/upload"/>
  <foreach>
    <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]"/>
    <batch:job jobName="invoice-batch">...</batch:job>
  </foreach>
</flow>`,
        },
        {
          label: 'Move the file to /archive at the start, keep the plain insert',
          ok: false,
          note: 'No new job starts on the same file, which helps. But the queued records of an interrupted job are processed again after a restart, and with a plain insert any record that ran twice is a duplicate line.',
          after: `<flow name="invoice-batchFlow">
  <sftp:listener config-ref="Vendor_SFTP" directory="/upload"
      moveToDirectory="/archive"/>
  <batch:job jobName="invoice-batch">
    <batch:process-records>
      <batch:step name="load-lines">
        <db:insert config-ref="Finance_DB">...</db:insert>
      </batch:step>
    </batch:process-records>
  </batch:job>
</flow>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Redeploy of invoice-batch-load during the invoice job'],
      ['DEBUG', 'invoice-batchFlow: poll /upload, 0 files (inv_20261105.csv is in /processing)'],
      ['INFO', 'invoice-batch inv_20261105.csv: records resumed, 1200 lines merged again, 0 duplicates'],
    ],
    cause: 'The file stays in /upload until On Complete moves it, so while a job runs the same file is still there to be picked. After a redeploy the new scheduler started a second job on it, and the insert has no key to stop a line from being written twice.',
    runbook: {
      quick: 'Stop the second job instance, delete its rows by load id, and let the first one finish.',
      permanent: 'Take the file out of the pickup folder when the job starts (move to /processing), give the instance an id from the file, and make the write idempotent with a MERGE on the business key.',
      where: ['src/main/mule/invoice-batch.xml: the listener, jobInstanceId and the MERGE in load-lines'],
      prevent: ['A unique key on INVOICE_LINE (invoice_no, line_no)', 'Check Runtime Manager for running batch instances before a redeploy'],
    },
  },

  {
    id: 'batch-record-vars',
    title: 'The summary mail always says 0 errors',
    severity: 'P3',
    error: 'No error: the summary says 0 rejected while 312 records failed',
    symptom: 'The nightly mail to the customer team reports 0 rejected records, but customers are missing.',
    story:
      'customer-batch-load sets vars.rejected to 0 before the Batch Job and adds 1 to it in a step when a record is rejected. On Complete mails the count to the customer team. Every night the mail says 0 rejected. Last night 312 records failed and nobody was told.',
    app: 'customer-batch-load',
    flow: {
      name: 'customer-batchFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', '/upload/customers_*.csv'],
        ['var', 'Set Variable', 'rejected = 0'],
        ['load', 'Batch Job', 'customer records, step adds 1 to vars.rejected'],
        ['done', 'On Complete', 'mail: vars.rejected rejected'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'SFTP On New or Updated File', '/upload/customers_*.csv'],
        ['load', 'Batch Job', 'customer records'],
        ['rej', 'Batch Step', 'ONLY_FAILURES: store the rejected record'],
        ['done', 'On Complete', 'mail: payload.failedRecords of the job result'],
      ],
    },
    failAt: 'done',
    metrics: [
      { id: 'failed', label: 'Records failed last night', start: 312, broken: 0, patched: 0, fixed: 0 },
      { id: 'reported', label: 'Records reported as failed', start: 0, broken: 0, patched: 30, fixed: 60, max: 312 },
      { id: 'unknown', label: 'Failed records nobody knows about', start: 312, broken: 0, patched: -30, fixed: -60 },
    ],
    logs: {
      start: [['INFO', 'customer-batch: instance {id} done, 41200 processed, 312 failed'], ['INFO', 'customer-batchFlow: summary mailed: 0 rejected']],
      broken: [
        ['WARN', 'Customer team: 6 new customers missing in the CRM'],
        ['DEBUG', 'customer-batchFlow: vars.rejected in On Complete is 0'],
      ],
      patched: [['INFO', 'Support: failed record {n} sent to the customer team from the batch report']],
      fixed: [['INFO', 'customer-batch: summary from the job result, failed records listed']],
    },
    evidence: [
      { title: 'Runtime Manager: last batch instance', text: 'Total records: 41200\nSuccessful: 40888\nFailed: 312' },
      { title: 'The job in customer-batch.xml', text: '<set-variable variableName="rejected" value="#[0]"/>\n<batch:job jobName="customer-batch">\n  <batch:process-records>\n    <batch:step name="load">\n      ... on error: <set-variable variableName="rejected" value="#[vars.rejected + 1]"/>\n    </batch:step>\n  </batch:process-records>\n  <batch:on-complete>\n    <flow-ref name="mail-summary"/>  <!-- uses vars.rejected -->\n  </batch:on-complete>\n</batch:job>' },
    ],
    quick: {
      options: [
        { label: 'Take the failed count and records from the batch instance in Runtime Manager and the log, and send them to the customer team by hand', ok: true, note: 'The team gets last night\'s 312 records. Tomorrow\'s mail says 0 again.', log: [['INFO', 'Support: 312 failed records exported from the log and mailed']] },
        { label: 'Set the variable in On Complete in place of before the job', ok: false, note: 'It then holds whatever you set it to there. The counts made in the steps never reach On Complete.' },
        { label: 'Rerun the job to get the count again', ok: false, note: 'The same records fail, and the same mail says 0. The count is lost by design, not by chance.' },
      ],
      relapse: 8,
      back: [['INFO', 'customer-batch: instance done, 288 failed'], ['WARN', 'customer-batchFlow: summary mailed: 0 rejected']],
    },
    permanent: {
      file: 'src/main/mule/customer-batch.xml',
      where: 'Anypoint Studio: the Batch Job of customer-batchFlow, a step for failures and On Complete',
      lang: 'xml',
      before: `<set-variable variableName="rejected" value="#[0]"/>
<batch:job jobName="customer-batch" maxFailedRecords="1000">
  <batch:process-records>
    <batch:step name="load">
      <try>
        <http:request config-ref="CRM_API" method="POST" path="/customers"/>
        <error-handler>
          <on-error-propagate>
            <set-variable variableName="rejected" value="#[vars.rejected + 1]"/>
          </on-error-propagate>
        </error-handler>
      </try>
    </batch:step>
  </batch:process-records>
  <batch:on-complete>
    <flow-ref name="mail-summary"/>
  </batch:on-complete>
</batch:job>`,
      options: [
        {
          label: 'Use the job result in On Complete, and a step for failures only to keep the rejected records',
          ok: true,
          note: 'A variable set in a step is a record variable: it lives with that one record and never reaches On Complete. On Complete gets a BatchJobResult as payload, with totalRecords, successfulRecords and failedRecords counted by the runtime. A step with acceptPolicy ONLY_FAILURES stores each rejected record for the mail.',
          after: `<batch:job jobName="customer-batch" maxFailedRecords="1000">
  <batch:process-records>
    <batch:step name="load">
      <http:request config-ref="CRM_API" method="POST" path="/customers"/>
    </batch:step>
    <batch:step name="keep-rejects" acceptPolicy="ONLY_FAILURES">
      <db:insert config-ref="Ops_DB">
        <db:sql>INSERT INTO CUSTOMER_REJECTS (customer_id, payload, run_id)
                VALUES (:id, :body, :run)</db:sql>
        <db:input-parameters>#[{ id: payload.id, body: write(payload, 'application/json'), run: correlationId }]</db:input-parameters>
      </db:insert>
    </batch:step>
  </batch:process-records>
  <batch:on-complete>
    <set-variable variableName="summary" value="#[{
      total: payload.totalRecords,
      ok: payload.successfulRecords,
      rejected: payload.failedRecords }]"/>
    <flow-ref name="mail-summary"/>
  </batch:on-complete>
</batch:job>`,
        },
        {
          label: 'Keep the counter in an object store, add 1 per failure',
          ok: false,
          note: 'Records run on many threads at once, so read, add and store from several threads lose counts. And it repeats a count the runtime already keeps for you.',
          after: `<os:store key="rejected" objectStore="counters">
  <os:value>#[0]</os:value>
</os:store>
<batch:job jobName="customer-batch" maxFailedRecords="1000">
  <batch:process-records>
    <batch:step name="load">
      <try>
        <http:request config-ref="CRM_API" method="POST" path="/customers"/>
        <error-handler>
          <on-error-propagate>
            <os:retrieve key="rejected" objectStore="counters" target="n"/>
            <os:store key="rejected" objectStore="counters">
              <os:value>#[vars.n + 1]</os:value>
            </os:store>
          </on-error-propagate>
        </error-handler>
      </try>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
        {
          label: 'Move the counter into a batch aggregator, which sees all records',
          ok: false,
          note: 'An aggregator sees the records of its own group, and failed records do not reach a step with the default acceptPolicy NO_FAILURES. Its variables do not reach On Complete either.',
          after: `<set-variable variableName="rejected" value="#[0]"/>
<batch:job jobName="customer-batch" maxFailedRecords="1000">
  <batch:process-records>
    <batch:step name="load">
      <http:request config-ref="CRM_API" method="POST" path="/customers"/>
      <batch:aggregator size="100">
        <set-variable variableName="rejected"
            value="#[vars.rejected + sizeOf(payload filter $.failed)]"/>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
  <batch:on-complete>
    <flow-ref name="mail-summary"/>
  </batch:on-complete>
</batch:job>`,
        },
      ],
    },
    retest: [
      ['INFO', 'customer-batch: instance done, 41930 total, 41736 successful, 194 failed'],
      ['INFO', 'customer-batch keep-rejects: 194 records stored in CUSTOMER_REJECTS'],
      ['INFO', 'customer-batchFlow: summary mailed: 194 rejected, list attached'],
    ],
    cause: 'In a Mule 4 Batch Job, a variable set inside a step belongs to that record. Each record gets a copy of the flow variables when it enters the job, and changes made in a step never go back to the flow or to On Complete. The mail read the original 0 every night.',
    runbook: {
      quick: 'Get the failed count and records from the batch instance and the log, and send them by hand.',
      permanent: 'Read the counts from the BatchJobResult payload in On Complete (totalRecords, successfulRecords, failedRecords), and keep the failed records with a step that has acceptPolicy ONLY_FAILURES.',
      where: ['src/main/mule/customer-batch.xml: a keep-rejects step and batch:on-complete'],
      prevent: ['A test with a file that has known bad records, checking the mail count', 'Never count across records with a flow variable inside a batch step'],
    },
  },

  {
    id: 'batch-accept-expression-skips',
    title: 'A step accept expression skips every record',
    severity: 'P2',
    error: 'No error: step send-welcome processed 0 of 18,400 records',
    symptom: 'The loyalty job ends green, but no new member gets a welcome offer. The step counters show 0.',
    story:
      'loyalty-batch-load loads the new member file of Brightmart. The step send-welcome has acceptExpression #[payload.status == "ACTIVE"]. Last week the partner changed the file and now writes status in lower case, "active". The job finishes without an error, the records are not failed, they are only skipped by the step. 18,400 members get nothing.',
    app: 'loyalty-batch-load',
    flow: {
      name: 'loyalty-batchFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', '/upload/members_*.csv'],
        ['load', 'Batch Job', 'maxFailedRecords 100'],
        ['step', 'Batch Step', 'send-welcome, acceptExpression status == "ACTIVE"'],
        ['done', 'On Complete', 'mail: job result'],
      ],
      handler: null,
      after: [
        ['src', 'SFTP On New or Updated File', '/upload/members_*.csv'],
        ['load', 'Batch Job', 'maxFailedRecords 100'],
        ['step', 'Batch Step', 'send-welcome, accept upper(status) == "ACTIVE"'],
        ['done', 'On Complete', 'mail: counts per step, alert when a step took 0'],
      ],
    },
    failAt: 'step',
    metrics: [
      { id: 'welcomed', label: 'Members welcomed (thousands)', start: 0, broken: 0, patched: 6, fixed: 18.4, max: 18.4 },
      { id: 'skipped', label: 'Members skipped by the step (thousands)', start: 18.4, broken: 0, patched: -6, fixed: -18.4 },
      { id: 'failed', label: 'Records failed', start: 0, broken: 0, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'loyalty-batch: instance {id} created, 18400 records'],
        ['INFO', 'loyalty-batch: step send-welcome accepted 0 records'],
      ],
      broken: [
        ['INFO', 'loyalty-batch: instance {id} done, 18400 successful, 0 failed'],
        ['WARN', 'Marketing: welcome mails sent last night 0, expected about 18000'],
      ],
      patched: [['INFO', 'Marketing: welcome offer {n} sent from the manual list']],
      fixed: [['INFO', 'loyalty-batch: send-welcome block {n} accepted']],
    },
    evidence: [
      { title: 'members_20261110.csv', text: 'member_id,email,status\nM-200031,a.ruiz@example.com,active\nM-200032,k.osei@example.com,active\n(last month: status was ACTIVE)' },
      { title: 'The step in loyalty-batch.xml', text: '<batch:step name="send-welcome"\n    acceptExpression="#[payload.status == \'ACTIVE\']">\n  <http:request config-ref="Offer_API" method="POST" path="/welcome"/>\n</batch:step>' },
    ],
    quick: {
      options: [
        { label: 'Build the welcome list from the file with a filter on lower case status and send it by hand from the offer tool', ok: true, note: 'The 18,400 members get their offer today. Next month the partner may change the case again and the step skips everything again.', log: [['INFO', 'Marketing: welcome list of 18400 members loaded into the offer tool']] },
        { label: 'Rerun the job on the same file', ok: false, note: 'The expression is the same, so the step skips the same records and the job ends green again.', log: [['INFO', 'loyalty-batch: step send-welcome accepted 0 records']] },
        { label: 'Raise maxFailedRecords to 1000', ok: false, note: 'No record fails here. A skipped record is not a failed record, so the limit never comes into play.' },
      ],
      relapse: 10,
      back: [['INFO', 'loyalty-batch: instance created, 17900 records, status now "Active"'], ['INFO', 'loyalty-batch: step send-welcome accepted 0 records']],
    },
    permanent: {
      file: 'src/main/mule/loyalty-batch.xml',
      where: 'Anypoint Studio: the Batch Step properties (Accept Expression) and batch:on-complete',
      lang: 'xml',
      before: `<batch:job jobName="loyalty-batch" maxFailedRecords="100">
  <batch:process-records>
    <batch:step name="send-welcome"
        acceptExpression="#[payload.status == 'ACTIVE']">
      <http:request config-ref="Offer_API" method="POST" path="/welcome"/>
    </batch:step>
  </batch:process-records>
  <batch:on-complete>
    <flow-ref name="mail-summary"/>
  </batch:on-complete>
</batch:job>`,
      options: [
        {
          label: 'Compare in a case safe way, and check in On Complete that the step took records',
          ok: true,
          note: 'The expression normalises the value (upper, trim, default empty) before it compares, so a change of case or a space does not skip the member. On Complete reads the step counters of the job result and raises an alert when a step with work to do accepted 0, so a silent skip is seen the same night.',
          after: `<batch:job jobName="loyalty-batch" maxFailedRecords="\${batch.loyalty.maxFailed}">
  <batch:process-records>
    <batch:step name="send-welcome"
        acceptExpression="#[upper(trim(payload.status default '')) == 'ACTIVE']">
      <http:request config-ref="Offer_API" method="POST" path="/welcome"/>
    </batch:step>
  </batch:process-records>
  <batch:on-complete>
    <choice>
      <when expression="#[payload.successfulRecords == 0 and payload.totalRecords > 0]">
        <flow-ref name="alert-marketing-no-records-accepted"/>
      </when>
    </choice>
    <flow-ref name="mail-summary"/>
  </batch:on-complete>
</batch:job>`,
        },
        {
          label: 'Remove the accept expression and call the offer API for every record',
          ok: false,
          note: 'Members with other statuses (closed, blocked) now get a welcome offer. The expression was there for a reason, only its comparison was too strict.',
          after: `<batch:job jobName="loyalty-batch" maxFailedRecords="100">
  <batch:process-records>
    <batch:step name="send-welcome">
      <http:request config-ref="Offer_API" method="POST" path="/welcome"/>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
        {
          label: 'Change the expression to status == "active" to match the new file',
          ok: false,
          note: 'It works until the partner sends "Active" or "ACTIVE" again. It moves the same break to the next change of the file, and a skip is still silent.',
          after: `<batch:job jobName="loyalty-batch" maxFailedRecords="100">
  <batch:process-records>
    <batch:step name="send-welcome"
        acceptExpression="#[payload.status == 'active']">
      <http:request config-ref="Offer_API" method="POST" path="/welcome"/>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
      ],
    },
    retest: [
      ['INFO', 'loyalty-batch: instance created, 17900 records, status "Active"'],
      ['DEBUG', 'loyalty-batch: accept expression upper(trim(status)) matched 17610 records'],
      ['INFO', 'loyalty-batch: instance done, 17610 welcomed, 290 skipped (closed), 0 failed'],
    ],
    cause: 'A Batch Step with an acceptExpression only takes the records for which it is true. The comparison was exact on case, so when the partner moved to lower case no record matched. A skipped record is neither failed nor an error, so the job ended green with 0 records processed in the step.',
    runbook: {
      quick: 'Build the list from the file by hand and send the welcome offers from the offer tool.',
      permanent: 'Normalise the value in the accept expression (upper, trim, default), and in On Complete alert when a step that should have work accepted 0 records.',
      where: ['src/main/mule/loyalty-batch.xml: acceptExpression of send-welcome and the check in batch:on-complete'],
      prevent: ['Ask the partner for a written list of allowed status values', 'Add a daily check that welcomes sent are close to new members'],
    },
  },

  {
    id: 'batch-aggregator-block-fails',
    title: 'One long value fails a bulk insert of 500 records',
    severity: 'P2',
    error: 'java.sql.BatchUpdateException: ORA-12899: value too large for column "ORDERS"."SHIP_NOTE" (actual: 310, maximum: 255)',
    symptom: 'Each night a few thousand orders are missing from the order table, always in groups of 500.',
    story:
      'order-batch-load loads the nightly orders of Brightmart with a Batch Job. The aggregator collects 500 records and runs one Database Bulk insert. One order has a ship note of 310 characters, the column holds 255. The database rejects the whole bulk call, so all 500 records of that group are marked failed, 499 of them good. Tonight 7 groups failed and 3,493 good orders did not load.',
    app: 'order-batch-load',
    flow: {
      name: 'order-batchFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', '/upload/orders_*.csv'],
        ['load', 'Batch Job', 'maxFailedRecords 5000'],
        ['step', 'Batch Step', 'map the order'],
        ['agg', 'Batch Aggregator', 'size 500, Database Bulk insert'],
      ],
      handler: null,
      after: [
        ['src', 'SFTP On New or Updated File', '/upload/orders_*.csv'],
        ['load', 'Batch Job', 'maxFailedRecords 5000'],
        ['step', 'Batch Step', 'map and validate each order, a bad one fails alone'],
        ['agg', 'Batch Aggregator', 'size 500, Database Bulk insert of valid orders only'],
      ],
    },
    failAt: 'agg',
    metrics: [
      { id: 'missing', label: 'Good orders not loaded', start: 3493, broken: 0, patched: -3493, fixed: 0 },
      { id: 'failed', label: 'Records failed tonight', start: 3500, broken: 0, patched: 0, fixed: -3493 },
      { id: 'loaded', label: 'Orders loaded (thousands)', start: 96.5, broken: 0, patched: 3.5, fixed: 3.5, max: 100 },
    ],
    logs: {
      start: [
        ['ERROR', 'order-batch: aggregator of step map-order failed: java.sql.BatchUpdateException: ORA-12899: value too large for column "ORDERS"."SHIP_NOTE" (actual: 310, maximum: 255)'],
        ['WARN', 'order-batch: 500 records of the group marked failed'],
      ],
      broken: [
        ['INFO', 'order-batch: instance {id} done, 96500 successful, 3500 failed'],
        ['WARN', 'Sales: orders missing in the order table, shipping cannot see them'],
      ],
      patched: [['INFO', 'Support: orders of failed group {n} inserted one by one by hand']],
      fixed: [['INFO', 'order-batch: group {n} bulk inserted, bad orders rejected alone']],
    },
    evidence: [
      { title: 'The database error', text: 'java.sql.BatchUpdateException: ORA-12899: value too large for column "ORDERS"."SHIP_NOTE" (actual: 310, maximum: 255)\nThe bulk call is one unit: a bad row fails the 500 rows sent with it.' },
      { title: 'The step in order-batch.xml', text: '<batch:step name="map-order">\n  <ee:transform doc:name="to ORDERS row"/>\n  <batch:aggregator size="500">\n    <db:bulk-insert config-ref="Order_DB">...</db:bulk-insert>\n  </batch:aggregator>\n</batch:step>' },
    ],
    quick: {
      options: [
        { label: 'Find the long notes in the file, cut them to 255, and load the failed groups by hand', ok: true, note: 'The 3,493 good orders are loaded and shipping can see them. Any long note in a later file fails a group again.', log: [['INFO', 'Support: 7 ship notes cut to 255 characters'], ['INFO', 'order-batch: 3500 orders loaded from the corrected rows']] },
        { label: 'Ask the database team to widen SHIP_NOTE to 4000', ok: false, note: 'This file loads, but the next bad value (a null key, a wrong date) fails a group in the same way. The design still sends bad rows into a bulk call.', log: [['INFO', 'DBA: SHIP_NOTE widened to 4000']] },
        { label: 'Rerun the job on the same file', ok: false, note: 'The same 7 groups carry the same long notes and fail again.', log: [['ERROR', 'order-batch: aggregator failed, ORA-12899, 500 records marked failed']] },
      ],
      relapse: 10,
      back: [['INFO', 'order-batch: instance created, 101200 records'], ['ERROR', 'java.sql.BatchUpdateException: ORA-12899: value too large for column "ORDERS"."SHIP_NOTE" (actual: 288, maximum: 255)']],
    },
    permanent: {
      file: 'src/main/mule/order-batch.xml',
      where: 'Anypoint Studio: the map-order Batch Step, before its aggregator, and a step for failures',
      lang: 'xml',
      before: `<batch:job jobName="order-batch" maxFailedRecords="5000">
  <batch:process-records>
    <batch:step name="map-order">
      <ee:transform doc:name="to ORDERS row"/>
      <batch:aggregator size="500">
        <db:bulk-insert config-ref="Order_DB">
          <db:sql>INSERT INTO ORDERS (order_no, sku, qty, ship_note)
                  VALUES (:orderNo, :sku, :qty, :shipNote)</db:sql>
        </db:bulk-insert>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>`,
      options: [
        {
          label: 'Validate each record in the step so a bad one fails alone, and keep the failed ones in a rejects step',
          ok: true,
          note: 'A record that fails in the step never reaches the aggregator, because the next steps and the aggregator only take records that have not failed. The bad order is marked failed on its own, and the 499 good ones are bulk inserted. The rejects step stores the bad record with its reason, so it can be corrected.',
          after: `<batch:job jobName="order-batch" maxFailedRecords="\${batch.order.maxFailed}">
  <batch:process-records>
    <batch:step name="map-order">
      <ee:transform doc:name="to ORDERS row"/>
      <validation:is-true expression="#[sizeOf(payload.shipNote default '') <= 255]"
          message="ship_note longer than 255"/>
      <validation:is-not-null value="#[payload.orderNo]"
          message="order_no is empty"/>
      <batch:aggregator size="500">
        <db:bulk-insert config-ref="Order_DB">
          <db:sql>INSERT INTO ORDERS (order_no, sku, qty, ship_note)
                  VALUES (:orderNo, :sku, :qty, :shipNote)</db:sql>
        </db:bulk-insert>
      </batch:aggregator>
    </batch:step>
    <batch:step name="keep-rejects" acceptPolicy="ONLY_FAILURES">
      <db:insert config-ref="Ops_DB">
        <db:sql>INSERT INTO ORDER_REJECTS (order_no, reason, loaded_at)
                VALUES (:orderNo, :reason, CURRENT_TIMESTAMP)</db:sql>
        <db:input-parameters>#[{ orderNo: payload.orderNo, reason: error.description }]</db:input-parameters>
      </db:insert>
    </batch:step>
  </batch:process-records>
</batch:job>
<!-- config-prod.yaml: batch.order.maxFailed: "5000" -->`,
        },
        {
          label: 'Set the aggregator size to 1',
          ok: false,
          note: 'A bad row now fails alone, but there are 100,000 single row inserts again. The job is slow, and it is the problem the aggregator was added to solve.',
          after: `<batch:job jobName="order-batch" maxFailedRecords="5000">
  <batch:process-records>
    <batch:step name="map-order">
      <ee:transform doc:name="to ORDERS row"/>
      <batch:aggregator size="1">
        <db:bulk-insert config-ref="Order_DB">...</db:bulk-insert>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
        {
          label: 'Wrap the bulk insert in a try with On Error Continue',
          ok: false,
          note: 'The 500 records are not marked failed, so the job reports them as successful while the database loaded none of them. The loss is hidden and nothing stores the rejects.',
          after: `<batch:job jobName="order-batch" maxFailedRecords="5000">
  <batch:process-records>
    <batch:step name="map-order">
      <ee:transform doc:name="to ORDERS row"/>
      <batch:aggregator size="500">
        <try>
          <db:bulk-insert config-ref="Order_DB">...</db:bulk-insert>
          <error-handler>
            <on-error-continue type="DB:QUERY_EXECUTION">
              <logger level="WARN" message="bulk insert failed"/>
            </on-error-continue>
          </error-handler>
        </try>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
      ],
    },
    retest: [
      ['INFO', 'order-batch: instance created, 101200 records'],
      ['WARN', 'order-batch: record 20310 failed in step map-order: ship_note longer than 255'],
      ['INFO', 'order-batch keep-rejects: order 88120417 stored in ORDER_REJECTS'],
      ['INFO', 'order-batch: instance done, 101199 successful, 1 failed, 0 good orders lost'],
    ],
    cause: 'A Database Bulk insert is one call, and the database rejects the whole call when one row breaks a rule. The aggregator sent 500 records at once with a note that was too long, so all 500 were marked failed. The bad data was not checked before it was grouped.',
    runbook: {
      quick: 'Cut the long values in the file and load the failed groups by hand.',
      permanent: 'Validate each record in the step before the aggregator so a bad one fails alone, bulk insert only valid rows, and keep the failed ones in a step with acceptPolicy ONLY_FAILURES.',
      where: ['src/main/mule/order-batch.xml: validations in map-order and the keep-rejects step'],
      prevent: ['Keep field limits of the table in one place and check them in the transform', 'Alert when failed records come in multiples of the aggregator size'],
    },
  },

  {
    id: 'batch-whole-file-in-memory',
    title: 'A transform before the Batch Job loads the whole file in memory',
    severity: 'P1',
    error: 'java.lang.OutOfMemoryError: Java heap space (DataWeave transform before batch:job)',
    symptom: 'The shipment job crashes a minute after it starts, before any batch step has run. Small files were fine.',
    story:
      'shipment-batch-load reads the daily shipment file of Bayline Carriers (about 600 MB, 4 million rows). The flow has a Transform Message that turns the CSV into an array of objects, and then starts the Batch Job with that payload. The Batch Job only streams its input if it is handed a stream. The transform builds the whole array in the heap first, and the worker has 1.5 GB.',
    app: 'shipment-batch-load',
    flow: {
      name: 'shipment-batchFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', '/upload/shipments_*.csv'],
        ['map', 'Transform Message', 'CSV to array of objects, all rows'],
        ['load', 'Batch Job', 'input is the array'],
        ['step', 'Batch Step', 'insert the shipment'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'SFTP On New or Updated File', '/upload/shipments_*.csv, streaming'],
        ['load', 'Batch Job', 'input is the CSV stream'],
        ['step', 'Batch Step', 'map one record and insert it'],
      ],
    },
    failAt: 'map',
    metrics: [
      { id: 'heap', label: 'Heap used (%)', start: 98, broken: 0, patched: -10, fixed: -60, max: 100 },
      { id: 'restarts', label: 'Worker restarts', start: 4, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'loaded', label: 'Shipments loaded (millions)', start: 0, broken: 0, patched: 1, fixed: 4, max: 4 },
    ],
    logs: {
      start: [['ERROR', 'java.lang.OutOfMemoryError: Java heap space'], ['WARN', 'Worker restarted by CloudHub: out of memory']],
      broken: [
        ['INFO', 'shipment-batchFlow: file shipments_20261112.csv read, 612 MB'],
        ['WARN', 'GC overhead: 95% of time in garbage collection, transform in progress'],
        ['ERROR', 'java.lang.OutOfMemoryError: Java heap space'],
      ],
      patched: [['INFO', 'shipment-batchFlow: part file {n} of 8 loaded']],
      fixed: [['INFO', 'shipment-batchFlow: batch instance {id} created from stream, heap 38%']],
    },
    evidence: [
      { title: 'The flow in shipment-batch.xml', text: '<sftp:listener config-ref="Carrier_SFTP" directory="/upload"/>\n<ee:transform>\n  <ee:message><ee:set-payload><![CDATA[%dw 2.0\noutput application/java\n---\npayload map (r) -> { id: r.id, status: r.status }]]></ee:set-payload></ee:message>\n</ee:transform>\n<batch:job jobName="shipment-batch">...</batch:job>' },
      { title: 'The numbers', text: 'File:               612 MB CSV, 4,000,000 rows\nAs Java objects:    about 3 GB\nHeap on the worker: 1.5 GB\nThe job fails in the transform, before the first step.' },
    ],
    quick: {
      options: [
        { label: 'Cut the file into 8 parts of 500,000 rows with the carrier tool and load them one by one', ok: true, note: 'Each part fits in memory and the day is loaded. The next full file from the carrier crashes the worker again.', log: [['INFO', 'Carrier file cut into 8 parts of 500000 rows'], ['INFO', 'shipment-batch: part 1 of 8 loaded']] },
        { label: 'Scale the worker to 2 vCores', ok: false, note: 'The heap is still smaller than the 3 GB array. The same transform fails a little later.', log: [['INFO', 'Scaling shipment-batch-load to 2 vCores'], ['ERROR', 'java.lang.OutOfMemoryError: Java heap space']] },
        { label: 'Lower blockSize to 10', ok: false, note: 'The job never starts. The heap is full before the Batch Job, so the block size is never used.' },
      ],
      relapse: 10,
      back: [['INFO', 'Carrier: full file sent again, 4100000 rows'], ['ERROR', 'java.lang.OutOfMemoryError: Java heap space']],
    },
    permanent: {
      file: 'src/main/mule/shipment-batch.xml',
      where: 'Anypoint Studio: remove the Transform Message before the Batch Job and map inside the Batch Step',
      lang: 'xml',
      before: `<flow name="shipment-batchFlow">
  <sftp:listener config-ref="Carrier_SFTP" directory="/upload"/>
  <ee:transform doc:name="all rows to objects">
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map (r) -> { id: r.id, status: r.status }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <batch:job jobName="shipment-batch" blockSize="200">
    <batch:process-records>
      <batch:step name="load-shipment">
        <db:insert config-ref="Ship_DB">...</db:insert>
      </batch:step>
    </batch:process-records>
  </batch:job>
</flow>`,
      options: [
        {
          label: 'Give the job the CSV stream as input and map one record at a time inside the step',
          ok: true,
          note: 'The listener gives a stream and the Batch Job reads it record by record into its queue, so the file never sits in the heap as one array. The mapping moves into the step, where it runs per record. Memory depends on block size and threads, not on the file size.',
          after: `<flow name="shipment-batchFlow">
  <sftp:listener config-ref="Carrier_SFTP" directory="/upload">
    <repeatable-file-store-stream inMemorySize="512" bufferUnit="KB"/>
  </sftp:listener>
  <batch:job jobName="shipment-batch"
      blockSize="\${batch.shipment.blockSize}"
      maxConcurrency="\${batch.shipment.threads}">
    <batch:process-records>
      <batch:step name="load-shipment">
        <ee:transform doc:name="one record to row">
          <ee:message>
            <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ id: payload.id, status: payload.status }]]></ee:set-payload>
          </ee:message>
        </ee:transform>
        <db:insert config-ref="Ship_DB">...</db:insert>
      </batch:step>
    </batch:process-records>
  </batch:job>
</flow>`,
        },
        {
          label: 'Keep the transform and add output application/json deferred=true',
          ok: false,
          note: 'Deferred output only delays the write of the result. The transform still holds a map over the whole array in memory when the Batch Job iterates it, and the heap still fills.',
          after: `<ee:transform doc:name="all rows to objects">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/json deferred=true
---
payload map (r) -> { id: r.id, status: r.status }]]></ee:set-payload>
  </ee:message>
</ee:transform>
<batch:job jobName="shipment-batch" blockSize="200">...</batch:job>`,
        },
        {
          label: 'Use an in memory repeatable stream of 2 GB on the listener',
          ok: false,
          note: 'A buffer of 2 GB in a 1.5 GB heap is the same crash with a different name. The file still has to be read as a whole array by the transform.',
          after: `<sftp:listener config-ref="Carrier_SFTP" directory="/upload">
  <repeatable-in-memory-stream initialBufferSize="2" maxBufferSize="2048" bufferUnit="MB"/>
</sftp:listener>
<ee:transform doc:name="all rows to objects">...</ee:transform>
<batch:job jobName="shipment-batch" blockSize="200">...</batch:job>`,
        },
      ],
    },
    retest: [
      ['INFO', 'shipment-batchFlow: shipments_20261113.csv, 4100000 rows, 618 MB'],
      ['DEBUG', 'shipment-batch: input is a stream, 4 threads, blocks of 50 records, heap 41%'],
      ['INFO', 'shipment-batch: instance done, 4100000 successful, 0 failed, heap never above 55%'],
    ],
    cause: 'The Transform Message before the Batch Job mapped the whole file into one array, so the full 4 million rows had to be in the heap at once, about 3 GB for a 1.5 GB heap. A Batch Job can read a stream record by record, but not once a transform has turned it into one big in memory array.',
    runbook: {
      quick: 'Cut the file into parts that fit in memory and load them one by one.',
      permanent: 'Pass the stream to the Batch Job and do the mapping per record inside the Batch Step, never over the whole payload before the job.',
      where: ['src/main/mule/shipment-batch.xml: the listener stream and the transform moved into load-shipment'],
      prevent: ['Test with a file 3 times the largest one so far', 'Review any transform with map over payload before a Batch Job'],
    },
  },

  {
    id: 'batch-same-key-out-of-order',
    title: 'The older price wins because records run in parallel',
    severity: 'P2',
    error: 'No error: the table holds the older of two prices for 2,100 SKUs',
    symptom: 'Shelf prices are wrong for some SKUs after the nightly job, always the first of two changes in the file.',
    story:
      'pricechange-batch-load loads the price change file of Brightmart. A SKU that changed twice in a day has two rows, 09:00 and 17:00. The Batch Job runs 8 threads and writes each row with an update by SKU. Records of one block run in parallel and the blocks run in parallel too, so the 09:00 row sometimes writes after the 17:00 row. 2,100 SKUs end with the morning price.',
    app: 'pricechange-batch-load',
    flow: {
      name: 'pricechange-batchFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', '/upload/pricechanges_*.csv'],
        ['load', 'Batch Job', 'maxConcurrency 8, one row per change'],
        ['step', 'Batch Step', 'Database Update by SKU'],
      ],
      handler: null,
      after: [
        ['src', 'SFTP On New or Updated File', '/upload/pricechanges_*.csv'],
        ['group', 'Transform Message', 'keep the latest row per SKU, streaming'],
        ['load', 'Batch Job', 'maxConcurrency 8, one row per SKU'],
        ['step', 'Batch Step', 'Database Update by SKU, only if newer'],
      ],
    },
    failAt: 'step',
    metrics: [
      { id: 'wrong', label: 'SKUs with the older price', start: 2100, broken: 0, patched: -2100, fixed: -2100 },
      { id: 'checked', label: 'Price changes verified (thousands)', start: 0, broken: 0, patched: 2.1, fixed: 61, max: 61 },
      { id: 'complaints', label: 'Store price complaints', start: 38, broken: 0.5, patched: -38, fixed: -38 },
    ],
    logs: {
      start: [
        ['INFO', 'pricechange-batch: instance {id} created, 61000 records'],
        ['DEBUG', 'pricechange-batch: SKU-44120 valid_from 17:00 written before SKU-44120 valid_from 09:00'],
      ],
      broken: [
        ['INFO', 'pricechange-batch: instance {id} done, 61000 successful, 0 failed'],
        ['WARN', 'Stores: shelf labels of 38 SKUs show the morning price'],
      ],
      patched: [['INFO', 'Pricing: SKU {n} corrected by hand to the evening price']],
      fixed: [['INFO', 'pricechange-batch: block {n} updated, latest row per SKU']],
    },
    evidence: [
      { title: 'pricechanges_20261114.csv', text: 'sku,price,valid_from\nSKU-44120,9.99,2026-11-14T09:00:00\nSKU-44120,8.49,2026-11-14T17:00:00\n(the table ended with 9.99)' },
      { title: 'The step in pricechange-batch.xml', text: '<batch:step name="update-price">\n  <db:update config-ref="Price_DB">\n    <db:sql>UPDATE PRICE SET price = :price WHERE sku = :sku</db:sql>\n  </db:update>\n</batch:step>' },
    ],
    quick: {
      options: [
        { label: 'Query the file for SKUs with two rows, and apply the latest price by hand with a script', ok: true, note: 'The 2,100 shelf prices are right again before opening. Any day with two changes for a SKU can reverse it again.', log: [['INFO', 'Pricing: 2100 SKUs updated to the latest valid_from by script']] },
        { label: 'Set maxConcurrency to 1 and rerun', ok: false, note: 'One thread keeps the file order, so the prices are right, but the job needs about 8 times longer and misses the opening. A restart or a retry in the step can still change the order.' },
        { label: 'Sort the file in the SFTP folder before the job starts', ok: false, note: 'A sorted file is read in order, but the job runs the records in parallel from the queue. Order of the file does not mean order of the writes.' },
      ],
      relapse: 10,
      back: [['INFO', 'pricechange-batch: instance created, 63400 records'], ['DEBUG', 'pricechange-batch: SKU-51877 valid_from 17:00 written before SKU-51877 valid_from 09:00']],
    },
    permanent: {
      file: 'src/main/mule/pricechange-batch.xml',
      where: 'Anypoint Studio: a Transform Message before the Batch Job and the SQL of the update-price step',
      lang: 'xml',
      before: `<flow name="pricechange-batchFlow">
  <sftp:listener config-ref="Brightmart_SFTP" directory="/upload"/>
  <batch:job jobName="pricechange-batch" maxConcurrency="8">
    <batch:process-records>
      <batch:step name="update-price">
        <db:update config-ref="Price_DB">
          <db:sql>UPDATE PRICE SET price = :price WHERE sku = :sku</db:sql>
          <db:input-parameters>#[payload]</db:input-parameters>
        </db:update>
      </batch:step>
    </batch:process-records>
  </batch:job>
</flow>`,
      options: [
        {
          label: 'Keep only the latest row per SKU before the job, and guard the update with valid_from',
          ok: true,
          note: 'With one row per SKU, parallel records can no longer overwrite each other for the same key. The WHERE clause with valid_from adds a second guard, so an older row from a late retry or an old file never replaces a newer price. The job keeps its 8 threads.',
          after: `<flow name="pricechange-batchFlow">
  <sftp:listener config-ref="Brightmart_SFTP" directory="/upload">
    <repeatable-file-store-stream inMemorySize="512" bufferUnit="KB"/>
  </sftp:listener>
  <ee:transform doc:name="latest row per SKU">
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java deferred=true
---
(payload groupBy $.sku) pluck (rows) ->
  (rows orderBy $.valid_from)[-1]]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <batch:job jobName="pricechange-batch" maxConcurrency="\${batch.price.threads}">
    <batch:process-records>
      <batch:step name="update-price">
        <db:update config-ref="Price_DB">
          <db:sql>UPDATE PRICE SET price = :price, valid_from = :validFrom
                  WHERE sku = :sku AND valid_from &lt; :validFrom</db:sql>
          <db:input-parameters>#[payload]</db:input-parameters>
        </db:update>
      </batch:step>
    </batch:process-records>
  </batch:job>
</flow>`,
        },
        {
          label: 'Set maxConcurrency to 1 for the whole job',
          ok: false,
          note: 'The order inside the file is kept, but 61,000 updates on one thread miss the opening time. It also hides the missing guard, so any retry that replays an old row still overwrites a newer price.',
          after: `<batch:job jobName="pricechange-batch" maxConcurrency="1">
  <batch:process-records>
    <batch:step name="update-price">
      <db:update config-ref="Price_DB">
        <db:sql>UPDATE PRICE SET price = :price WHERE sku = :sku</db:sql>
        <db:input-parameters>#[payload]</db:input-parameters>
      </db:update>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
        {
          label: 'Add a second step that updates the SKUs again at the end',
          ok: false,
          note: 'The second step is also run in parallel on the same queue of records, so it races the same way and can leave the morning price again. It doubles the database work for no guarantee.',
          after: `<batch:job jobName="pricechange-batch" maxConcurrency="8">
  <batch:process-records>
    <batch:step name="update-price">
      <db:update config-ref="Price_DB">...</db:update>
    </batch:step>
    <batch:step name="update-price-again">
      <db:update config-ref="Price_DB">...</db:update>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
      ],
    },
    retest: [
      ['INFO', 'pricechange-batch: file has 63400 rows, 61250 distinct SKUs'],
      ['DEBUG', 'pricechange-batch: SKU-51877 only the 17:00 row (8.49) goes to the job'],
      ['INFO', 'pricechange-batch: instance done, 61250 successful, 0 failed, 0 SKUs with an older price'],
    ],
    cause: 'A Batch Job does not keep the order of records. It reads the input in blocks and runs the records on several threads, so two rows for the same SKU are written in any order. The unguarded UPDATE let the 09:00 row overwrite the 17:00 row.',
    runbook: {
      quick: 'Find the SKUs with more than one row and apply the latest price by hand.',
      permanent: 'Reduce the input to one row per key (latest by valid_from) before the job, and guard the update with a valid_from comparison so an older row never replaces a newer one.',
      where: ['src/main/mule/pricechange-batch.xml: the latest row transform and the WHERE of update-price'],
      prevent: ['Never rely on record order inside a Batch Job', 'Compare table prices with the file after each run and alert on a difference'],
    },
  },
]
