# Brightmart: the retailer simulator

A guide for learners who practise with Brightmart and for contributors who change it.

## What Brightmart is

Brightmart is an invented grocery and household retailer that lives inside the practice environment of the Platform
Lab. It has a web shop, a phone app, a back office, a partner portal, a warehouse scanner, a store till and a customer
mailbox, and all of them run on the same simulated estate: the Anypoint console (Runtime Manager, API Manager,
Visualizer), the API layers, and the systems of record such as SAP, Salesforce, SQL Server, Snowflake and Kafka.

Everything happens in your browser. Nothing reaches a real cloud service, payment provider, carrier or mail server;
names such as Tidewater Pay or `mara.quinn@mail.example` are made up. The point is to see integration work from both
sides: act as a customer or a colleague, then find what it did in the logs, queues and systems, and the other way
round.

## The applications and their addresses

Every application has its own hash route, so it can open in a tab of its own (routes are in `src/App.jsx`).

| Address | Application | Who uses it | Sign-in |
|---|---|---|---|
| `#/shop` | Web shop | Customers | Optional customer sign-in |
| `#/phone` | Mobile app | Customers | The same customer sign-in |
| `#/signin` | Company sign-in | Staff and partners | Practice users (below) |
| `#/ops` | Operations (back office) | Staff | Staff roles |
| `#/partners` | Partner portal | Wholesale buyers, suppliers | Partner roles |
| `#/handheld` | Warehouse handheld (RF scanner) | Warehouse | Warehouse operator or administrator |
| `#/pos` | Store till (point of sale) | Store staff | Roles that may open the Store module |
| `#/mail` | Customer webmail | Customers | None |

**Customer sign-in.** The shop and the phone share one practice customer, Mara Quinn (customer `C-7`,
`mara.quinn@mail.example`), with the practice password **`Groceries-2026`**, also shown as a hint on the form
(`PRACTICE_ACCOUNT` in `src/pages/brightmart/customer.js`). It is the only customer account that can sign in.
**Forgot password** sends no mail: use the practice password. The session is kept in `localStorage` under `bm.customer`, so every tab shares it.
After 5 wrong passwords the form locks for 15 practice minutes; failed sign-ins are counted in Splunk, and ServiceNow
gets an incident after 5 in 15 minutes.

**Staff sign-in.** One session for all staff apps, kept under `bm.session`. Sign-ins, sign-outs and failures are
written to the sign-in audit, which the Administration module shows.

**Webmail.** Shows the mailbox of the customer signed in to the shop (Mara Quinn when nobody is) and lets you open any
other customer's mailbox. Order confirmations, ready-for-pickup notices, refunds and points mails arrive here as the
mail server sends them. The customer can write too (New message, Reply, Reply all, Forward; a Sent folder): see
"Customer mail reaches cases" below.

### The Brightmart apps tab of the Platform Lab

Platform Lab (`#/platform-lab`) has a tab **Brightmart apps** (`src/pages/brightmart/BrightmartApps.jsx`). Its
sections are chosen with `?apps=<key>`:

| Section | Key | What it is for |
|---|---|---|
| Web shop | `web` | The shop, with **Behind the screen** next to it: the API hops of each action |
| Mobile app | `mobile` | The phone app, with the same panel |
| How it is wired | `map` | The architecture map with live status |
| Guided scenarios | `guided` | Step-by-step scenarios, plus the background activity control |
| Trace an order | `trace` | The order tracer |
| After the order | `journey` | Move one order through its later stages, one step at a time |
| Support tickets | `break` | Faults to find and fix |

The header also has links that open each application in a tab of its own.

## Roles and practice users

Every staff and partner account uses the practice password **`brightmart`**, shown on the sign-in page. There is one
practice user per role. Roles, portals and modules come from `ROLES` and `USERS` in `src/pages/enterprise/auth.js`;
the accounts themselves follow Workday (see Staff access follows Workday below).
The customer account of the shop is separate (see Customer sign-in above).

| User | Name | Role | Portal | Modules |
|---|---|---|---|---|
| `priya.shah` | Priya Shah | Customer service agent | Operations | Home, Cases, Orders, Customers, Payments, Carts |
| `tomas.reyes` | Tomas Reyes | Warehouse operator | Operations (+ handheld) | Home, Warehouse, Inventory, Shipments |
| `ana.kowalski` | Ana Kowalski | Merchandiser | Operations | Home, Products, Pricing, Merchandise planning, Inventory |
| `ben.osei` | Ben Osei | Finance analyst | Operations | Home, Payments, Supplier invoices, Orders |
| `jade.murphy` | Jade Murphy | Store associate | Operations (+ till) | Home, Store, Inventory |
| `lena.dorsey` | Lena Dorsey | Operations administrator | Operations, Partner portal (+ handheld, till) | Every Operations module, plus Monitoring, Integrations, Administration, Wholesale, Supply |
| `pavel.marsh` | Pavel Marsh | Driver | Driver app only | Today's route at #/driver |
| `buyer@driftwoodcafes.example` | Sam Carter | Wholesale buyer | Partner portal | Home, Wholesale |
| `accounts@northwindsupplies.example` | Nadia Brooks | Supplier account manager | Partner portal | Home, Supply |

The handheld accepts `tomas.reyes` and `lena.dorsey`. The till opens for any role that may open the Store module
(the store associate and the administrator). The app switcher in each portal lists only the apps the session may use.

Some actions inside a module are narrower than the module itself:

