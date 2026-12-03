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
    second: {
      title: 'The bulk call of 10 big records is refused as too large',
      symptom: 'The worker no longer runs out of memory, but every group of 10 products fails at the aggregator and the product catalog is not updated.',
      error: 'HTTP POST on resource \'https://api.brightmart.example.com/products/bulk\' failed: request entity too large (413).',
      log: [
        ['INFO', 'product-batch: 4 threads, blocks of 10 records, heap 44%'],
        ['WARN', 'product-batch: aggregator group {n} body is 14.8 MB'],
        ['ERROR', 'product-batch: bulk upsert group {n} failed: request entity too large (413), gateway limit 10 MB'],
      ],
      causes: [
        { label: 'The worker is out of memory again because 4 threads hold too many records.', ok: false },
        { label: 'The Product API is down for a release and answers with an error for every call.', ok: false },
        { label: 'The client credentials of the job were rotated and the gateway refuses the calls.', ok: false },
        { label: 'The aggregator size of 10 puts about 15 MB of records into one request, and the gateway accepts 10 MB.', ok: true },
      ],
      fixWhere: 'src/main/mule/product-batch.xml: the size of batch:aggregator, as a property in config-prod.yaml',
      fix: [
        {
          label: 'Raise the responseTimeout of the HTTP request to 120 seconds',
          ok: false,
          note: 'The 413 comes back at once, before any timeout. A longer wait changes nothing.',
          log: [['ERROR', 'product-batch: bulk upsert failed again: request entity too large (413)']],
        },
        {
          label: 'Lower the aggregator size to 5, about 7.5 MB a call, as a property',
          ok: true,
          note: 'A group of 5 records of 1.5 MB stays under the 10 MB gateway limit with room for the headers and for a larger record. The block size can stay 10.',
          log: [['INFO', 'product-batch: aggregator size 5, bulk upsert group {n} body 7.4 MB, 200']],
        },
        {
          label: 'Set maxConcurrency to 1',
          ok: false,
          note: 'One thread sends the same 15 MB body. The gateway limit is per request, not per thread.',
          log: [['ERROR', 'product-batch: bulk upsert group {n} failed: request entity too large (413)']],
        },
        {
          label: 'Restart the application',
          ok: false,
          note: 'The next group is built from the same 10 records and is as big as before.',
          log: [['ERROR', 'product-batch: bulk upsert group {n} failed: request entity too large (413)']],
        },
      ],
      deployed: [['INFO', 'product-batch: aggregator size 5, every bulk call under 8 MB']],
      lesson: 'The small block fixed memory, and then the job ran far enough to send its first big request. A size that suits memory can still break a limit on the next system. Check the largest request body against the limit of every API in the path.',
    },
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
    second: {
      title: 'The same 450 prices are rejected every night and nobody reads the rejects',
      symptom: 'The price job ends green every night, but 450 SKUs of one store group have had old prices for two weeks.',
      error: 'No error: 450 failed records a night, below the limit of 500',
      log: [
        ['INFO', 'price-batch: instance {id} done, 39550 successful, 450 failed'],
        ['DEBUG', 'price-batch collect-rejects: 450 records stored in PRICE_REJECTS, same SKUs as last night'],
        ['WARN', 'Stores: shelf labels of store group S04 show prices from 14 days ago'],
      ],
      causes: [
        { label: 'The limit of 500 failed records is too low, so the job stops early and leaves prices unloaded.', ok: false },
        { label: 'The insert into PRICE_REJECTS fails, so the bad records are lost.', ok: false },
        { label: 'The rejects are stored, but nothing tells the price team that the same SKUs fail every night, so the vendor never fixes them.', ok: true },
        { label: 'The bulk upsert of the good records is slow and misses some prices.', ok: false },
      ],
      fixWhere: 'src/main/mule/price-batch.xml: batch:on-complete and the SQL for PRICE_REJECTS',
      fix: [
        {
          label: 'Raise maxFailedRecords to 5000',
          ok: false,
          note: 'More failures are tolerated and fewer alarms exist. The 450 stale prices stay stale and a broken file would load as far as 5000 failures.',
          log: [['INFO', 'price-batch: maxFailedRecords 5000, next night 450 failed again']],
        },
        {
          label: 'Lower maxFailedRecords to 100',
          ok: false,
          note: 'The job now stops every night at record 100 and the 39,000 other prices are not loaded. It punishes the good rows for the bad ones.',
          log: [['ERROR', 'price-batch: instance stopped, max failed records (100) reached']],
        },
        {
          label: 'Delete the rows of PRICE_REJECTS older than one day',
          ok: false,
          note: 'The table looks clean, but the evidence that the same SKUs fail every night is gone, and no one is told.',
          log: [['INFO', 'DELETE FROM PRICE_REJECTS WHERE loaded_at < SYSDATE - 1']],
        },
        {
          label: 'In On Complete, count the SKUs rejected on 3 nights in a row, mail them to the vendor contact and the price team, and alert when the number grows',
          ok: true,
          note: 'A SKU that fails once is a bad row. A SKU that fails night after night is a vendor or mapping fault, and someone must own it. The query on PRICE_REJECTS by SKU and date finds them, and the mail names the SKUs.',
          log: [['INFO', 'price-batch: 450 SKUs rejected 3 nights in a row, mail sent to the price team']],
        },
      ],
      deployed: [['INFO', 'price-batch: repeat rejects report sent, 450 SKUs, vendor ticket opened']],
      lesson: 'A tolerant limit keeps the job green, and that also hides a fault that repeats every night. Look at how often the same record fails, not only how many fail in one run.',
    },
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
    second: {
      title: 'The fast load makes the read replica of the store app fall behind',
      symptom: 'The job now ends at 01:38, but the store app shows the old stock until about 03:30.',
      error: 'No error: replication lag of 1,900 seconds on the read replica',
      log: [
        ['INFO', 'stock-batch: aggregator of 500 records, bulk insert {n} done in 120 ms'],
        ['WARN', 'Stock_DB replica: apply lag 1260 s and growing, 4100 rows a second written on the primary'],
        ['WARN', 'Store app: stock read from the replica is 31 minutes old'],
      ],
      causes: [
        { label: 'The aggregator size of 500 is too small, so the bulk calls are still slow.', ok: false },
        { label: 'The primary writes 4,100 rows a second and the replica applies changes more slowly, so it falls behind during the load.', ok: true },
        { label: 'The network between the worker and the database is slow.', ok: false },
        { label: 'The store app caches the stock for one hour.', ok: false },
      ],
      fixWhere: 'src/main/mule/stock-batch.xml: maxConcurrency of the Batch Job, as a property in config-prod.yaml',
      fix: [
        {
          label: 'Point the store app at the primary database for the night',
          ok: false,
          note: 'The store reads then compete with the load on the primary, and every other app that relies on the replica for its reads is untouched but the primary slows down.',
          log: [['WARN', 'Stock_DB primary: CPU 91% during the load']],
        },
        {
          label: 'Raise the aggregator size to 5000',
          ok: false,
          note: 'Bigger transactions make the replica apply bigger units at once, and the lag grows. The rate of rows is the same.',
          log: [['WARN', 'Stock_DB replica: apply lag 2400 s']],
        },
        {
          label: 'Lower maxConcurrency to 4 so the load writes about 1,000 rows a second, and keep the aggregator at 500',
          ok: true,
          note: 'The replica applies changes at about 1,500 rows a second. At 1,000 it keeps up, and the job still ends at about 02:30, well before the 06:00 deadline.',
          log: [['INFO', 'stock-batch: 4 threads, about 1000 rows a second'], ['INFO', 'Stock_DB replica: apply lag 4 s']],
        },
        {
          label: 'Restart the replica when the lag is high',
          ok: false,
          note: 'The replica has to read the same changes again after the restart, and the lag only gets longer.',
          log: [['WARN', 'Stock_DB replica: restarted, lag 1500 s']],
        },
      ],
      deployed: [['INFO', 'stock-batch: maxConcurrency 4, replica lag stays under 10 s, job ends 02:31']],
      lesson: 'The fix made the load 10 times faster, and the faster write rate hit the limit of the replica. After a speed up, check what reads the same data and how fast it can follow.',
    },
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
    second: {
      title: 'A file stranded in /processing is never loaded',
      symptom: 'After a crash of the worker, one invoice file sits in /processing and nothing loads it. Finance is missing 30,000 lines the next morning.',
      error: 'No error: nothing is running and nothing is waiting',
      log: [
        ['WARN', 'Worker restarted by the platform at 02:41 during the input phase of inv_20261106.csv'],
        ['DEBUG', 'invoice-batchFlow: poll /upload, 0 files'],
        ['INFO', 'invoice-batch: no running instance, /processing holds inv_20261106.csv since 02:38'],
      ],
      causes: [
        { label: 'The file was moved to /processing, the worker died before the job queued its records, and nothing looks into /processing again.', ok: true },
        { label: 'The MERGE statement rejects the lines because they are duplicates.', ok: false },
        { label: 'The listener lost its permission on /upload after the redeploy.', ok: false },
        { label: 'The supplier sent an empty file and the job found no records.', ok: false },
      ],
      fixWhere: 'src/main/mule/invoice-batch.xml: a recovery flow with a Scheduler, SFTP List on /processing and the check for a running instance',
      fix: [
        {
          label: 'Let the listener also watch /processing',
          ok: false,
          note: 'It then picks files that a running job still works on, and the same file is loaded twice at once again.',
          log: [['WARN', 'invoice-batch: second instance created for a file in /processing']],
        },
        {
          label: 'Delete everything in /processing every morning',
          ok: false,
          note: 'A file of a job that is still running is deleted, and a stranded file is lost with no copy in /upload.',
          log: [['WARN', 'sftp> rm /processing/inv_20261106.csv']],
        },
        {
          label: 'Add a Scheduler flow that lists /processing, and moves a file older than 60 minutes with no running instance back to /upload',
          ok: true,
          note: 'The MERGE on invoice and line number makes a second load of the same file safe. A file that has a running instance, or is younger than 60 minutes, is left alone.',
          log: [['INFO', 'invoice-recovery: inv_20261106.csv moved back to /upload after 63 minutes']],
        },
        {
          label: 'Set autoDelete on the listener',
          ok: false,
          note: 'The file is removed after it is read, so a crash after that point loses it for good.',
          log: [['WARN', 'invoice-batch: inv_20261106.csv deleted from the source']],
        },
      ],
      deployed: [['INFO', 'invoice-recovery: Scheduler every 15 minutes, checks /processing for files older than 60 minutes']],
      lesson: 'Moving the file out of /upload stopped the double load, and it also created a folder where a file can be forgotten. When a fix moves work into a new state, add the step that finds work left in that state.',
    },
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
    second: {
      title: 'The summary mail with the list of rejects is refused when many records fail',
      symptom: 'On a night when the CRM was down, 38,000 records failed and no summary mail arrived at all.',
      error: 'org.mule.extension.email.api.exception.EmailSendException: 552 5.3.4 Message size exceeds fixed maximum message size (10 MB)',
      log: [
        ['INFO', 'customer-batch: instance {id} done, 41930 total, 3930 successful, 38000 failed'],
        ['INFO', 'customer-batch keep-rejects: 38000 records stored in CUSTOMER_REJECTS'],
        ['ERROR', 'customer-batchFlow: summary mail failed: 552 5.3.4 Message size exceeds fixed maximum message size, attachment 46 MB'],
      ],
      causes: [
        { label: 'The SMTP server is down, so no mail leaves the worker.', ok: false },
        { label: 'The variable summary is empty in On Complete, so the body of the mail has no text.', ok: false },
        { label: 'The mail attaches the list of every rejected record, and with 38,000 records the attachment is above the size limit of the mail server.', ok: true },
        { label: 'The keep-rejects step failed to store the records, so the list is empty.', ok: false },
      ],
      fixWhere: 'src/main/mule/customer-batch.xml: the mail-summary flow called from batch:on-complete',
      fix: [
        {
          label: 'Ask the mail team to raise the size limit to 100 MB',
          ok: false,
          note: 'It fits tonight, and a bigger failure next month does not. A mail of that size is also slow to open for the team.',
          log: [['INFO', 'Mail team: size limit raised to 100 MB']],
        },
        {
          label: 'Mail the counts, attach at most the first 200 rejects, and add the query for the full list in CUSTOMER_REJECTS',
          ok: true,
          note: 'The mail stays small whatever the number of failures. The counts come from the job result, the full list is in the table, and the run id in the mail finds it.',
          log: [['INFO', 'customer-batchFlow: summary mailed, 38000 rejected, first 200 attached, full list in CUSTOMER_REJECTS']],
        },
        {
          label: 'Zip the attachment',
          ok: false,
          note: 'A zip of 38,000 JSON records is still about 12 MB and the mail is refused again.',
          log: [['ERROR', 'customer-batchFlow: summary mail failed: 552 5.3.4, attachment 12 MB']],
        },
        {
          label: 'Wrap the mail in an On Error Continue that logs and ignores the error',
          ok: false,
          note: 'No error is shown, and the team still gets no mail on the worst night, the night they need it most.',
          log: [['WARN', 'customer-batchFlow: summary mail failed, error ignored']],
        },
      ],
      deployed: [['INFO', 'customer-batchFlow: summary mailed, counts and the first 200 rejects, 38000 in the table']],
      lesson: 'The summary now carried real data, so it also grew with the failures. A report that works on a normal night must also work on the night everything fails. Test it with the worst size.',
    },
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
    second: {
      title: 'The alert for an empty step is muted after false alarms on Sundays',
      symptom: 'Marketing mutes the alert after six Sunday mails. Two weeks later the partner sends a new spelling and 4,000 members get no welcome offer, and nobody sees an alert.',
      error: 'No error: the alert mail is muted and 4,000 members are skipped',
      log: [
        ['WARN', 'loyalty-batch: alert no-records-accepted raised, 41 records in the file, 0 accepted (all status CLOSED)'],
        ['INFO', 'Marketing: rule for alert no-records-accepted moved to the muted folder'],
        ['INFO', 'loyalty-batch: instance {id} done, 14400 welcomed, 4000 skipped, status "ACTIF"'],
      ],
      causes: [
        { label: 'The accept expression compares the case again and fails on the new file.', ok: false },
        { label: 'The alert tests the wrong thing: zero accepted records is normal on a Sunday file of closed members, so the alert cries wolf and is muted, and a partial skip never triggers it.', ok: true },
        { label: 'The mail server drops the alert mails.', ok: false },
        { label: 'maxFailedRecords of 100 stops the job before it reaches the end of the file.', ok: false },
      ],
      fixWhere: 'src/main/mule/loyalty-batch.xml: the check in batch:on-complete and a count by status value',
      fix: [
        {
          label: 'Ask marketing to unmute the alert',
          ok: false,
          note: 'The false alarms return every Sunday, so it gets muted again. The cause of the noise stays.',
          log: [['WARN', 'Marketing: alert muted again after 2 Sunday mails']],
        },
        {
          label: 'Lower the alert to fire when fewer than 10 records are accepted',
          ok: false,
          note: 'It fires on every small Sunday file, and it still does not see 4,000 skipped out of 18,400.',
          log: [['WARN', 'loyalty-batch: alert raised, 8 accepted (Sunday file)']],
        },
        {
          label: 'Remove the check and read the step counters by hand each morning',
          ok: false,
          note: 'It depends on one person remembering to look, and the silent skip was the problem in the first place.',
          log: [['INFO', 'Marketing: morning check added to the task list']],
        },
        {
          label: 'Alert on the values, not on the count: count the records whose normalized status is not in the list ACTIVE, CLOSED, BLOCKED, and alert when any value is new or the share skipped is above 5%',
          ok: true,
          note: 'A new spelling like ACTIF is found the night it appears, because it is not in the known list. A file of only closed members is normal and stays quiet.',
          log: [['INFO', 'loyalty-batch: unknown status value ACTIF, 4000 records, alert raised once']],
        },
      ],
      deployed: [['INFO', 'loyalty-batch: status check by value, Sunday file of closed members passes without an alert']],
      lesson: 'An alert on a count that is zero on some normal days teaches people to ignore it. Alert on what is wrong with the data, such as a value you have never seen, and keep the quiet days quiet.',
    },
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
    second: {
      title: 'A note with accents passes the length check and still fails the group',
      symptom: 'Most nights are clean now, but one night a group of 500 orders is marked failed again. The rejected note is 240 characters long.',
      error: 'java.sql.BatchUpdateException: ORA-12899: value too large for column "ORDERS"."SHIP_NOTE" (actual: 268, maximum: 255)',
      log: [
        ['DEBUG', 'order-batch: validation ship_note length 240 characters, passed'],
        ['ERROR', 'order-batch: aggregator of step map-order failed: ORA-12899: value too large for column "ORDERS"."SHIP_NOTE" (actual: 268, maximum: 255)'],
        ['WARN', 'order-batch: 500 records of the group marked failed'],
      ],
      causes: [
        { label: 'The validation is not in the step, so no record is checked before the aggregator.', ok: false },
        { label: 'The column SHIP_NOTE was made smaller by the database team this week.', ok: false },
        { label: 'The aggregator size is too big for the database to take in one call.', ok: false },
        { label: 'The column limit is 255 bytes, the validation counts characters, and notes with accented letters take more than one byte each.', ok: true },
      ],
      fixWhere: 'src/main/mule/order-batch.xml: the validation in map-order, before batch:aggregator',
      fix: [
        {
          label: 'Check the length of the note in UTF-8 bytes against 255, in the same validation',
          ok: true,
          note: 'The column counts bytes, so the check must count bytes. A note of 240 characters with accents is 268 bytes and fails alone in the step, not with 499 good orders.',
          log: [['WARN', 'order-batch: record 20310 failed in step map-order: ship_note is 268 bytes, limit 255'], ['INFO', 'order-batch keep-rejects: order stored in ORDER_REJECTS']],
        },
        {
          label: 'Lower the character limit in the validation to 200',
          ok: false,
          note: 'A note of 200 characters with many accents can still pass 255 bytes in a bad case, and good notes of 230 plain characters are rejected for no reason.',
          log: [['INFO', 'order-batch: 1900 notes rejected as too long']],
        },
        {
          label: 'Remove every non ASCII letter from the note before the insert',
          ok: false,
          note: 'The note passes, but the customer address hints and names are now wrong, such as a street name with the accent cut out.',
          log: [['WARN', 'order-batch: 3200 notes changed by the clean up']],
        },
        {
          label: 'Cut the note to 255 characters with the DataWeave function substring',
          ok: false,
          note: 'It cuts by character, and a cut note of 255 accented characters is still more than 255 bytes. The group fails the same way.',
          log: [['ERROR', 'order-batch: aggregator failed, ORA-12899, actual: 301, maximum: 255']],
        },
      ],
      deployed: [['INFO', 'order-batch: ship_note checked in UTF-8 bytes, 3 notes with accents rejected alone']],
      lesson: 'The first check was right in idea and wrong in unit. It only showed up when a note had accents. Check a limit in the unit the database uses, and test with accented text.',
    },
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
    second: {
      title: 'The carrier closes the SFTP session while the job is still reading the stream',
      symptom: 'The memory problem is gone, but the job stops about 30 minutes after it starts with 1.6 million rows of 4 million loaded.',
      error: 'org.mule.extension.sftp.api.SftpConnectionException: Connection closed by the server after the maximum session time of 1800 seconds',
      log: [
        ['DEBUG', 'shipment-batch: input is a stream, 4 threads, blocks of 50 records, heap 41%'],
        ['WARN', 'shipment-batch: input phase 40% read after 29 minutes, the stream is still open'],
        ['ERROR', 'shipment-batch: input phase failed: Connection closed by the server after the maximum session time of 1800 seconds'],
      ],
      causes: [
        { label: 'The stream stays open while the job reads it slowly, and the carrier server ends every SFTP session after 30 minutes.', ok: true },
        { label: 'The worker runs out of memory again because of the repeatable stream.', ok: false },
        { label: 'The carrier changed the password of the SFTP user.', ok: false },
        { label: 'The Batch Job has too many threads and the SFTP server refuses the extra connections.', ok: false },
      ],
      fixWhere: 'src/main/mule/shipment-batch.xml: a first step that copies the file to the disk of the worker, and the file:read that feeds the job',
      fix: [
        {
          label: 'Raise the connection idle timeout of the SFTP config to 2 hours',
          ok: false,
          note: 'The limit is the maximum session time of the server, not an idle time on the client. The server ends the session at 30 minutes anyway.',
          log: [['ERROR', 'shipment-batch: Connection closed by the server after the maximum session time of 1800 seconds']],
        },
        {
          label: 'Turn on keepAlive in the SFTP connection',
          ok: false,
          note: 'Keep alive messages stop an idle drop. A hard limit on session time is not an idle drop, so the session still ends at 30 minutes.',
          log: [['ERROR', 'shipment-batch: Connection closed by the server after the maximum session time of 1800 seconds']],
        },
        {
          label: 'Copy the file to the worker disk first, then feed the job from a File Read of the local copy and delete the copy in On Complete',
          ok: true,
          note: 'The SFTP session is used for the 3 minutes of the copy only. The job then reads a local file for as long as it needs, and memory stays small because the file is streamed.',
          log: [['INFO', 'shipment-batch: file copied to /tmp/shipments_20261113.csv in 3 minutes, session closed'], ['INFO', 'shipment-batch: input is a local stream']],
        },
        {
          label: 'Raise maxConcurrency to 16 so the job reads faster',
          ok: false,
          note: 'The input phase is one reader of the stream. More threads work after it and do not make the reading faster.',
          log: [['ERROR', 'shipment-batch: Connection closed by the server after the maximum session time of 1800 seconds']],
        },
      ],
      deployed: [['INFO', 'shipment-batch: local copy of the file, SFTP session open for 3 minutes']],
      lesson: 'Streaming kept the file out of the heap and kept the SFTP connection open for as long as the job needed. A stream is a connection too. Look at how long the source lets a session live.',
    },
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
    second: {
      title: 'A price correction with the same timestamp is ignored',
      symptom: 'The vendor corrects a wrong price and sends it with the same valid_from. The table keeps the wrong price and the job reports success.',
      error: 'No error: the update changed 0 rows and the job counted it as successful',
      log: [
        ['INFO', 'pricechange-batch: file has 120 correction rows, 120 distinct SKUs'],
        ['DEBUG', 'pricechange-batch: SKU-30055 update with valid_from 2026-11-18T06:00, rows changed 0'],
        ['INFO', 'pricechange-batch: instance {id} done, 120 successful, 0 failed'],
      ],
      causes: [
        { label: 'The latest row per SKU transform picks the older row of the two.', ok: false },
        { label: 'The maxConcurrency of 8 makes the correction run before the original price.', ok: false },
        { label: 'The correction file is read from the wrong folder and the rows never reach the job.', ok: false },
        { label: 'The guard valid_from less than the new value only lets a strictly newer time through, and a correction has the same time as the price it fixes.', ok: true },
      ],
      fixWhere: 'src/main/mule/pricechange-batch.xml: the SQL of update-price and a revision column in the file and the table',
      fix: [
        {
          label: 'Change the guard to valid_from less than or equal to the new value',
          ok: false,
          note: 'The correction passes, but so does any replay of an older file with the same time, in any order, and the older price can win again.',
          log: [['WARN', 'pricechange-batch: SKU-30055 updated by a replayed row of the first file']],
        },
        {
          label: 'Add a revision number to the file and the table, guard on valid_from and then revision, and log the rows changed',
          ok: true,
          note: 'The newer valid_from wins, and for the same valid_from the higher revision wins. A replay of an older revision changes 0 rows, which is right, and the log shows it.',
          log: [['INFO', 'pricechange-batch: SKU-30055 revision 2 applied, rows changed 1']],
        },
        {
          label: 'Remove the guard and keep one row per SKU',
          ok: false,
          note: 'Rows of two files that run one after the other can arrive in any order, and an old file replayed late overwrites a newer price.',
          log: [['WARN', 'pricechange-batch: SKU-30055 older price written by a late file']],
        },
        {
          label: 'Delete the SKU rows of the correction before the job and insert them again',
          ok: false,
          note: 'The window between the delete and the insert shows no price on the shelf label, and the guard is gone for these rows.',
          log: [['WARN', 'Stores: 120 SKUs show no price for 4 minutes']],
        },
      ],
      deployed: [['INFO', 'pricechange-batch: guard on valid_from and revision, corrections applied, rows changed counted per run']],
      lesson: 'The guard fixed the order problem, and its strict comparison turned a correction into a silent no-op. When an update can change 0 rows, count and log those rows, and give the data a version.',
    },
    cause: 'A Batch Job does not keep the order of records. It reads the input in blocks and runs the records on several threads, so two rows for the same SKU are written in any order. The unguarded UPDATE let the 09:00 row overwrite the 17:00 row.',
    runbook: {
      quick: 'Find the SKUs with more than one row and apply the latest price by hand.',
      permanent: 'Reduce the input to one row per key (latest by valid_from) before the job, and guard the update with a valid_from comparison so an older row never replaces a newer one.',
      where: ['src/main/mule/pricechange-batch.xml: the latest row transform and the WHERE of update-price'],
      prevent: ['Never rely on record order inside a Batch Job', 'Compare table prices with the file after each run and alert on a difference'],
    },
  },

  {
    id: 'batch-parallel-bulk-deadlock',
    title: 'Parallel bulk updates lock the same rows in different orders',
    severity: 'P2',
    error: 'com.microsoft.sqlserver.jdbc.SQLServerException: Transaction (Process ID 71) was deadlocked on lock resources with another process and has been chosen as the deadlock victim. Rerun the transaction.',
    symptom: 'The stock job ends with thousands of failed records, always in groups of 200. The failures change from night to night.',
    story:
      'stockadjust-batch-load applies the nightly stock adjustments of Brightmart. Each group of 200 records goes to the database as one bulk update by SKU. The job runs with 16 threads and the groups are filled in the order records arrive, so two groups often hold the same SKUs in a different order. Thread A locks SKU 10 then SKU 20, thread B locks SKU 20 then SKU 10, and SQL Server picks one as the victim. Tonight 9 groups were chosen as victims.',
    app: 'stockadjust-batch-load',
    flow: {
      name: 'stockadjust-batchFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', '/upload/adjust_*.csv'],
        ['load', 'Batch Job', 'maxConcurrency 16, maxFailedRecords 5000'],
        ['step', 'Batch Step', 'map the adjustment'],
        ['agg', 'Batch Aggregator', 'size 200, Database Bulk update by SKU, records in arrival order'],
      ],
      handler: null,
      after: [
        ['src', 'SFTP On New or Updated File', '/upload/adjust_*.csv'],
        ['load', 'Batch Job', 'maxConcurrency 4, maxFailedRecords 5000'],
        ['step', 'Batch Step', 'map the adjustment'],
        ['agg', 'Batch Aggregator', 'size 200, sort by SKU, then Database Bulk update'],
      ],
    },
    failAt: 'agg',
    metrics: [
      { id: 'deadlocks', label: 'Deadlock victims tonight', start: 9, broken: 0.5, patched: 0, fixed: -9 },
      { id: 'failed', label: 'Adjustments not applied', start: 1800, broken: 0, patched: -1800, fixed: -1800 },
      { id: 'applied', label: 'Adjustments applied (thousands)', start: 118.2, broken: 0, patched: 1.8, fixed: 1.8, max: 120 },
    ],
    logs: {
      start: [
        ['ERROR', 'stockadjust-batch: aggregator of step map-adjustment failed: SQLServerException: Transaction (Process ID 71) was deadlocked on lock resources with another process and has been chosen as the deadlock victim.'],
        ['WARN', 'stockadjust-batch: 200 records of the group marked failed'],
      ],
      broken: [
        ['INFO', 'stockadjust-batch: instance {id} done, 118200 successful, 1800 failed'],
        ['WARN', 'Stores: stock of 1800 SKUs was not adjusted overnight'],
      ],
      patched: [['INFO', 'Support: failed group {n} applied by hand with one thread']],
      fixed: [['INFO', 'stockadjust-batch: group {n} sorted by SKU and updated, no lock wait']],
    },
    evidence: [
      { title: 'Database team: deadlock graph', text: 'Process 71: holds a key lock on STOCK, sku SKU-10442, waits for sku SKU-20871\nProcess 83: holds a key lock on STOCK, sku SKU-20871, waits for sku SKU-10442\nVictim: process 71. Each process runs one bulk update of 200 rows.' },
      { title: 'The aggregator in stockadjust-batch.xml', text: '<batch:aggregator size="200">\n  <db:bulk-update config-ref="Stock_DB">\n    <db:sql>UPDATE STOCK SET qty = qty + :delta WHERE sku = :sku</db:sql>\n  </db:bulk-update>\n</batch:aggregator>\n<!-- the group is sent in the order the records came in -->' },
    ],
    quick: {
      options: [
        { label: 'Take the failed records from the instance, and load them again by hand with one thread', ok: true, note: 'One thread cannot deadlock with itself, so the 1,800 adjustments are applied before the stores open. The next night 16 threads lock in different orders again.', log: [['INFO', 'Manual: 1800 failed adjustments reloaded with maxConcurrency 1'], ['INFO', 'stockadjust-batch: rerun instance done, 1800 successful']] },
        { label: 'Raise the lock timeout of the database to 60 seconds', ok: false, note: 'A deadlock is a cycle, not a long wait. Nobody gives way, so SQL Server still picks a victim as soon as it sees the cycle.' },
        { label: 'Restart the application', ok: false, note: 'The file was already read and the failed groups stay failed. The next run has the same thread count and the same unordered groups.', log: [['INFO', 'Restart of stockadjust-batch-load'], ['ERROR', 'SQLServerException: Transaction (Process ID 71) was deadlocked on lock resources']] },
      ],
      relapse: 10,
      back: [['INFO', 'stockadjust-batch: instance created, 121400 records'], ['ERROR', 'SQLServerException: Transaction (Process ID 64) was deadlocked on lock resources with another process and has been chosen as the deadlock victim.']],
    },
    permanent: {
      file: 'src/main/mule/stockadjust-batch.xml',
      where: 'Anypoint Studio: the Batch Job General tab (Max Concurrency) and the input parameters of the bulk update in the aggregator',
      lang: 'xml',
      before: `<batch:job jobName="stockadjust-batch" maxConcurrency="16" maxFailedRecords="5000">
  <batch:process-records>
    <batch:step name="map-adjustment">
      <ee:transform doc:name="to STOCK row"/>
      <batch:aggregator size="200">
        <db:bulk-update config-ref="Stock_DB">
          <db:sql>UPDATE STOCK SET qty = qty + :delta WHERE sku = :sku</db:sql>
          <db:input-parameters>#[payload]</db:input-parameters>
        </db:bulk-update>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>`,
      options: [
        {
          label: 'Sort each group by SKU before the bulk update and lower the threads to 4',
          ok: true,
          note: 'When every thread takes its row locks in the same order, a thread may wait for another but they cannot wait for each other in a cycle. Sorting removes the deadlock. Fewer threads also lower the waits for the same rows. The sort runs on 200 records only, so it costs nothing.',
          after: `<batch:job jobName="stockadjust-batch"
    maxConcurrency="\${batch.stock.threads}" maxFailedRecords="5000">
  <batch:process-records>
    <batch:step name="map-adjustment">
      <ee:transform doc:name="to STOCK row"/>
      <batch:aggregator size="200">
        <db:bulk-update config-ref="Stock_DB">
          <db:sql>UPDATE STOCK SET qty = qty + :delta WHERE sku = :sku</db:sql>
          <db:input-parameters>#[payload orderBy $.sku]</db:input-parameters>
        </db:bulk-update>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>
<!-- config-prod.yaml: batch.stock.threads: "4" -->`,
        },
        {
          label: 'Wrap the bulk update in until-successful with 5 retries',
          ok: false,
          note: 'A retry often passes, so fewer groups fail. But the cause stays, every deadlock costs a rollback and a second run of 200 rows, and the database team sees more of them as the file grows.',
          after: `<batch:job jobName="stockadjust-batch" maxConcurrency="16" maxFailedRecords="5000">
  <batch:process-records>
    <batch:step name="map-adjustment">
      <ee:transform doc:name="to STOCK row"/>
      <batch:aggregator size="200">
        <until-successful maxRetries="5" millisBetweenRetries="1000">
          <db:bulk-update config-ref="Stock_DB">
            <db:sql>UPDATE STOCK SET qty = qty + :delta WHERE sku = :sku</db:sql>
            <db:input-parameters>#[payload]</db:input-parameters>
          </db:bulk-update>
        </until-successful>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
        {
          label: 'Set maxConcurrency to 1',
          ok: false,
          note: 'No deadlock is possible with one thread, but 120,000 adjustments in one line run 8 times longer, and the job misses the opening of the stores. The unordered group is still there for the day someone raises the threads.',
          after: `<batch:job jobName="stockadjust-batch" maxConcurrency="1" maxFailedRecords="5000">
  <batch:process-records>
    <batch:step name="map-adjustment">
      <ee:transform doc:name="to STOCK row"/>
      <batch:aggregator size="200">
        <db:bulk-update config-ref="Stock_DB">
          <db:sql>UPDATE STOCK SET qty = qty + :delta WHERE sku = :sku</db:sql>
          <db:input-parameters>#[payload]</db:input-parameters>
        </db:bulk-update>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
      ],
    },
    retest: [
      ['INFO', 'stockadjust-batch: instance created, 121400 records, 4 threads'],
      ['DEBUG', 'stockadjust-batch: group sorted by sku, bulk update of 200 rows in 85 ms'],
      ['INFO', 'stockadjust-batch: instance done, 121400 successful, 0 failed, 0 deadlock victims'],
    ],
    second: {
      title: 'A restart in the middle of the job applies a stock delta twice',
      symptom: 'After a worker restart at 02:10, 3,600 SKUs have double the adjustment. Stock on the shelf and in the system differ.',
      error: 'No error: qty = qty + delta ran again for groups that were already applied',
      log: [
        ['WARN', 'Worker restarted by the platform at 02:10, stockadjust-batch instance {id} resumed'],
        ['INFO', 'stockadjust-batch: 18 groups of 200 records run again after the restart'],
        ['WARN', 'Stock check: SKU-10442 qty 140, expected 70 (adjustment +70 applied twice)'],
      ],
      causes: [
        { label: 'The sort by SKU lets two threads change the same SKU at the same time.', ok: false },
        { label: 'The lower thread count of 4 makes the groups slower and they time out.', ok: false },
        { label: 'The database rolled back the groups that deadlocked and applied them in a wrong order.', ok: false },
        { label: 'The update adds a delta to the current quantity, so a group that ran again after the restart is applied a second time.', ok: true },
      ],
      fixWhere: 'src/main/mule/stockadjust-batch.xml: the SQL in the aggregator and a table STOCK_ADJUST_APPLIED with the adjustment id as key',
      fix: [
        {
          label: 'Wrap the bulk update in Until Successful with 5 retries',
          ok: false,
          note: 'A retry runs a group again, and a delta that is added again is the same problem. It makes double application more likely, not less.',
          log: [['WARN', 'stockadjust-batch: group {n} applied twice after a retry']],
        },
        {
          label: 'Set maxConcurrency to 1',
          ok: false,
          note: 'It does not stop a restart from running a group again. The 18 groups are run again by the single thread in the same way.',
          log: [['WARN', 'stockadjust-batch: 18 groups run again, quantities doubled']],
        },
        {
          label: 'Insert each adjustment id into STOCK_ADJUST_APPLIED in the same transaction, and only add the delta for ids that were not yet stored',
          ok: true,
          note: 'The id is the primary key, so a second try of the same adjustment finds the id and changes nothing. The table and the stock change commit together, so there is no half state.',
          log: [['INFO', 'stockadjust-batch: 18 groups run again, 3600 adjustments already applied, 0 changed']],
        },
        {
          label: 'Take a copy of the STOCK table before each run and restore it after a restart',
          ok: false,
          note: 'The restore also removes the adjustments that were good and the stores sell against old stock while the job runs again.',
          log: [['WARN', 'Stock: restore of STOCK took 41 minutes, sales saw old quantities']],
        },
      ],
      deployed: [['INFO', 'stockadjust-batch: adjustments keyed by id, a rerun of a group changes 0 rows']],
      lesson: 'Removing the deadlocks let the job reach the next problem, a restart in the middle. An update that adds to a value is not safe to run twice. Give each change an id that the database checks.',
    },
    cause: 'Each thread ran one bulk update that locks 200 rows, and the rows were in the order the records arrived. Two threads that need the same SKUs in different orders wait for each other in a cycle. The database breaks the cycle by rolling one of them back, which marked its 200 records as failed.',
    runbook: {
      quick: 'Load the failed records again by hand with one thread.',
      permanent: 'Sort every group by the key before the bulk call so all threads lock rows in the same order, and keep maxConcurrency at what the table can take, as a property.',
      where: ['src/main/mule/stockadjust-batch.xml: orderBy in the bulk update and maxConcurrency of the job', 'src/main/resources/config-prod.yaml: batch.stock.threads'],
      prevent: ['Ask the database team for a deadlock count each morning', 'Test with 16 threads and a file that repeats the same SKUs'],
    },
  },

  {
    id: 'batch-two-replicas-two-runs',
    title: 'Both replicas of the app start the nightly job',
    severity: 'P2',
    error: 'No error: every replenishment order is sent to the supplier twice',
    symptom: 'Suppliers receive each replenishment order twice at 03:00. Runtime Manager shows two batch instances for one night.',
    story:
      'replenish-batch-load runs a Scheduler at 03:00, reads the open replenishment needs of Brightmart and starts a Batch Job that creates one supplier order per need. For peak season the app was scaled to 2 replicas. A Scheduler runs on every replica, so both fire at 03:00:00 and both start a job on the same needs. 640 needs became 1,280 supplier orders.',
    app: 'replenish-batch-load',
    flow: {
      name: 'replenish-batchFlow',
      steps: [
        ['src', 'Scheduler', 'every night at 03:00, on 2 replicas'],
        ['load', 'Batch Job', 'open replenishment needs'],
        ['step', 'Batch Step', 'create the supplier order'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every night at 03:00, on 2 replicas'],
        ['claim', 'Object Store Store', 'key = run date, failIfPresent, the loser stops'],
        ['load', 'Batch Job', 'open replenishment needs, started once'],
        ['step', 'Batch Step', 'create the supplier order'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'dupes', label: 'Supplier orders sent twice', start: 640, broken: 20, patched: -640, fixed: 0 },
      { id: 'instances', label: 'Batch instances for tonight', start: 2, broken: 0, patched: -1, fixed: -1 },
      { id: 'calls', label: 'Supplier complaints', start: 11, broken: 0.5, patched: -11, fixed: -11 },
    ],
    logs: {
      start: [
        ['INFO', 'replenish-batch replica-0: instance 3c1d created, 640 records'],
        ['INFO', 'replenish-batch replica-1: instance e902 created, 640 records'],
      ],
      broken: [
        ['INFO', 'replenish-batch 3c1d: supplier order {n} created'],
        ['INFO', 'replenish-batch e902: supplier order {n} created'],
      ],
      patched: [['INFO', 'Buyers: duplicate supplier order {n} cancelled in the supplier portal']],
      fixed: [['INFO', 'replenish-batch: run 2026-11-16 claimed by replica-0, supplier order {n} created']],
    },
    evidence: [
      { title: 'Runtime Manager: the app', text: 'replenish-batch-load: 2 replicas\nreplica-0: Scheduler fired 03:00:00.012\nreplica-1: Scheduler fired 03:00:00.034\nBoth started the flow. They share no state in memory.' },
      { title: 'The flow in replenish-batch.xml', text: '<flow name="replenish-batchFlow">\n  <scheduler>\n    <scheduling-strategy><cron expression="0 0 3 * * ?"/></scheduling-strategy>\n  </scheduler>\n  <db:select config-ref="Replen_DB">...</db:select>\n  <batch:job jobName="replenish-batch">...</batch:job>\n</flow>' },
    ],
    quick: {
      options: [
        { label: 'Cancel the second set of supplier orders in the supplier portal and set the app to 1 replica until the fix is out', ok: true, note: 'The suppliers get one order each and one Scheduler fires. When someone scales to 2 replicas for load, it happens again.', log: [['INFO', 'Buyers: 640 duplicate supplier orders cancelled'], ['INFO', 'Runtime Manager: replenish-batch-load set to 1 replica']] },
        { label: 'Set a different start time for each replica', ok: false, note: 'Both still run the job once, only at two times, and each one reads the same open needs. The orders are still created twice.' },
        { label: 'Delete the second batch instance in Runtime Manager', ok: false, note: 'By then both instances have already queued and sent most of their orders. Deleting one stops the rest of it, and the duplicates already sent stay.' },
      ],
      relapse: 10,
      back: [['INFO', 'Runtime Manager: replenish-batch-load scaled to 2 replicas for the season'], ['INFO', 'replenish-batch: second instance created at 03:00:00']],
    },
    permanent: {
      file: 'src/main/mule/replenish-batch.xml',
      where: 'Anypoint Studio: the flow after the Scheduler, with a persistent Object Store in global elements',
      lang: 'xml',
      before: `<flow name="replenish-batchFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 3 * * ?"/></scheduling-strategy>
  </scheduler>
  <db:select config-ref="Replen_DB">
    <db:sql>SELECT sku, supplier, qty FROM REPLEN_NEED WHERE status = 'OPEN'</db:sql>
  </db:select>
  <batch:job jobName="replenish-batch">
    <batch:process-records>
      <batch:step name="create-order">
        <http:request config-ref="Supplier_API" method="POST" path="/orders"/>
      </batch:step>
    </batch:process-records>
  </batch:job>
</flow>`,
      options: [
        {
          label: 'Claim the run with one atomic store of a key for the date, and stop on the replica that loses',
          ok: true,
          note: 'The persistent Object Store is shared by the replicas. A store with failIfPresent is one atomic step, so exactly one replica writes the key and the other gets a key exists error and ends its run. It works for any number of replicas and for a restart in the same night. The entry expires after 2 days.',
          after: `<os:object-store name="runClaims" persistent="true"
    entryTtl="2" entryTtlUnit="DAYS"/>
<flow name="replenish-batchFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 3 * * ?"/></scheduling-strategy>
  </scheduler>
  <try>
    <os:store key="#['replenish-' ++ now() as String {format: 'yyyy-MM-dd'}]"
        failIfPresent="true" objectStore="runClaims">
      <os:value>#[server.host]</os:value>
    </os:store>
    <error-handler>
      <on-error-continue type="OS:KEY_ALREADY_EXISTS">
        <logger level="INFO" message="run already claimed by another replica, stopping"/>
        <set-variable variableName="claimed" value="#[false]"/>
      </on-error-continue>
    </error-handler>
  </try>
  <choice>
    <when expression="#[vars.claimed default true]">
      <db:select config-ref="Replen_DB">
        <db:sql>SELECT sku, supplier, qty FROM REPLEN_NEED WHERE status = 'OPEN'</db:sql>
      </db:select>
      <batch:job jobName="replenish-batch">...</batch:job>
    </when>
  </choice>
</flow>`,
        },
        {
          label: 'Check the database for a run of today first, and insert one if there is none',
          ok: false,
          note: 'Both replicas read at 03:00:00 and both find no run, so both insert one and both go on. A check and an insert in two steps is not atomic. It needs one statement that can fail, such as a unique key.',
          after: `<flow name="replenish-batchFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 3 * * ?"/></scheduling-strategy>
  </scheduler>
  <db:select config-ref="Replen_DB" target="runs">
    <db:sql>SELECT COUNT(*) AS n FROM REPLEN_RUN WHERE run_date = CURRENT_DATE</db:sql>
  </db:select>
  <choice>
    <when expression="#[vars.runs[0].n == 0]">
      <db:insert config-ref="Replen_DB">
        <db:sql>INSERT INTO REPLEN_RUN (run_date) VALUES (CURRENT_DATE)</db:sql>
      </db:insert>
      <batch:job jobName="replenish-batch">...</batch:job>
    </when>
  </choice>
</flow>`,
        },
        {
          label: 'Set disallowConcurrentExecution="true" on the Scheduler',
          ok: false,
          note: 'The setting stops a second run on the same replica while one is running. The replicas do not know each other, so each one still fires its own Scheduler.',
          after: `<flow name="replenish-batchFlow">
  <scheduler disallowConcurrentExecution="true">
    <scheduling-strategy><cron expression="0 0 3 * * ?"/></scheduling-strategy>
  </scheduler>
  <db:select config-ref="Replen_DB">...</db:select>
  <batch:job jobName="replenish-batch">...</batch:job>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'replenish-batch replica-0: run 2026-11-17 claimed'],
      ['INFO', 'replenish-batch replica-1: run already claimed by another replica, stopping'],
      ['INFO', 'replenish-batch: instance done, 652 supplier orders, 0 duplicates, 2 replicas running'],
    ],
    second: {
      title: 'The replica that claimed the night died and nobody ran the job',
      symptom: 'On one night no supplier order is created at all. The claim exists and the run never finished.',
      error: 'No error: the claim key replenish-2026-11-19 exists and no batch instance is running',
      log: [
        ['INFO', 'replenish-batch replica-0: run 2026-11-19 claimed'],
        ['WARN', 'Worker replica-0 restarted by the platform at 03:00:20'],
        ['INFO', 'replenish-batch replica-1: run already claimed by another replica, stopping'],
      ],
      causes: [
        { label: 'The cron expression of the Scheduler is wrong on one of the replicas.', ok: false },
        { label: 'The claim was written before the job ran, the replica that held it died, and the other replica stops because the key exists.', ok: true },
        { label: 'The Object Store entry expired too early because of a short TTL.', ok: false },
        { label: 'The supplier API refused all orders during the night.', ok: false },
      ],
      fixWhere: 'src/main/mule/replenish-batch.xml: a done marker in batch:on-complete and a recovery flow with a Scheduler at 03:30',
      fix: [
        {
          label: 'Write a done marker in On Complete, and add a 03:30 flow that takes the run over when the claim has no done marker, using one more failIfPresent store as the takeover claim',
          ok: true,
          note: 'A claim without a done marker 30 minutes later means the owner died. The takeover key is also atomic, so only one replica runs the job again, and the supplier call is protected by the need id.',
          log: [['INFO', 'replenish-recovery: run 2026-11-19 has no done marker, takeover claimed by replica-1'], ['INFO', 'replenish-batch: instance created, 640 records']],
        },
        {
          label: 'Remove the claim in the error handler of the flow',
          ok: false,
          note: 'An error handler does not run when the worker is killed by the platform. The claim stays and the night is lost in the same way.',
          log: [['WARN', 'replenish-batch: worker killed, no error handler ran']],
        },
        {
          label: 'Shorten the TTL of the claim to 10 minutes',
          ok: false,
          note: 'The other replica can then claim the same night again while the first one is still running a job of 25 minutes, and the orders are doubled again.',
          log: [['WARN', 'replenish-batch: run 2026-11-19 claimed a second time by replica-1']],
        },
        {
          label: 'Delete the claim key by hand each morning',
          ok: false,
          note: 'It repairs the next night but not this one, and a person must remember it. A deleted claim during a running job allows a second run.',
          log: [['INFO', 'Ops: claim key deleted by hand']],
        },
      ],
      deployed: [['INFO', 'replenish-batch: done marker written in On Complete, recovery flow checks at 03:30']],
      lesson: 'The claim made sure one replica runs the job, and then the whole run depended on that one replica. A lock needs a way to tell finished work from abandoned work. Add a done marker and a recovery path.',
    },
    cause: 'A Scheduler runs on every replica of the app, and the replicas share nothing in memory. With 2 replicas the cron fired twice and each replica started its own Batch Job on the same open needs, so every supplier order was created twice.',
    runbook: {
      quick: 'Cancel the duplicate orders and run on 1 replica until the flow is fixed.',
      permanent: 'Claim the run before the job with one atomic write to a shared persistent Object Store, keyed by the run date, and let the replica that fails the write stop.',
      where: ['src/main/mule/replenish-batch.xml: the os:store with failIfPresent after the Scheduler, and the persistent object store'],
      prevent: ['Review every Scheduler flow when an app is scaled to more than 1 replica', 'Make the supplier order call idempotent with the need id as key'],
    },
  },

  {
    id: 'batch-input-cursor-too-old',
    title: 'The input phase keeps one database cursor open for hours',
    severity: 'P2',
    error: 'java.sql.SQLException: ORA-01555: snapshot too old: rollback segment number 31 with name "_SYSSMU31$" too small',
    symptom: 'The history load dies about 2 hours after it starts, before any step has finished. Some nights it works.',
    story:
      'history-batch-load copies the daily sales history of Bayline Carriers deliveries to Brightmart into a reporting table. The Batch Job input phase is one Database Select of 12 million rows, streamed. The input phase writes each row to the batch queue before the job starts to process, and that takes about 2.5 hours. The source database is updated all night, and its undo is kept for 15 minutes. The cursor needs the data as it was at the start, so late in the read Oracle can no longer build it.',
    app: 'history-batch-load',
    flow: {
      name: 'history-batchFlow',
      steps: [
        ['src', 'Scheduler', 'every night at 22:00'],
        ['load', 'Batch Job', 'input: one Database Select of 12 million rows, streaming'],
        ['step', 'Batch Step', 'map and insert into SALES_HISTORY'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every night at 22:00'],
        ['load', 'Batch Job', 'one job per key range of 250,000 ids, each input phase 4 minutes'],
        ['step', 'Batch Step', 'map and insert into SALES_HISTORY'],
      ],
    },
    failAt: 'load',
    metrics: [
      { id: 'read', label: 'Rows queued (millions)', start: 8.4, broken: 0, patched: 1.2, fixed: 1.2, max: 12 },
      { id: 'cursor', label: 'Cursor open (minutes)', start: 130, broken: 0, patched: -90, fixed: -126 },
      { id: 'loaded', label: 'Rows in SALES_HISTORY (millions)', start: 0, broken: 0, patched: 1, fixed: 1.2, max: 12 },
    ],
    logs: {
      start: [
        ['INFO', 'history-batch: input phase started, streaming 12000000 rows'],
        ['ERROR', 'history-batch: input phase failed after 8400000 rows: java.sql.SQLException: ORA-01555: snapshot too old'],
      ],
      broken: [
        ['WARN', 'history-batch: instance {id} stopped, 0 steps run'],
        ['WARN', 'Reporting: yesterday sales are missing in the dashboard'],
      ],
      patched: [['INFO', 'history-batch: day loaded after the update window, block {n} done']],
      fixed: [['INFO', 'history-batch: range {n} read in 4 minutes, block of 100 done']],
    },
    evidence: [
      { title: 'Database team', text: 'UNDO_RETENTION = 900 seconds\nThe cursor of history-batch-load was opened at 22:00:04 and was still being read at 00:14.\nThe source table gets about 400 changes a second between 22:00 and 04:00.' },
      { title: 'The input of history-batch.xml', text: '<batch:job jobName="history-batch">\n  <batch:input>\n    <db:select config-ref="Source_DB" fetchSize="1000">\n      <db:sql>SELECT id, sku, store, qty, sold_at FROM SALES WHERE sold_at >= TRUNC(SYSDATE) - 1</db:sql>\n    </db:select>\n  </batch:input>\n  ...\n</batch:job>' },
    ],
    quick: {
      options: [
        { label: 'Run the load again at 04:30, after the source database stops its overnight updates', ok: true, note: 'With almost no changes, the undo of the cursor is enough and the day loads by 07:00. Anything that changes the source overnight makes it fail again.', log: [['INFO', 'Scheduler: history-batch start moved to 04:30 for tonight'], ['INFO', 'history-batch: input phase done, 12000000 rows in 2.4 hours']] },
        { label: 'Run the load again now', ok: false, note: 'The source is at its busiest. The cursor runs out of undo at about the same point.', log: [['ERROR', 'java.sql.SQLException: ORA-01555: snapshot too old']] },
        { label: 'Raise maxConcurrency of the job to 16 so the queue is filled faster', ok: false, note: 'The input phase is one reader of one cursor. More threads work on the steps after it, and do not speed the reading.' },
      ],
      relapse: 10,
      back: [['INFO', 'history-batch: 12600000 rows tonight, the source batch ran late until 05:10'], ['ERROR', 'java.sql.SQLException: ORA-01555: snapshot too old']],
    },
    permanent: {
      file: 'src/main/mule/history-batch.xml',
      where: 'Anypoint Studio: a foreach over key ranges before the Batch Job, and the Database Select of the input phase',
      lang: 'xml',
      before: `<flow name="history-batchFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 22 * * ?"/></scheduling-strategy>
  </scheduler>
  <batch:job jobName="history-batch">
    <batch:input>
      <db:select config-ref="Source_DB" fetchSize="1000">
        <db:sql>SELECT id, sku, store, qty, sold_at FROM SALES
                WHERE sold_at >= TRUNC(SYSDATE) - 1</db:sql>
      </db:select>
    </batch:input>
    <batch:process-records>
      <batch:step name="load-history">...</batch:step>
    </batch:process-records>
  </batch:job>
</flow>`,
      options: [
        {
          label: 'Read the source in key ranges of 250,000 ids, one short query and one batch job per range',
          ok: true,
          note: 'Each query opens a cursor that lives for about 4 minutes, well inside the 15 minutes of undo. Ranges by id mean no query depends on a snapshot from hours ago, and a failed range can be run again alone. The ranges come from a small query for the lowest and highest id.',
          after: `<flow name="history-batchFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 22 * * ?"/></scheduling-strategy>
  </scheduler>
  <db:select config-ref="Source_DB" target="bounds">
    <db:sql>SELECT MIN(id) AS lo, MAX(id) AS hi FROM SALES
            WHERE sold_at >= TRUNC(SYSDATE) - 1</db:sql>
  </db:select>
  <foreach collection="#[(vars.bounds[0].lo to vars.bounds[0].hi) filter (($ - vars.bounds[0].lo) mod \${batch.history.range} == 0)]">
    <set-variable variableName="from" value="#[payload]"/>
    <batch:job jobName="history-batch">
      <batch:input>
        <db:select config-ref="Source_DB" fetchSize="1000">
          <db:sql>SELECT id, sku, store, qty, sold_at FROM SALES
                  WHERE id &gt;= :from AND id &lt; :from + :range ORDER BY id</db:sql>
          <db:input-parameters>#[{ from: vars.from, range: p('batch.history.range') as Number }]</db:input-parameters>
        </db:select>
      </batch:input>
      <batch:process-records>
        <batch:step name="load-history">...</batch:step>
      </batch:process-records>
    </batch:job>
  </foreach>
</flow>
<!-- config-prod.yaml: batch.history.range: "250000" -->`,
        },
        {
          label: 'Raise fetchSize to 50000',
          ok: false,
          note: 'Fewer round trips make the read a little faster, but the queue write is the slow part and the cursor still stays open for hours. It also holds 50,000 rows per fetch in the heap.',
          after: `<batch:job jobName="history-batch">
  <batch:input>
    <db:select config-ref="Source_DB" fetchSize="50000">
      <db:sql>SELECT id, sku, store, qty, sold_at FROM SALES
              WHERE sold_at >= TRUNC(SYSDATE) - 1</db:sql>
    </db:select>
  </batch:input>
  <batch:process-records>
    <batch:step name="load-history">...</batch:step>
  </batch:process-records>
</batch:job>`,
        },
        {
          label: 'Set streaming="false" so the select reads everything at once',
          ok: false,
          note: 'The cursor closes sooner, but 12 million rows are now in the heap as one list and the worker runs out of memory before the Batch Job begins.',
          after: `<batch:job jobName="history-batch">
  <batch:input>
    <db:select config-ref="Source_DB" streaming="false">
      <db:sql>SELECT id, sku, store, qty, sold_at FROM SALES
              WHERE sold_at >= TRUNC(SYSDATE) - 1</db:sql>
    </db:select>
  </batch:input>
  <batch:process-records>
    <batch:step name="load-history">...</batch:step>
  </batch:process-records>
</batch:job>`,
        },
      ],
    },
    retest: [
      ['INFO', 'history-batchFlow: ids 41000000 to 53000000, 48 ranges of 250000'],
      ['DEBUG', 'history-batch: range 17 input phase done in 4 minutes, cursor closed'],
      ['INFO', 'history-batchFlow: 48 ranges done, 12000000 successful, 0 failed, longest cursor 5 minutes'],
    ],
    second: {
      title: 'All 48 range jobs start at once and exhaust the database pool',
      symptom: 'The cursor error is gone, but the target database pool is full for an hour and half of the ranges fail.',
      error: 'org.mule.extension.db.api.exception.connection.ConnectionCreationException: Timeout waiting for a connection from the pool',
      log: [
        ['INFO', 'history-batchFlow: 48 batch instances created within 3 seconds'],
        ['WARN', 'History_DB pool: 20 of 20 connections in use, 140 requests waiting'],
        ['ERROR', 'history-batch: range {n} step load-history failed: Timeout waiting for a connection from the pool'],
      ],
      causes: [
        { label: 'The foreach does not wait for a Batch Job to end, so all 48 jobs run at the same time and share one pool of 20 connections.', ok: true },
        { label: 'The range size of 250,000 ids is too big and each query is slow.', ok: false },
        { label: 'The source database still runs out of undo for the cursors.', ok: false },
        { label: 'The History_DB credentials expired during the night.', ok: false },
      ],
      fixWhere: 'src/main/mule/history-batch.xml: publish the ranges to a persistent VM queue and read them with one consumer',
      fix: [
        {
          label: 'Raise the pool of History_DB to 200 connections',
          ok: false,
          note: 'The target database must take 48 jobs at once, and the sessions of the database team limit is far lower. The load stays a burst, not a plan.',
          log: [['WARN', 'History_DB: 200 sessions, CPU 96%, DBA asks to stop the job']],
        },
        {
          label: 'Set maxConcurrency to 1 on each Batch Job',
          ok: false,
          note: 'Each job has one thread, and there are still 48 jobs at the same time. The total load is smaller and the pool is still shared by 48 jobs.',
          log: [['WARN', 'History_DB pool: 20 of 20 connections in use, 90 requests waiting']],
        },
        {
          label: 'Wrap the Batch Job in Until Successful',
          ok: false,
          note: 'The job call returns at once when the instance is created, so Until Successful sees no error and waits for nothing.',
          log: [['INFO', 'history-batchFlow: 48 batch instances created within 3 seconds']],
        },
        {
          label: 'Publish each range as a message to a persistent VM queue and read it with a listener with one consumer, so one range job runs at a time',
          ok: true,
          note: 'A range job ends before the next message is taken, when On Complete confirms the message. The pool is used by one job, and a failed range stays on the queue and is run again alone.',
          log: [['INFO', 'history-batchFlow: 48 ranges published to the queue history-ranges'], ['INFO', 'history-batch: range 1 started, History_DB pool 4 of 20']],
        },
      ],
      deployed: [['INFO', 'history-batch: one range at a time from history-ranges, pool use under 25%']],
      lesson: 'Short ranges removed the old cursor and turned one long job into 48 jobs that ran together. Starting a Batch Job does not wait for it to end. Check how many jobs run at the same time.',
    },
    cause: 'The input phase read all 12 million rows through one cursor, and writing them to the batch queue took 2.5 hours. A cursor sees the data as it was when the query started, and the source kept changing. After the 15 minutes of undo were used up Oracle could no longer build that old view and raised ORA-01555.',
    runbook: {
      quick: 'Run the load after the overnight updates of the source have ended.',
      permanent: 'Read a big source in key ranges, one short query per range, so no cursor stays open longer than the undo of the source. Take the range size from a property.',
      where: ['src/main/mule/history-batch.xml: the bounds query, the foreach and the range in the input select', 'src/main/resources/config-prod.yaml: batch.history.range'],
      prevent: ['Alert when an input phase takes longer than 10 minutes', 'Ask for the undo retention of every source database you read in a Batch Job'],
    },
  },

  {
    id: 'batch-no-retry-on-503',
    title: 'A short partner outage fails 3,100 records for good',
    severity: 'P3',
    error: 'HTTP POST on resource \'https://api.bayline.example.com/v2/events\' failed: service unavailable (503).',
    symptom: 'The tracking job ends with 3,100 failed records. Each one failed in the same 4 minute window and nothing was retried.',
    story:
      'tracking-batch-load sends the tracking events of Brightmart orders to Bayline Carriers, one HTTP call per record in a Batch Step. At 01:12 the carrier API was redeployed and answered 503 for 4 minutes. The step has no retry, so every record that ran in that window was marked failed, 3,100 in all. When the API came back the job went on, and the failed records stayed failed.',
    app: 'tracking-batch-load',
    flow: {
      name: 'tracking-batchFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', '/upload/events_*.csv'],
        ['load', 'Batch Job', 'maxFailedRecords 10000'],
        ['step', 'Batch Step', 'HTTP Request POST /v2/events, one per record, no retry'],
      ],
      handler: null,
      after: [
        ['src', 'SFTP On New or Updated File', '/upload/events_*.csv'],
        ['load', 'Batch Job', 'maxFailedRecords 10000'],
        ['step', 'Batch Step', 'Until Successful, 5 tries 60 s apart, with an idempotency key'],
      ],
    },
    failAt: 'step',
    metrics: [
      { id: 'failed', label: 'Events not delivered', start: 3100, broken: 0, patched: -3100, fixed: -3100 },
      { id: 'delivered', label: 'Events delivered (thousands)', start: 96.9, broken: 0, patched: 3.1, fixed: 3.1, max: 100 },
      { id: 'late', label: 'Customers without tracking', start: 410, broken: 0, patched: -410, fixed: -410 },
    ],
    logs: {
      start: [
        ['ERROR', 'tracking-batch: record {n} failed in step send-event: HTTP POST on resource https://api.bayline.example.com/v2/events failed: service unavailable (503).'],
        ['INFO', 'tracking-batch: 3100 records marked failed between 01:12 and 01:16'],
      ],
      broken: [
        ['INFO', 'tracking-batch: instance {id} done, 96900 successful, 3100 failed'],
        ['WARN', 'Customer service: 410 orders show no tracking events'],
      ],
      patched: [['INFO', 'Support: failed event {n} sent again with the replay script']],
      fixed: [['INFO', 'tracking-batch: event {n} delivered after 2 tries']],
    },
    evidence: [
      { title: 'Bayline Carriers status page', text: '01:12 to 01:16: API deployment, HTTP 503 with Retry-After: 60 on every call.\nAll calls after 01:16 returned 200.' },
      { title: 'The step in tracking-batch.xml', text: '<batch:step name="send-event">\n  <http:request config-ref="Bayline_API" method="POST" path="/v2/events"/>\n</batch:step>\n<!-- the config has a reconnection strategy, 503 is a response, not a connection error -->' },
    ],
    quick: {
      options: [
        { label: 'Replay the 3,100 failed events from the instance results with a script, one by one, after the carrier confirms the API is up', ok: true, note: 'The 410 orders get their tracking within the hour. The next carrier deployment fails records in the same way.', log: [['INFO', 'Support: 3100 failed events exported from the batch instance'], ['INFO', 'Replay script: 3100 events sent, 3100 accepted']] },
        { label: 'Rerun the whole file', ok: false, note: 'The 96,900 events that were delivered are sent a second time, and customers get duplicate tracking messages.', log: [['WARN', 'Bayline API: 96900 duplicate events received']] },
        { label: 'Wait for the next night file to include them', ok: false, note: 'The next file holds the next day. The failed events are not in it, so they are never sent.' },
      ],
      relapse: 10,
      back: [['WARN', 'Bayline Carriers: API deployment 01:10 to 01:14'], ['ERROR', 'HTTP POST on resource https://api.bayline.example.com/v2/events failed: service unavailable (503).']],
    },
    permanent: {
      file: 'src/main/mule/tracking-batch.xml',
      where: 'Anypoint Studio: the send-event Batch Step, around the HTTP Request',
      lang: 'xml',
      before: `<batch:job jobName="tracking-batch" maxFailedRecords="10000">
  <batch:process-records>
    <batch:step name="send-event">
      <http:request config-ref="Bayline_API" method="POST" path="/v2/events"/>
    </batch:step>
  </batch:process-records>
</batch:job>`,
      options: [
        {
          label: 'Retry the call in Until Successful, 5 tries 60 seconds apart, and send an idempotency key',
          ok: true,
          note: 'A 503 is a short, temporary answer, so trying again after a minute is right. 5 tries of 60 seconds cover the 4 minute outage. The key (the event id) lets the carrier ignore a call it has already stored, so a retry after a lost answer does not make a duplicate. A record that still fails after 5 tries is marked failed as before.',
          after: `<batch:job jobName="tracking-batch" maxFailedRecords="10000">
  <batch:process-records>
    <batch:step name="send-event">
      <until-successful maxRetries="\${bayline.retry.max}"
          millisBetweenRetries="\${bayline.retry.wait}">
        <http:request config-ref="Bayline_API" method="POST" path="/v2/events">
          <http:headers>#[{ 'Idempotency-Key': payload.eventId }]</http:headers>
        </http:request>
      </until-successful>
    </batch:step>
  </batch:process-records>
</batch:job>
<!-- config-prod.yaml: bayline.retry.max: "5", bayline.retry.wait: "60000" -->`,
        },
        {
          label: 'Set maxFailedRecords to -1 so the job never stops',
          ok: false,
          note: 'The job was not stopped here. The 3,100 records failed one by one, and with -1 they still fail, with nobody told that a limit would ever be reached.',
          after: `<batch:job jobName="tracking-batch" maxFailedRecords="-1">
  <batch:process-records>
    <batch:step name="send-event">
      <http:request config-ref="Bayline_API" method="POST" path="/v2/events"/>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
        {
          label: 'Add a reconnection strategy of 5 tries to the HTTP config',
          ok: false,
          note: 'A reconnection strategy applies when the connection cannot be made. The carrier answered with a 503, which is a response, so the strategy is never used and the record still fails.',
          after: `<http:request-config name="Bayline_API">
  <http:request-connection host="api.bayline.example.com" protocol="HTTPS">
    <reconnection>
      <reconnect count="5" frequency="60000"/>
    </reconnection>
  </http:request-connection>
</http:request-config>
<batch:job jobName="tracking-batch" maxFailedRecords="10000">...</batch:job>`,
        },
      ],
    },
    retest: [
      ['WARN', 'tracking-batch: record 51210 got 503 from the carrier API, try 1 of 5'],
      ['INFO', 'tracking-batch: record 51210 delivered on try 3, Idempotency-Key evt-51210'],
      ['INFO', 'tracking-batch: instance done, 100000 successful, 0 failed, 3100 events needed a retry'],
    ],
    second: {
      title: 'After the outage every thread retries together and gets 429',
      symptom: 'The outage records are retried, and then the carrier answers 429 to a burst of calls. 900 records still fail.',
      error: 'HTTP POST on resource \'https://api.bayline.example.com/v2/events\' failed: too many requests (429).',
      log: [
        ['WARN', 'tracking-batch: 16 records got 503 from the carrier API, try 1 of 5'],
        ['INFO', 'tracking-batch: 16 threads retry at 01:17:00.003'],
        ['ERROR', 'tracking-batch: record {n} failed after 5 tries: too many requests (429), Retry-After 30'],
      ],
      causes: [
        { label: 'The idempotency key is refused by the carrier, so the retried calls fail.', ok: false },
        { label: 'The outage is longer than the 5 tries of 60 seconds, so every try meets a 503.', ok: false },
        { label: 'All 16 threads wait the same 60 seconds and call again at the same second, and the burst is above the rate limit of the carrier.', ok: true },
        { label: 'The Batch Job is out of failed record budget and stops.', ok: false },
      ],
      fixWhere: 'src/main/mule/tracking-batch.xml: maxConcurrency of the Batch Job and the retry in send-event',
      fix: [
        {
          label: 'Raise maxRetries to 20',
          ok: false,
          note: 'More tries at the same second still send a burst each minute. The 429 comes back each time, and the job takes longer for the same result.',
          log: [['ERROR', 'tracking-batch: record {n} failed after 20 tries: too many requests (429)']],
        },
        {
          label: 'Lower maxConcurrency to 4, add a random pause of up to 20 seconds before each retry and treat 429 like 503',
          ok: true,
          note: 'Four threads cannot make a burst above the rate limit, and the random pause spreads the retries over the minute. A 429 is also a temporary answer, so it is retried and not failed.',
          log: [['INFO', 'tracking-batch: 4 threads, retries spread over 20 seconds'], ['INFO', 'tracking-batch: record {n} delivered on try 2']],
        },
        {
          label: 'Ask the carrier to remove the rate limit',
          ok: false,
          note: 'The limit protects their API for all customers. They will not remove it, and it would only move the burst to the next partner.',
          log: [['INFO', 'Bayline Carriers: rate limit is 50 calls a second, not changed']],
        },
        {
          label: 'Set millisBetweenRetries to 1000',
          ok: false,
          note: 'Retries now come every second, which makes the burst bigger and the 429 answers more frequent.',
          log: [['ERROR', 'tracking-batch: record {n} failed: too many requests (429), Retry-After 30']],
        },
      ],
      deployed: [['INFO', 'tracking-batch: 4 threads, retry with jitter, 429 retried, 0 failed']],
      lesson: 'The retry saved the records and made all threads wake at the same moment. A retry that helps one call can overload the system it waits for. Spread the retries and look for a rate limit.',
    },
    cause: 'The Batch Step called the carrier once per record and had no retry. A 503 is a normal answer of an API that is being deployed, and the record that got it was marked failed at once. A reconnection strategy does not help here because the connection itself worked.',
    runbook: {
      quick: 'Replay the failed events from the batch instance results once the API is up.',
      permanent: 'Wrap the call in Until Successful with a wait that covers a normal outage of the partner, as properties, and send an idempotency key so a retried event is not stored twice.',
      where: ['src/main/mule/tracking-batch.xml: until-successful and the Idempotency-Key header in send-event', 'src/main/resources/config-prod.yaml: bayline.retry.*'],
      prevent: ['Ask the carrier for the dates of their deployments and avoid the file time', 'Alert when the failed records of an instance pass 100']
    },
  },
]
