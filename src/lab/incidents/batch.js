// Production incidents of the batch failures: what is done in the consoles. The contract is in ./index.js.
// A failure without a QUICK entry has an action that is only a message to another team, which stays in the Incident panel.
import { replicas, fileMove } from './kit.js'
import { inDatabase, inStudio, property, rows, runByHand, upload } from './second.js'

export const QUICK = {
  'batch-two-replicas-two-runs': replicas(2, 1),
  'batch-blocksize-memory': fileMove('SFTP', '/upload/products_20261103.json', '/hold/products_20261103.json', '[]\n'),
  'batch-max-failed-zero': upload('SFTP', 'prices_without_612.csv', '/upload/prices_without_612.csv', 'sku,price\n', 'A copy of the file without record 612 is on your computer.'),
  'batch-aggregator-block-fails': upload('SFTP', 'orders_failed_notes_cut.csv', '/upload/orders_failed_notes_cut.csv', 'order_no,ship_note\n', 'The rows of the failed groups, with the notes cut to 255, are on your computer.'),
  'batch-whole-file-in-memory': upload('SFTP', 'shipments_part1of8.csv', '/upload/shipments_part1of8.csv', 'id,status\n', 'The carrier tool cut the file into 8 parts. Load the first one.'),
  'batch-started-twice': inDatabase({
    seed: "CREATE TABLE dbo.INVOICE_LINE (id int PRIMARY KEY, invoice_no varchar(20), load_id varchar(10));\nINSERT INTO dbo.INVOICE_LINE VALUES (1,'INV-1','6f1e'),(2,'INV-2','6f1e'),(3,'INV-1','a07c'),(4,'INV-2','a07c')",
    how: "the second instance, a07c, is stopped. Delete its rows from dbo.INVOICE_LINE (column load_id) and keep those of the first instance, 6f1e.",
    done: (s) => rows(s, "SELECT id FROM dbo.INVOICE_LINE WHERE load_id = 'a07c'").length === 0 && rows(s, "SELECT id FROM dbo.INVOICE_LINE WHERE load_id = '6f1e'").length === 2,
    script: "DELETE FROM dbo.INVOICE_LINE WHERE load_id = 'a07c'",
  }),
  'batch-same-key-out-of-order': inDatabase({
    seed: "CREATE TABLE dbo.PRICE (sku varchar(10) PRIMARY KEY, price int);\nINSERT INTO dbo.PRICE VALUES ('SKU-10', 12),('SKU-20', 30)",
    how: 'the file has two rows for SKU-10: 12 at 09:00 and 15 at 17:00, but dbo.PRICE holds the morning price. Set the price of SKU-10 to the latest one.',
    done: (s) => Number(rows(s, "SELECT price FROM dbo.PRICE WHERE sku = 'SKU-10'")[0]?.[0]) === 15 && Number(rows(s, "SELECT price FROM dbo.PRICE WHERE sku = 'SKU-20'")[0]?.[0]) === 30,
    script: "UPDATE dbo.PRICE SET price = 15 WHERE sku = 'SKU-10'",
  }),
  'batch-parallel-bulk-deadlock': property('batch.maxConcurrency', '16', '1', 'Run the failed records with one thread, which cannot deadlock with itself.'),
  'batch-input-cursor-too-old': runByHand('The source database stops its overnight updates at 04:30. Move the lab clock past 04:30 first.', 4.5),
}

export const FIX = {}

// ---------- the second problem ----------

const job = (name, body, attrs = '') => `<batch:job jobName="${name}"${attrs}>\n  <batch:process-records>\n${body}\n  </batch:process-records>\n</batch:job>`
const flow = (name, body) => `<flow name="${name}">\n${body}\n</flow>`
const onComplete = (name, body) => `<batch:job jobName="${name}">\n  <batch:on-complete>\n${body}\n  </batch:on-complete>\n</batch:job>`
const select = (sql) => `    <db:select config-ref="Batch_DB">\n      <db:sql>${sql}</db:sql>\n    </db:select>`