- **Order from a supplier** (Inventory, Order more): warehouse operator, merchandiser, administrator.
- **Post a goods receipt** (Inventory): warehouse operator and administrator.
- **Release or reject a supplier invoice** (Supplier invoices): finance analyst and administrator.
- **Replay dead letters** (Monitoring): the administrator only.

### Staff access follows Workday

Nobody creates a Brightmart account by hand: Workday decides who works here and in which job. The nine practice users
above are seeded workers of the Workday tenant (employee IDs 21101 to 21108; the two partner users are contingent
workers). The Mule app `hr-identity-sync` (Sandbox, Runtime Manager) turns a business process into access:

- **Joiner.** Hire Employee in Workday creates the account. The user name is the local part of the work e-mail, or
  first.last when there is none. A hire dated later gets an account that starts on the hire date.
- **Mover.** Change Job gives the role of the new job profile at once; a signed-in user sees the new modules.
- **Leaver.** Terminate Employee disables the account on the termination date. The user can no longer sign in, and an
  open session ends with a message that says why.

The role comes from the job profile (`ROLE_OF_JOB` in `src/lab/brightmart-staff.js`):

| Job profile | Role |
|---|---|
| Customer Service Agent | Customer service agent |
| Warehouse Operator, Picker, Warehouse Lead | Warehouse operator |
| Merchandiser, Buyer | Merchandiser |
| Finance Analyst | Finance analyst |
| Sales Associate, Cashier, Store Manager | Store associate |
| IT Operations Administrator | Operations administrator |
| Wholesale Buyer (partner), Supplier Account Manager (partner) | Wholesale buyer, Supplier account manager |
| HR Analyst, Driver, Integration Developer | no account |

Workday sends the app an outbound message when the business process completes, so the change is immediate; every 5
practice minutes the app also looks for effective dates that came due. Each run reads the report `INT_Worker_Events`
(RaaS) from its watermark and the workers with Get_Workers, as `ISU_BRIGHTMART_HCM`, so it shows under Integration
events in Workday. A stopped app changes nothing; started again, it catches up from the watermark. Every change is in
the log of the app and in Splunk with its correlation id, in the access audit trail, and on the bus as
`staff.access-changed` (topic `brightmart.security.v1`, for the SIEM and the archive).

To try it: Platform and systems, Workday, Business processes, Hire Employee (for example a Cashier at Pier 01). Then
open the Brightmart sign-in: the new user is in Practice accounts. Sign in as `lena.dorsey`, Operations, Administration:
Users shows status, source and last sync; Access changes shows who, when, what and the Workday event. Terminate a
practice user on their Workday profile (Job tab) while they are signed in elsewhere: their next action ends the session.

## How it is connected

### One shared practice state

All Brightmart apps, the Anypoint console and the system screens read and write one practice state, saved in
`localStorage` under **`pl.lab.anypoint2`** (`src/pages/anypoint/OpenConsole.jsx`). Open the shop in one tab and
Runtime Manager in another: what one tab saves, the others take over. That is why a change on one side shows on the
other without any refresh logic of its own.

The Brightmart apps run in the **Sandbox** environment of the console.

### The API layers

The apps call real API applications of the console, deployed in Runtime Manager in three layers:

- **Experience APIs**, one per channel: `web-shop-exp-api`, `mobile-app-exp-api`, `partner-b2b-exp-api`,
  `store-tablet-exp-api`.
- **Process APIs** that run the business flows: `orders-prc-api` (checkout and order to delivery),
  `shipments-prc-api`, `returns-prc-api`, `customers-prc-api`, `catalog-prc-api`, `availability-prc-api`,
  `purchasing-prc-api`, `store-ops-prc-api`.
- **System APIs**, one door to each system: `customers-sys-api` (Salesforce), `inventory-sys-api` (SAP S/4HANA),
  `payments-sys-api` (the payment provider), `orders-sys-api` (order management), `warehouse-sys-api` (WMS),
  `carriers-sys-api`, `notifications-sys-api` (mail server), `pos-sys-api` (POS database) and others.

Each request gets a correlation ID at the Experience API, and every API passes it on, so one ID finds the call in the
logs of all three layers. Visualizer in the console draws the same graph.

### The systems of record

Systems with a console screen of their own: SAP S/4HANA (VA03 and friends), Salesforce, SQL Server (`brightmart-sql`),
Oracle (carrier shipments), Snowflake (`BRIGHTMART_DW`), Kafka, Azure Service Bus, Azure Blob and Key Vault, AWS S3
and SQS, Dynamics 365, ServiceNow, Merchandise Hub, Splunk, the B2B Partner Manager (EDI), an SFTP server and the mail server.

Systems without a screen of their own live in `src/lab/brightmart-sor.js`: order management, warehouse management,
product information, the payment provider, carriers, loyalty, prices and promotions, and the commerce carts.
Operations is their screen. A system can be stopped from the Backends page of the console.

Stock has one figure: what SAP has available. The shop and the phone sell from it, so both channels see the same
number.

### The event backbone

A business fact (an order placed, a parcel shipped, a price changed, a colleague hired) is published once on the
Kafka cluster **`brightmart-events`**, keyed by the business id, on one of the domain topics:

`brightmart.orders.v1`, `brightmart.payments.v1`, `brightmart.inventory.v1`, `brightmart.purchasing.v1`,
`brightmart.catalog.v1`, `brightmart.customers.v1`, `brightmart.hr.v1`, `brightmart.security.v1`.

