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
]