export const SECOND = {
  'batch-blocksize-memory': inStudio({
    name: 'product-aggregator',
    before: flow('product-sizes', '  <batch:aggregator size="10"/>'),
    after: flow('product-sizes', '  <batch:aggregator size="${batch.aggregatorSize}"/>'),
    need: [/<batch:aggregator[^>]*size\s*=\s*"(\$\{[\w.]+\}|5)"/],
    say: 'make the aggregator send 5 records a call, with the size from the property batch.aggregatorSize.',
  }),
  'batch-max-failed-zero': inStudio({
    name: 'price-rejects-report',
    before: onComplete('price-rejects', '    <logger message="#[payload.failedRecords]"/>'),
    after: onComplete('price-rejects', `${select('SELECT sku, COUNT(DISTINCT reject_date) AS nights FROM PRICE_REJECTS GROUP BY sku HAVING COUNT(DISTINCT reject_date) >= 3')}\n    <flow-ref name="mail-vendor-and-price-team"/>`),
    need: [/<db:select[\s\S]*PRICE_REJECTS/i, /HAVING[\s\S]*(&gt;|>)=?\s*[23]/i, /<flow-ref|<email:send/],
    say: 'in On Complete, select the SKUs of PRICE_REJECTS rejected on 3 nights (GROUP BY sku HAVING), then mail them (flow-ref mail-vendor-and-price-team).',
  }),
  'batch-no-aggregator': inStudio({
    name: 'stock-threads',
    before: job('stock-threads', '    <batch:step name="load-stock"/>', ' maxConcurrency="16"'),
    after: job('stock-threads', '    <batch:step name="load-stock"/>', ' maxConcurrency="${batch.maxConcurrency}"'),
    need: [/<batch:job[^>]*maxConcurrency\s*=\s*"(\$\{[\w.]+\}|4)"/],
    say: 'lower the threads of the job to 4, from the property batch.maxConcurrency.',
  }),
  'batch-started-twice': inStudio({
    name: 'invoice-recovery',
    before: flow('invoice-recovery', '  <!-- every 15 minutes: files in /processing older than 60 minutes with no running instance go back to /upload -->\n  <logger message="recovery"/>'),
    after: flow('invoice-recovery', '  <scheduler>\n    <scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy>\n  </scheduler>\n  <sftp:list config-ref="Vendor_SFTP" directoryPath="/processing"/>\n  <foreach>\n    <choice>\n      <when expression="#[payload.attributes.timestamp &lt; now() - |PT60M| and not vars.running]">\n        <sftp:move config-ref="Vendor_SFTP" sourcePath="#[payload.attributes.path]" targetPath="/upload"/>\n      </when>\n    </choice>\n  </foreach>'),
    need: [/<scheduler/, /<sftp:list[^>]*\/processing/, /<when[^>]*expression="[^"]*(PT60M|PT1H|minutes|60)/i, /<sftp:move[^>]*targetPath\s*=\s*"\/upload"/],
    say: 'make invoice-recovery run on a scheduler, list /processing, and move a file older than 60 minutes (|PT60M|) with no running instance back to /upload.',
  }),
  'batch-record-vars': inStudio({
    name: 'customer-summary',
    before: flow('mail-summary', select('SELECT * FROM CUSTOMER_REJECTS WHERE run_id = :run')),
    after: flow('mail-summary', `${select('SELECT TOP 200 * FROM CUSTOMER_REJECTS WHERE run_id = :run')}\n  <set-variable variableName="fullList" value="#['SELECT * FROM CUSTOMER_REJECTS WHERE run_id = ' ++ vars.run]"/>`),
    need: [/(TOP\s*\(?\s*200|LIMIT\s+200|FETCH\s+(FIRST|NEXT)\s+200)/i, /CUSTOMER_REJECTS[\s\S]*CUSTOMER_REJECTS/],
    say: 'select at most 200 rejects for the attachment (TOP 200), and add the query for the full list of CUSTOMER_REJECTS to the mail (a variable fullList).',
  }),
  'batch-accept-expression-skips': inStudio({
    name: 'loyalty-status-check',
    before: onComplete('loyalty-status', '    <choice>\n      <when expression="#[payload.successfulRecords == 0]">\n        <flow-ref name="send-alert"/>\n      </when>\n    </choice>'),
    after: onComplete('loyalty-status', '    <choice>\n      <when expression="#[(vars.statuses -- [\'ACTIVE\', \'CLOSED\', \'BLOCKED\']) != [] or vars.skippedShare > 0.05]">\n        <flow-ref name="send-alert"/>\n      </when>\n    </choice>'),
    need: [/ACTIVE/, /CLOSED/, /BLOCKED/, /<when[\s\S]*?(0?\.05|\b5\b)/],
    say: "alert on the values, not on the count: when a status is not in ['ACTIVE', 'CLOSED', 'BLOCKED'] (vars.statuses) or the skipped share (vars.skippedShare) is above 0.05.",
  }),
  'batch-aggregator-block-fails': inStudio({
    name: 'order-validation',
    before: flow('validate-note', '  <validation:is-true expression="#[sizeOf(payload.shipNote) &lt;= 255]"/>'),
    after: flow('validate-note', '  <validation:is-true expression="#[sizeOf(payload.shipNote as Binary {encoding: \'UTF-8\'}) &lt;= 255]"/>'),
    need: [/Binary[\s\S]*UTF-8[\s\S]*255/],
    say: "check the length of the note in UTF-8 bytes (as Binary {encoding: 'UTF-8'}), not in characters.",
  }),
  'batch-whole-file-in-memory': inStudio({
    name: 'shipment-input',
    before: flow('shipment-input', `  <sftp:read config-ref="Carrier_SFTP" path="#[attributes.path]"/>\n  <batch:job jobName="shipment-copy"/>`),
    after: flow('shipment-input', `  <sftp:read config-ref="Carrier_SFTP" path="#[attributes.path]"/>\n  <file:write path="/tmp/shipments.csv"/>\n  <file:read path="/tmp/shipments.csv"/>\n  <batch:job jobName="shipment-copy">\n    <batch:on-complete>\n      <file:delete path="/tmp/shipments.csv"/>\n    </batch:on-complete>\n  </batch:job>`),
    need: [/<sftp:read[\s\S]*<file:write[\s\S]*<file:read[\s\S]*<batch:job/, /<batch:on-complete>[\s\S]*<file:delete/],
    say: 'copy the file to the worker disk (file:write), feed the job from a file:read of the copy, and delete the copy in batch:on-complete.',
  }),
  'batch-same-key-out-of-order': inStudio({
    name: 'price-revision',
    before: flow('update-price', '  <db:update config-ref="Price_DB">\n    <db:sql>UPDATE PRICE SET price = :price, valid_from = :validFrom WHERE sku = :sku AND valid_from &lt; :validFrom</db:sql>\n  </db:update>'),
    after: flow('update-price', '  <db:update config-ref="Price_DB">\n    <db:sql>UPDATE PRICE SET price = :price, valid_from = :validFrom, revision = :revision\n      WHERE sku = :sku AND (valid_from &lt; :validFrom OR (valid_from = :validFrom AND revision &lt; :revision))</db:sql>\n  </db:update>\n  <logger message="#[\'rows changed \' ++ payload.affectedRows]"/>'),
    need: [/SET[\s\S]*revision\s*=\s*:revision/i, /valid_from\s*=\s*:validFrom\s+AND\s+revision\s*(&lt;|<)\s*:revision/i, /<logger[^>]*affectedRows/],
    say: 'store a revision, update when valid_from is newer, or the same and the revision higher, and log payload.affectedRows.',
  }),
  'batch-parallel-bulk-deadlock': inStudio({
    name: 'stock-apply-once',
    before: flow('apply-adjustment', '  <db:update config-ref="Stock_DB">\n    <db:sql>UPDATE STOCK SET qty = qty + :delta WHERE sku = :sku</db:sql>\n  </db:update>'),
    after: flow('apply-adjustment', '  <try transactionalAction="ALWAYS_BEGIN">\n    <db:insert config-ref="Stock_DB">\n      <db:sql>INSERT INTO STOCK_ADJUST_APPLIED (adjustment_id) SELECT :id WHERE NOT EXISTS (SELECT 1 FROM STOCK_ADJUST_APPLIED WHERE adjustment_id = :id)</db:sql>\n    </db:insert>\n    <choice>\n      <when expression="#[payload.affectedRows == 1]">\n        <db:update config-ref="Stock_DB">\n          <db:sql>UPDATE STOCK SET qty = qty + :delta WHERE sku = :sku</db:sql>\n        </db:update>\n      </when>\n    </choice>\n  </try>'),
    need: [/<try[^>]*ALWAYS_BEGIN[\s\S]*STOCK_ADJUST_APPLIED[\s\S]*<when[\s\S]*UPDATE\s+STOCK\b/i],
    say: 'in one transaction (try ALWAYS_BEGIN), insert the adjustment id into STOCK_ADJUST_APPLIED if it is new, and add the delta only when that insert stored a row (choice).',
  }),
  'batch-two-replicas-two-runs': inStudio({
    name: 'replenish-recovery',
    before: `${onComplete('replenish-marker', '    <logger message="done"/>')}\n\n${flow('replenish-recovery', '  <!-- 03:30: the night is claimed but has no done marker: claim the takeover and run the job -->\n  <logger message="recovery"/>')}`,
    after: `${onComplete('replenish-marker', '    <os:store key="#[\'done-\' ++ vars.day]">\n      <os:value>#[true]</os:value>\n    </os:store>')}\n\n${flow('replenish-recovery', '  <scheduler>\n    <scheduling-strategy><cron expression="0 30 3 * * ?"/></scheduling-strategy>\n  </scheduler>\n  <os:contains key="#[\'done-\' ++ vars.day]"/>\n  <choice>\n    <when expression="#[not payload]">\n      <os:store key="#[\'takeover-\' ++ vars.day]" failIfPresent="true">\n        <os:value>#[true]</os:value>\n      </os:store>\n      <flow-ref name="replenish-batchFlow"/>\n    </when>\n  </choice>')}`,
    need: [/<batch:on-complete>[\s\S]*<os:store[^>]*done/, /<cron[^>]*expression\s*=\s*"0 30 3 /, /<os:store[^>]*takeover[^>]*failIfPresent\s*=\s*"true"|<os:store[^>]*failIfPresent\s*=\s*"true"[^>]*takeover/, /<flow-ref/],
    say: "store a done marker (key 'done-' ++ day) in On Complete, and make replenish-recovery run at 03:30 (cron 0 30 3 * * ?): when there is no done marker, os:store a takeover key with failIfPresent=\"true\" and flow-ref replenish-batchFlow.",
  }),
  'batch-input-cursor-too-old': inStudio({
    name: 'history-ranges',
    before: flow('history-start', '  <foreach>\n    <flow-ref name="load-range"/>\n  </foreach>'),
    after: `${flow('history-start', '  <foreach>\n    <vm:publish config-ref="VM_Config" queueName="history-ranges"/>\n  </foreach>')}\n\n${flow('history-worker', '  <vm:listener config-ref="VM_Config" queueName="history-ranges" numberOfConsumers="1"/>\n  <flow-ref name="load-range"/>')}`,
    need: [/<vm:publish[^>]*queueName\s*=\s*"history-ranges"/, /<vm:listener[^>]*numberOfConsumers\s*=\s*"1"/, /<flow-ref/],
    say: 'publish each range to the VM queue history-ranges (vm:publish), and add a second flow with a vm:listener on it, numberOfConsumers="1", that calls load-range.',
  }),
  'batch-no-retry-on-503': inStudio({
    name: 'tracking-send',
    before: job('tracking-send', '    <batch:step name="send-event">\n      <until-successful maxRetries="5" millisBetweenRetries="60000">\n        <http:request config-ref="Carrier_API" method="POST" path="/events">\n          <http:response-validator><http:success-status-code-validator values="200..299"/></http:response-validator>\n        </http:request>\n      </until-successful>\n    </batch:step>', ' maxConcurrency="16"'),
    after: job('tracking-send', '    <batch:step name="send-event">\n      <until-successful maxRetries="5" millisBetweenRetries="60000">\n        <set-variable variableName="pause" value="#[floor(random() * 20000)]"/>\n        <os:retrieve key="pause" target="wait"/>\n        <http:request config-ref="Carrier_API" method="POST" path="/events">\n          <http:response-validator><http:success-status-code-validator values="200..299"/></http:response-validator>\n        </http:request>\n        <!-- 429 and 503 both fail the validator, so both are retried -->\n      </until-successful>\n    </batch:step>', ' maxConcurrency="4"'),
    need: [/<batch:job[^>]*maxConcurrency\s*=\s*"(4|\$\{[\w.]+\})"/, /<until-successful[\s\S]*random\(\)[\s\S]*<http:request/],
    say: 'lower maxConcurrency to 4, and inside until-successful make a random pause of up to 20 seconds (random()) before the request. The validator already fails a 429, so it is retried like a 503.',
  }),
}

export const OVERRIDES = {}