Each subscribing system has its own consumer group and integration app (for example `reporting-cdc-sink` into SQL
Server, `snowflake-sink`, `crm-activity-sync`, `sap-postings`, `edi-outbound`, `siem-forwarder`). The store systems
subscribe through the Azure Service Bus topic `retail-events` in the namespace `brightmart-bus`. The event catalogue,
the subscribers and the delivery rules are in `src/lab/brightmart-events.js`.

Failures behave as they would in a real estate:

- A **stopped consumer app** takes nothing: the message waits and the lag of its group grows.
- A consumer that runs while **its system is down** retries every practice minute. After 10 attempts the message goes
  to the dead-letter topic `<topic>.dlt` (Kafka) or the dead-letter queue (Service Bus), and ServiceNow gets an
  incident.
- If the **Kafka cluster is down**, the event stays in the outbox of the source app until it is back.

When a platform the apps stand on stops answering (every Kafka broker of `brightmart-events`, SQL Server
`brightmart-sql`, Oracle `brightmart-ora`, the mail server, the Service Bus namespace `brightmart-bus`, ServiceNow),
Operations > Monitoring raises an **Infrastructure down** alert at once, ServiceNow gets one incident for the team that
owns it (correlation ID `infra:<id>`), and the running apps that use it log an ERROR. When it answers again the
incident is resolved with a close note saying how long it was down. Take Service Bus down with **Make unavailable
(lab)** on the namespace overview of its page, and ServiceNow with **Take the instance down (lab)** in its header. With
Service Bus down, the store copies of the events wait (no delivery attempt is used up) and a stock count saves and
queues its `store-events` message; each goes out once when the namespace is back. With ServiceNow down, the alerts
still show, and every incident (the monitoring's, the nightly job's, a fault reported from the back office) is queued
and created once when the instance is back.

Dead letters stay where they are until someone replays them (see Replaying dead letters below).

### Live trace

Every Brightmart app has a live trace drawer on its right edge. **Ctrl+.** (Cmd+. on a Mac) opens and closes it. It
lists each business action, newest first, with the API hops it made, every system it reached (done, waiting or
failed) and a link to the exact place in the console or in Operations. On a phone-sized screen it is a bottom sheet.

### Cause and effect, both ways

| You do this | You see this |
|---|---|
| Stop `inventory-sys-api` in Runtime Manager (Sandbox) | Product pages and checkout fail with service unavailable (503) in the shop and the phone |
| Place an order in the shop | Log lines with its correlation ID in Runtime Manager, a record on `brightmart.orders.v1`, an SAP sales order, a Salesforce activity, rows in SQL Server and Snowflake, a confirmation in `#/mail` |
| Put an order on hold in Operations | The customer's tracking shows it stuck; `order.held` goes out on Kafka |
| Change a price or promotion in Operations | The shop shows the new price; a price file reaches the tills over SFTP |
| Stop a consumer app | Its consumer group lag grows in Kafka; the reports fall behind |
| Stop the mail server | No customer mail leaves; notifications retry and dead-letter |
| Ring up a sale at the till | A row in the POS database, a goods issue in SAP, loyalty points, an event on Kafka |

### Walk-through: one order through the systems

This follows the guided scenario "Follow one order end to end".

1. **Checkout.** Mara Quinn pays for a home delivery order in `#/shop`. The shop calls `web-shop-exp-api`
   `POST /checkout`, which gives the request a correlation ID and hands it to `orders-prc-api`.
2. **Process layer.** `orders-prc-api` calls the System APIs in turn: `customers-sys-api` reads the customer from
   Salesforce, `payments-sys-api` authorises the card at the payment provider, `inventory-sys-api` creates an SAP
   sales order that reserves the stock, `orders-sys-api` writes the order to order management, and
   `notifications-sys-api` sends the confirmation mail from `no-reply@brightmart.example`. The order number looks like
   `O-3001`. A mail the mail server does not take never fails the order: `notifications-sys-api` logs an ERROR with
   the correlation ID, keeps the mail in its outbox and answers `QUEUED`; the mail goes on the bus as
   `notification.queued` and the Customer notifications consumer sends it once the server takes it (after 10 attempts
   it is a dead letter, replayed from Monitoring).
3. **Event.** `orders-prc-api` publishes `order.placed` on `brightmart.orders.v1`, keyed by the order number, with
   the correlation ID in the `x-correlation-id` header. Salesforce, the reporting database, Snowflake and the event
   archive each take a copy through their own consumer group; the store systems hear it on Service Bus.
4. **Find it.** Operations > Orders shows the SAP sales order number; SAP VA03 shows the order. The same correlation
   ID is in the logs of `web-shop-exp-api`, `orders-prc-api` and `inventory-sys-api`.
5. **Warehouse.** `tomas.reyes` waves, releases, picks, packs and ships the order in Operations > Warehouse or on the
   handheld, through `warehouse-sys-api`. Shipping posts the goods issue in SAP. `order.shipped` sends an EDI 856 ship
   notice to the carrier, writes the parcel to Oracle, mails "on its way" with the tracking number, and
   `payment.captured` takes the money.
6. **Delivery.** `lena.dorsey` scans the parcel Out for delivery and Delivered in Operations > Shipments.
   `order.delivered` adds a Salesforce task, stores the proof of delivery in S3 with an SQS message, mails the
   customer, and adds rows to the reporting copies. A Delivery attempted scan publishes `order.delivery-failed`: the
   customer gets a "We missed you" mail, Oracle marks the shipment EXCEPTION, and the order stays in transit for the
   next attempt.

**Pickup and curbside.** Shipping a store order makes it Ready for pickup (`order.ready`, a mail with the store, the
day and the slot). The goods issue and the capture happen at the collection (`order.collected`), not before. A
pickup order not collected gets a reminder after a day; after 3 days `store-ops-prc-api` cancels it: the
authorisation is voided, the stock goes back, and the cancel mail gives the reason. Every order mail lists the lines
so they add up to the total, with the promotion and the delivery fee as lines (`orderMail` in `platform-shop.js`).
7. **Reporting.** `SELECT COUNT(*) FROM dbo.order_events WHERE order_id = '<order>'` on `brightmart-sql` gives one row
   per business event of the order. Snowflake holds the same rows in `BRIGHTMART_DW.EVENTS.FACT_ORDER_EVENTS`.

The **Trace an order** section shows all of this for any order number on one page.

### The supplier side, end to end

Goods come in from the supplier Northwind Supplies. The engine is `src/lab/brightmart-inbound.js` (with the purchase
order and the goods receipt in `src/lab/brightmart-control.js`); the screens are Inventory and Supplier invoices in
Operations, Supply in the Partner portal, and the handheld. Every document is published on `brightmart.purchasing.v1`.

1. **Purchase order.** In Operations > Inventory, **Order more** on an article (or **Order the suggested quantity**
   for several) creates a purchase order in SAP and sends it to the supplier (`purchase-order.created`). The
   suggestion brings stock to three times the reorder point.
2. **Confirmation (EDI 855).** Sign in as `accounts@northwindsupplies.example` and open Partner portal > Supply. On a
   purchase order, **Confirm order** accepts it as ordered (AC), with lower quantities (AE) or not at all (RJ). You can
   confirm at most what was ordered, and only before anything is received. SAP keeps the confirmation on the order.
3. **Shipping notice (EDI 856).** **Send shipping notice** says what is on the truck: articles, quantities, cartons
   and the arrival date. The date is on the practice clock: by default two days from now, never before today. A
   notice cannot announce more than is still due. SAP creates an inbound delivery, and a goods-in task goes to the
   ActiveMQ queue `WAREHOUSE.TASKS`. Operations > Warehouse > Inbound lists the deliveries announced.
4. **Receiving.** On the handheld (`tomas.reyes` or `lena.dorsey`), Receive, scan the purchase order, the article and
   key in the quantity. The handheld checks it against the shipping notice, or without a notice against what is still
   open on the order:
   - **More than expected** is refused: nothing is booked. Refuse the extra or ask the buyer.
   - **Less than expected** gives a warning you confirm with ENT. The receipt is booked and the rest stays open on
     the purchase order (status Partly received).
   - **Exactly as expected** is booked at once.

   The receipt posts a goods receipt in SAP (movement type 101) and puts the pallet at door `RCV-01`.
5. **Putaway.** On the handheld, Putaway: scan the pallet label, then the bin it should go to. A wrong bin is refused.
   The stock was already booked by the receipt; the warehouse system notes the move.
6. **Supplier invoice.** As the supplier, **Upload invoice** in Supply. It must name the purchase order; by default
   it invoices what was received and not invoiced yet, at the order price. The form shows the match before you send
   it. The file goes to Azure Blob (`brightmartstore/invoices`) and SAP posts it with a **three-way match**: the price
   against the purchase order, the quantity against what was received. The invoice is blocked when:
   - the price on a line is above the order price by more than **2%** or more than **EUR 5** (a lower price only
     warns);
   - more is invoiced than was received;
   - an article is not on the order, or the total is not the sum of the lines.

   A matched invoice is posted, free for payment (`invoice.matched`). A blocked one is posted with **payment block R**
   (`invoice.blocked`) and accounts payable gets a mail. SAP refuses a second invoice with the same number.
7. **Finance.** Sign in as `ben.osei` and open Operations > Supplier invoices (view Blocked for payment). Each invoice
   shows its three-way match and why it was blocked. **Release for payment** lifts block R (MRBR). **Reject** asks for
   a reason, reverses the invoice and sends it back to the supplier; its quantity counts as not invoiced again.

**Nightly restocking.** You don't have to reorder everything yourself. Every practice night at 02:30 the Mule app `replenishment-nightly-job` (Sandbox) checks each article against its reorder point. It orders what is below it through the same calls as a manual reorder: an SAP purchase order, an EDI 850 to the supplier, `purchase-order.created` on the event bus, and logs with a correlation ID in Runtime Manager. It runs once for every night the clock passes, never twice on the same night. Stop the app in Runtime Manager and the nightly orders stop; start it again and the next night orders what is low.

### Returns to suppliers

Goods that came with a purchase order can go back (`src/lab/brightmart-supplier-returns.js`):

1. **Warehouse** (`tomas.reyes`): in Operations > Warehouse > Returns to suppliers, **Block damaged stock** moves
   damaged goods to blocked stock (movement 344), then **Return to supplier** posts the return delivery (movement 122)
   from blocked stock (damaged) or from stock (surplus). The handheld does the same under **Return to supplier**.
   The supplier gets a mail.
2. **Supplier** (`accounts@northwindsupplies.example`): Partner portal > Supply > Returns, **Acknowledge**, then
   **Send credit note**.
3. **Finance** (`ben.osei`): Operations > Supplier invoices > Returns and credit memos. SAP posts a credit memo, which
   reduces what is owed to the supplier.

Each step is an event (`stock.blocked`, `supplier-return.posted`, `.acknowledged`, `.credited`). With SAP or the
posting app down nothing is booked; a subscriber or the mail server that is down gets its copy once when it is back.

### Daily settlement: Finance closes the card payments

Every capture, refund and void of the practice day is in the journal of the payment provider, Tidewater Pay, at the moment the money moved (a refund of a payment that was never captured moved no money and is not there). Each night the provider puts the settlement report of the day before on `sftp.brightmart.lab` in `/in/settlement` (`tidewater-settlement-<day>.csv`): one line per transaction with the merchant reference (order or till receipt), the payment and refund IDs, the fee (online 1.4% + EUR 0.25, at the till 0.9% + EUR 0.05 per capture) and a PAYOUT line with the net paid to the bank.

At 04:00 the Mule app `settlement-nightly-job` (Sandbox) picks the file up and matches every line with the line items of the card clearing account 113100 in SAP FI (the incoming payments and refunds that the SAP postings of `payment.captured` and `payment.refunded` wrote) and with order management and the tills. It posts the provider fees (479100) and the payout to bank clearing 113200 in SAP, moves the file to `/archive/settlement` and logs the run with its correlation ID. After a clean day the card clearing account is at zero for that day. What does not match becomes an exception: in the report and not in SAP, in SAP and not in the report, amount differs, refund without a capture, duplicate, or a reference no order system knows. SAP or SFTP down at 04:00: nothing is posted, the job log has an ERROR, ServiceNow gets an incident and the next night settles the day. A stopped app (or its schedule disabled in Runtime Manager) settles nothing; started again, the next run catches up every day it missed, up to a week.

To practise: sign in to Operations as `ben.osei` (or the operations administrator), open Payments > **Daily settlement**. Ship an order, refund some of another, sell by card at the till, then let the clock run past 04:00: the day shows the report and SAP side by side and agrees. For an exception, stop `inventory-sys-api` in Runtime Manager (it consumes the SAP postings of the bus) before you ship an order and start it after 04:00. On the day page, **Explain** an exception with a note, **Post correction** to put a manual FI document on 113100, or **Match again** once a late posting reached SAP. Every run and decision is in the audit trail. Engine: `src/lab/brightmart-settlement.js`; checks: part `daily settlement reconciles` of `scripts/check-brightmart.js`.

### Price changes with an effective date

A merchandiser (Operations, Pricing, an article) enters the new price and an **effective date**; SAP holds the change
(`state.sap.pricePlans`, Pricing > Planned changes). On that date `prices-sys-api` publishes it like any price change (price
engine for the web shop, phone and till; `price.changed` to SAP, the SFTP files, Snowflake, the archive and Splunk).
`store-ops-prc-api` then updates `brightmart-sql` `dbo.pos_prices` and the electronic shelf labels, for planned and immediate
changes alike. With SAP, the price engine, the database, the label gateway or an app down, the change waits and applies
once. Operations > Store > Shelf labels shows label against till per store; a label that did not answer is resent there.
The engine is `src/lab/brightmart-pricing.js`; check part `price changes reach the shelf`.

### Returns at the till

Press **F5** (Return) at the till (`#/pos`).

- **With a receipt:** scan or key the receipt number (`P14-00002`, or pick one of the last receipts). Key how many of each line come back and why (not wanted, wrong item, damaged or faulty, past its date). The till never takes back more than was bought minus what came back already. Each line refunds what was paid for it after the promotion, as the till split the discount. The last units of a line refund what is left of it, so the parts add up to the line.
- **Refund to the original tender.** For a card sale the refund goes to the card through the payment provider, on the authorisation of the sale. Cash comes from the drawer, up to what the drawer holds. Store credit (a voucher `SC14-nnnnn`) is always possible.
- **Without a receipt:** scan the items. A supervisor (`lena.dorsey`, password `brightmart`) approves on the till. The refund is at today's price, at most EUR 100 in all and at most EUR 30 in cash; anything else is store credit.
- **Exchange:** after the return is in the basket, scan the new items. **F10** shows the difference: the customer pays it (cash or card), or gets it back to the tender of the return. Both receipts print together.
- **Online order** (`O-nnnn`, delivered): the till hands the return to `returns-prc-api`, as the store tablet's "Take a return" does. The refund goes to the card of the order, capped at what is left on it.

Every return is a receipt of kind `return` in the till journal, printed with RETURN. It posts the same way as a sale and once:

- `dbo.pos_returns` and `dbo.pos_return_lines`;
- the stock goes back to `dbo.pos_store_stock`, or a damaged item to `dbo.pos_damaged_stock`;
- SAP gets movement 252 (the reversal of the till's 251, the store's equivalent of 651/653): unrestricted stock, or blocked stock for a damaged item. An FI document debits revenue 800000 and credits cash, card clearing, store credit 290000 or exchange clearing 199000;
- Kafka gets `order.returned`, and for a card `payment.refunded`. The provider journal and SAP card clearing then hold the refund for the daily settlement;
- the loyalty points the returned part earned are taken back.

The X and Z reports count returns and refunds per tender. The expected cash is the float plus cash sales minus cash refunds. Net takings are the sales minus the returns, and the reconciliation compares the returns with the POS database too.

**When a system is down:**

- POS database down: the return is queued like a sale, and the card refund is made anyway, because the terminal talks to the provider.
- SAP down: the posting waits and is sent once later.
- Payment provider down: no card refund. The till offers cash or store credit, or keeps the card refund pending. `store-ops-prc-api` then retries it with the next sync, once.

Engine: `returnSale`, `exchange`, `onlineReturn` in `src/lab/brightmart-pos.js`. Checks: part `till returns` of `scripts/check-brightmart.js`.

### Driver app (home delivery and parcels)

`#/driver`: sign in as `pavel.marsh` (Workday job Driver, role Driver, which opens only this app). The route is every
delivery and parcel order the handheld loaded. Start the route (carrier scan out for delivery), then end each stop
delivered (name of the receiver), failed (`order.delivery-failed`, the order stays in transit) or returned (the return of
`returns-prc-api`: refund, SAP returns order, mail). When `carriers-sys-api`, the carriers backend or `returns-prc-api`
does not answer, the action stays on the device and `driver-sync` sends it once. Engine: `src/lab/brightmart-driver.js`.

## How merchandise planning works at Brightmart

Merchandise planning decides what Brightmart sells, how much of it to buy and which store gets it. The plan lives in
**Merchandise Hub**, an invented outside system (Platform and systems, Business systems). SAP, the shop, the tills and
the stores tell it what really happened.

| Term | In plain words |
|---|---|
| Item hierarchy | Items are grouped like folders: department (Fresh), category (bakery), then the single item with its SKU. Plans are made per department. |
| Open-to-buy | The budget still free to order stock in a month: the planned sales at cost, less what has arrived and what is on order. Below zero means the department has bought more than planned. |
| Assortment | The list of items each store sells. |
| Forecast | How many units of an item are expected to sell in a week. When stock will not cover the coming weeks, the hub proposes an order. |
| Allocation | How one lot of stock in the distribution centre is shared between the stores. |

### Which data goes each way

| Mule app (Sandbox) | Direction | What it carries | When |
|---|---|---|---|
| `merch-masterdata-sync` | Into the hub | Suppliers, stores, items, prices and costs | Within a practice minute of a change |
| `merch-sales-inventory-job` | Into the hub | Sales (web, app, till) and stock, as CSV files on `sftp.brightmart.lab` `/out/merch`, archived in `/archive/merch` | 01:30; a new stock file starts a planning run |
| `merch-orders-prc-api` | Into the hub | SAP purchase orders and goods receipts | When they change |
| `merch-orders-prc-api` | Out of the hub | Approved proposals, which become SAP purchase orders; approved allocations, which move stock to the store shelves | After approval |

### Where to work

- **Merchandise Hub**: items, suppliers and stores, plan and actual, assortment, forecast and order proposals,
  allocations, and **Interfaces** (the feeds, **Run now**, rejected records with their reason and **Resend**).
  **Make unavailable (lab)** stops the hub.
- **Operations > Merchandise planning** (`ana.kowalski`, or the administrator): plan and actual per department, approve
  or reject order proposals, approve allocations.

A proposal or allocation is only marked when approved; the Mule app carries it out. With the hub, SAP or the app down,
what has to go waits and is applied once. A record the hub refuses stays on Interfaces until the source is right and
someone resends it. Engine: `src/lab/brightmart-merch.js` and `brightmart-merch-feeds.js`.

## Secrets at Brightmart

One rule: Azure Key Vault (`brightmart-kv`) holds the master copy of every secret. Applications get a copy at deploy time. Nobody types a secret into an application.

```
Key Vault  ->  CI/CD pipeline  ->  protected (hidden) property  ->  Mule application
```

- **Secret or not.** Passwords, API keys, tokens and client secrets are secrets. Hosts, URLs, folders and client IDs are ordinary properties and stay readable.
- **Naming.** `<owner>-<kind>-<sbx|prd>`: `psp-apikey-sbx`, `erp-password-prd`, `catalog-prc-api-clientsecret-sbx`. The owner is the system that checks the secret, or the application for its own client secret. A credential that two applications use is stored once. Sandbox and Production have separate entries and separate values; each Production application that calls other APIs has its own client application (`...-prd`). The older entries without a suffix (`sftp-password`, `db-password`, `blob-sas-token`) belong to the guided exercises.
- **The pipeline.** GitHub, Secrets pipeline: "Deploy all applications" or "Deploy" on one row. The log shows each secret read (value `***`), each protected property set and each restart. An application that already has the current values is not restarted.
- **The pipeline's identity.** `brightmart-cicd`, an app registration with a federated credential (OpenID Connect): Entra ID trusts the short-lived token of the GitHub job, so no password is stored. On the vault it has only get and list. A pipeline running in Azure would use a managed identity the same way.
- **Drift.** A running application keeps the properties it was deployed with. When the vault gets a new version, the pipeline page and the application page in Runtime Manager show "out of date" until the secrets are deployed again.
- **Practise it.** Support ticket INC0041019: a provider rotates a token, the vault has the new one, and the applications still fail.

### Interview answer

*"How do you handle secrets in your Mule applications?"*

"The master copy of every secret is in Azure Key Vault, one entry per credential and environment. The code and the repository hold no secret, only property names. At deploy time the pipeline signs in to the vault without a stored password, using a federated credential or a managed identity that can only get and list, reads the secrets and passes them to the application as protected properties, so Runtime Manager never shows them and the logs mask them. A rotation is a new version in the vault followed by a pipeline run that restarts the applications that use it. The trade-off is that a running application keeps the old value until it is redeployed, so I watch for drift and ask providers for an overlap period. If an application must pick up a new value without a deployment, it can read the vault at run time with its own identity, at the cost of a dependency on the vault while it runs."

## How to practise

**Guided scenarios** (Brightmart apps > Guided scenarios; `src/lab/brightmart-scenarios.js`). Each scenario is a list
of steps you do in the real apps. Every step is checked against the shared state (an order status, an SAP sales order,
a Kafka record, a SQL row, a log line), and some ask you to type what you found. Progress is kept in the practice
state, so every tab sees it. Scenarios:

- **Follow one order end to end** (start here): place an order and find it in SAP, Kafka, the warehouse, the carrier
  and the reports.
- **Customer service: "Where is my order?"**: a held order; find why in Salesforce, release it, the warehouse picks it.
- **Payment declined at checkout, and fixed**: the payment provider declines cards; find why and put it right.
- **Click and collect, with a substitution**: a pickup order with a missing article, a substitute and a refund.
- **Wave, pick, pack and ship on the handheld**: the warehouse floor, then the EDI ship notice the carrier got.
- **Supplier delivery: from purchase order to the shelf of the shop**: order, shipping notice, receipt, putaway, sale.
- **Supplier delivery end to end: confirmation, two deliveries and a blocked invoice**: the whole supplier side,
  with a short delivery and an invoice above the price that Finance releases.
- **A price change and a promotion reach the shop**: a new price and a code reach the APIs, the tills and checkout.
- **A stopped consumer: the queue backs up**: one consumer app is stopped; find the queue, restart the app.
- **A Kafka consumer group falls behind**: one integration app is stopped; find the lag and let it catch up.
- **The store till goes offline**: the POS database goes down; the till queues sales until you bring it back and
  close the day.
- **A Gold customer's case breaches its SLA**: take an overdue case, answer, refund and resolve it.

Some steps change the estate themselves once they are done; for example, after your first sale in "The store till goes
offline" the scenario stops the POS database. This happens wherever you are, not only on the Scenarios page: while a
Brightmart app or the Platform Lab is open in some tab, the tab that runs the background activity applies it (`tickScenarios`, called from
`src/pages/brightmart/useTraffic.js`), even when the pace is Off.

**Support tickets** (Brightmart apps > Support tickets; `src/lab/brightmart-break.js`). Each ticket puts a real fault
into Sandbox and arrives as an incident: number, priority, reporter, the report in their words and an SLA timer. You
reproduce the symptom, find the cause in the trace, the logs and the system screens, and fix it where you would in real
work. **Check my fix** makes the same calls the apps make. Hints come one at a time; you can reveal the answer or
withdraw the ticket. Faults range from a stopped System API or a rotated payment provider key to a poison record
stopping the Snowflake sink, a till stuck offline and a mail server that is down. The newer tickets:

- **INC0041014** (P2): the till of Store 014 works offline and the Z report will not close.
- **INC0041015** (P2): Splunk sees someone guessing a customer's password, and the account is paused.
- **INC0041016** (P3): a Gold customer's case sits unassigned past its SLA.
- **INC0041017** (P3): orders missing in the reporting database: retention deleted them before a stopped consumer
  read them.
- **INC0041018** (P2): the mail server is down; the customer mails waited in the outbox of notifications-sys-api,
  used up their attempts on the bus and sit in the dead letters until you replay them in Monitoring.

**Background activity** (the control at the top of Guided scenarios; `src/pages/brightmart/TrafficControl.jsx`,
engine `src/lab/brightmart-traffic.js`). Other customers shop, the warehouse works through orders, carriers scan
parcels, suppliers deliver and the back office reorders. Paces: Off (the default), Quiet (about 2 orders an hour),
Normal (about 6) and Busy (about 15). One real second is five practice seconds. A stopped app makes this traffic fail
in the logs as real traffic would. The learner's own orders (customer `C-7`) are never touched. Leave it Off when you
want a quiet estate: it grows the saved state.

**The architecture map** (How it is wired). Channels, the three API layers, the topics, the Service Bus and the
systems of record, each box with its live status (ok, warn, bad, off), lag and dead letters. Pick an event type to
highlight its path.

**The order tracer** (Trace an order). For an order number (`O-...`, or a wholesale `WO-...`), every system it
reached, every subscriber of its events, a timeline and the log lines, with links into the console.

**After the order.** Moves one order through its later stages one step at a time.

**Monitoring and cases.** In Operations, **Monitoring** (administrator) shows the Sandbox APIs against their SLO,
alerts, Kafka lag, dead letters and open ServiceNow incidents; fixes happen where its links open. **Cases** is the
service console: SLA milestones, replies sent through the practice mail server, escalation to ServiceNow, refunds.

**Customer mail reaches cases** (Email-to-Case, `emailToCase` and `customerMail` in `brightmart-cases.js`). The webmail
has New message, Reply, Reply all and Forward; a sent mail goes from the customer's provider (mail.example) by MX on
port 25 into the practice mail server (`customerSend` in `platform-mailserver.js`, SMTP and LMTP lines in its log) and
a copy lands in Sent. Mail to `service@brightmart.example` is read at once over IMAPS by Salesforce Email-to-Case and
marked `\Seen` (the Cases page also takes any mail left unread). The thread token `[CS-nnnn]` in the subject adds the
mail to that case's conversation: Waiting on customer and Resolved go back to Open (the resolution clock runs again), a
Closed case stays closed and gets a follow-up case linked to it. A mail without a token opens a new Email case for the
customer Salesforce knows by that address (an unknown sender gives a case without a customer, the sender kept as
SuppliedEmail), and an auto-response with the case number goes back. Each mail is an `EmailMessage` of the Salesforce
case and a line with its Message-ID in the case's Activity. With the mail server down the customer gets a bounce.

**Replaying dead letters** (Operations > Monitoring; `src/pages/enterprise/monitoring-model.js`). The dead letters
table has one row per subscriber that gave up on events: how many, the dead-letter topic or queue, the last error,
and links to the consumer group and to the system behind it. It also shows copies lost to topic retention; those
cannot be replayed. Only the **Operations administrator** (`lena.dorsey`) may replay; other roles are told to ask one.
Fix the cause first (start the system or the consumer app). **Replay** asks for confirmation and warns you when the
consumer is still stopped or its system still down. Each dead letter then goes back to its consumer with a fresh
delivery count and is tried once right away:

- delivered: done, and the dead-letter incident in ServiceNow is resolved once nothing is left;
- failed again: retried every practice minute, back to the dead letters after 10 attempts;
- waiting: the consumer app is not running; it takes them when it runs again.

The row keeps the last replay: when, by whom, and how many were delivered, failed or wait.

**Resetting.** Platform Lab > Platform and systems > Anypoint Platform has **Reset the console**, which replaces the
shared state with a fresh one: orders, faults, logs and scenario progress go. The sign-in sessions (`bm.session`,
`bm.customer`) are kept in their own keys. A single scenario can be reset from its own **Reset** button.

## For contributors

### Where the engine lives

The engine is plain JavaScript in `src/lab/`, pure functions of the shape `(state, ...) -> { state, ok, ... }`, so
it runs in Node for the checks.

| File | What it does |
|---|---|
| `platform-shop.js` | Articles, departments, fulfilment options, promotions, trade prices; what the APIs answer for the shop |
| `brightmart-shop.js` | Shop and phone actions as real Experience API calls (`shopCall`), customer sign-in failures |
| `brightmart-events.js` | Event catalogue, topics, subscribers, delivery, retries, dead letters, retention |
| `brightmart-sor.js` | Systems of record without a screen of their own (OMS, WMS, PIM, PSP, carriers, loyalty, pricing, carts) |
| `brightmart-after.js` | The stages of an order after payment |
| `brightmart-control.js` | Inventory, shipments, replenishment and integration health for the staff screens |
| `brightmart-inbound.js` | Supplier confirmation, shipping notice, goods receipt, three-way invoice match |
| `brightmart-supplier-returns.js` | Returns to suppliers: blocked stock, return delivery, acknowledgement, credit memo |
| `brightmart-ops.js` | Back-office, store and partner operations |
| `brightmart-pos.js` | The store till, returns and exchanges, offline queue, X and Z reports |
| `brightmart-cases.js` | Customer service cases and SLA milestones |
| `brightmart-scenarios.js` | Guided scenarios and their checks |
| `brightmart-break.js` | Support tickets: inject, check, restore |
| `brightmart-traffic.js` | Background activity |

The screens are in `src/pages/brightmart/` (shop, phone, Platform Lab sections, live trace, architecture and tracer
read models), `src/pages/enterprise/` (sign-in, portals, modules), `src/pages/handheld/`, `src/pages/pos/` and
`src/pages/mail/`.

### Modules and roles

- `src/pages/enterprise/modules.js` is the registry of the Operations and Partner portal modules. Each module is one
  file under `src/pages/enterprise/modules/` with a default export that receives
  `{ state, update, act, user, portal, navigate, href, path, query, openPlatform }`. To add one, add a line to `LIST`
  with its group and portals.
- `src/pages/enterprise/auth.js` decides access. A module opens only for roles whose `modules` list names it; the
  registry derives `roles` from `ROLES`, so nothing else needs changing. Add practice users to `USERS`.

### State upgrades

Learners keep their practice state in the browser, so code must cope with saves made by older code.
`src/lab/state-upgrade.js` compares a loaded save with a fresh console and **adds** what is missing; it never changes
a value that is there, and never adds back data (records, messages, logs, orders). If new code needs a save brought
up again, raise `SCHEMA` there. Read new fields defensively: the scenario checks, for example, say they cannot see a
step yet rather than throw.

### Checks to run

The checks are Node scripts in `scripts/`. The Brightmart regression suite drives the shop, warehouse, payment
provider, bus, till and sign-in from a fresh console and checks what every system says afterwards:

```sh
npm run check-brightmart
```

Also useful when changing Brightmart or the systems it touches:

```sh
npm run check-landscape          # business events reach the right systems; stopped apps fail the expected hops
node scripts/check-platform.js   # the Anypoint console and its guided labs
node scripts/check-console-pages.js  # every console screen renders every lab's state
npm run lint
npm run build
```

Each `scripts/check-*.js` exits non-zero on failure.

**The full run.** `npm run check:all` runs the build, eslint and every check script in parallel (one process per CPU
but one), and splits the two long suites into shards: `check-brightmart` by its sections (`BM_LIST=1` lists them,
`BM_PARTS=<name>|<name>` runs exactly those) and `check-console-pages` by lab (`CP_SHARD=<i>/<n>`). Each job prints
one PASS or FAIL line with its time, failed jobs print their whole output, and it ends with `ALL DONE fail=N`. The
last run's times, kept in `node_modules/.cache/check-all-times.json`, start the long jobs first and balance the shards.
While building a feature, `npm run check:part -- <section name>` runs one Brightmart section (any part of the name
selects it; with no name it lists the sections).
