// Chapters 3 and 4 of go-live part 22: Dynamics 365 with SharePoint (an expired client secret, then a wrong alternate key) and
// Shopify (webhooks removed by a reinstall, then a new API secret). The first fix of each shows the second cause.
import { ask, called, sawLogs } from '../../platform-kit.js'
import { DYN, DYN_BAD_KEY, SHB, SHO, SHP_APP } from './base.js'
import { customersFlow, dynRegId, expiredGone, expiryAlert, freshSecrets, keyFixed, ordersArrive, secretFixed, secretsOk, seen, shopApp, subscribed, tokenOk } from './checks.js'

export const dynamics = [
  { ...sawLogs(DYN), title: `Read the log of ${DYN}`, how: `Runtime Manager, Production, ${DYN}, Logs. Every call fails in the first step, the token request to login.microsoftonline.com: unauthorized (401) with an AADSTS code. Read the code.` },
  ask(
    'Read the AADSTS code',
    `The log of ${DYN} has AADSTS7000222. What does it say?`,
    [
      'The admin consent of the app was revoked',
      'The secret value is right and known, but its end date has passed. A wrong value would give AADSTS7000215',
      'Microsoft throttles the token endpoint for this app',
      'The tenant ID in the properties is wrong',
    ],
    1,
    'Entra ID knows the secret, so it can say that it expired. Neither a retry nor a restart helps: the app needs a valid credential. A consent problem is AADSTS65001 and comes later, at the permissions, and a wrong tenant fails before any secret is read.',
  ),
  {
    title: 'Find the expired secret',
    how: `Dynamics and SharePoint from the console menu, App registrations. Open the registration whose Application ID is the azure.clientId of ${DYN} in Production (brightmart-customer-bridge-prd), Certificates & secrets. The secret mule-production shows Expired, with an end date of 03:00 today.`,
    done: (s) => seen(s, `msgraph:app:${dynRegId(s)}`),
  },
  {
    title: 'Add a new client secret',
    how: 'Same page, New client secret. A description such as mule-production-2027 and an expiry of 180 days. Add, and copy the Value at once: it is shown only now. The Secret ID next to it is not the secret.',
    done: (s) => freshSecrets(s).length > 0,
  },
  {
    title: 'Store it as a protected property',
    how: `Runtime Manager, Production, ${DYN}, Settings, Properties. azure.clientSecret gets the new Value and stays protected. Apply Changes. If the log shows AADSTS7000215, the Secret ID was pasted.`,
    done: secretFixed,
  },
  {
    title: 'See the token come',
    how: 'Move the clock 6 minutes. The log of the app has no AADSTS code and the app holds a token for Dataverse. The calls still fail, with another error.',
    done: tokenOk,
  },
  {
    title: 'Remove the expired secret and warn before the next one',
    how: 'App registrations, the same registration. Delete the secret that is Expired, then Expiry alerts: Days before expiry 30, Send to crm-integration@brightmart.example, Save. Lab-made: in a real tenant this is a script, an Azure Monitor alert or a Logic App.',
    done: (s) => expiredGone(s) && expiryAlert(s),
  },
  {
    title: 'Read the request log of Dataverse',
    how: `Dynamics and SharePoint, Request log. Since 07:00 every PATCH of accounts(accountnumber='C-7') by the bridge answers 400 with the code 0x80060888. The customer is kept in the reject store of the app.`,
    done: (s) => seen(s, 'msgraph:log'),
  },
  ask(
    'Why the upsert is refused',
    `The text of the error says that accountnumber is not a valid alternate key of the table account. ${DYN} upserts with PATCH accounts(accountnumber='...'). What is the cause?`,
    [
      'The account C-7 was deleted, so the PATCH cannot find it',
      'The application user of the app has no write right on the table account',
      'Dataverse does not accept PATCH for an account',
      'A solution that was imported at 07:00 replaced the alternate key of the table: the key now is on the column Name and none is on Account Number, and a PATCH by a business key works only through an active alternate key on exactly those columns',
    ],
    3,
    'A Dataverse row has a GUID as its primary key. To address it by the customer number, the table needs an alternate key on that column. A missing right would be a 403 with a privilege name in it, and a deleted row would be created by the PATCH, because a PATCH on a key is an upsert.',
  ),
  {
    title: 'Look at the keys of the table',
    how: `Dynamics and SharePoint, Dataverse tab, table Account, Keys. The key ${DYN_BAD_KEY} is on Name, and no key is on Account Number.`,
    done: (s) => seen(s, 'msgraph:table:account'),
  },
  ask(
    'Why a key on the name is wrong',
    'The key on Name is Active and accepts the same upserts for names. Why is it not the right key for the customer mirror?',
    [
      'A key on a text column cannot be Active',
      'Dataverse allows one alternate key per table and the name takes it',
      'Names repeat and change: two customers can be called Mara Quinn, and a renamed customer would become a second account. The key must be the customer number of the shop, which is unique and never changes, and a key on Name also refuses two different customers with the same name',
      'The name is not sent by the shop',
    ],
    2,
    'An alternate key is a promise of uniqueness for a business key. Choose the value that the owner of the data never reuses and never changes, and let the upsert use it. A table can have up to 10 alternate keys, so adding the right one does not need the wrong one to stay.',
  ),
  {
    title: 'Define the right key and remove the wrong one',
    how: 'Keys, New key: display name Account Number Key, column Account Number. Save. Then delete the key on Name. Dataverse builds the index in the background: move the clock 2 minutes and the new key is Active.',
    done: keyFixed,
  },
  {
    title: 'See the customers arrive',
    how: `Move the clock 6 minutes. The log of ${DYN} reads Account C-7 upserted, the Request log shows PATCH 204, and the account list holds C-7 once.`,
    done: customersFlow,
  },
]

export const shopify = [
  {
    title: 'Compare the order API with the store',
    how: `API client, Production, ${SHO}, GET /orders. The newest order is from before 06:40. In Shopify, Orders, the store has taken an order every few minutes since then.`,
    // the call stays in lastCalls for the newest 30 calls only: once the app is subscribed again the comparison was made
    done: (s) => (called(s, SHO, 200, 'GET', /^\/orders/) || subscribed(s)) && seen(s, 'shopify:orders'),
  },
  {
    title: `Look at the app ${SHP_APP} in Shopify`,
    how: `Shopify from the console menu, Apps, ${SHP_APP}, Webhooks. There is no subscription at all. API credentials shows that the app was installed again at 06:40.`,
    done: (s) => seen(s, `shopify:webhooks:${shopApp(s)?.id}`),
  },
  ask(
    'What the reinstall did',
    `${SHB} runs and its log is quiet. The Ecommerce team reinstalled ${SHP_APP} at 06:40 to add a scope. Why does no order arrive?`,
    [
      'Shopify keeps the subscriptions and sends the orders again later',
      `The bridge stopped in Production`,
      'Shopify turned webhooks off for the store because of the reinstall',
      'The uninstall deleted the webhook subscriptions of the app and its access token. Shopify has nobody to send orders/create to, and nothing is queued for later, so the bridge sees nothing and logs nothing',
    ],
    3,
    'A webhook is a push of what happens now, tied to a subscription of an app. When the app is uninstalled its subscriptions go, and a reinstall does not bring them back. A silent failure is the typical sign: there is no error because there is no call.',
  ),
  {
    title: 'Subscribe again',
    how: `Shopify, Apps, ${SHP_APP}, Webhooks, Create subscription. Topic orders/create, Format JSON, API version 2026-10, and as URL the public endpoint of ${SHB} in Production followed by /api/webhooks/shopify. Create.`,
    done: subscribed,
  },
  {
    title: 'See the next error',
    how: `Move the clock 6 minutes. The Deliveries of the subscription now end with 401 Unauthorized, and the log of ${SHB} says Webhook rejected with 401: HMAC mismatch.`,
    done: (s) => subscribed(s) && (s.apps.find((a) => a.name === SHB && a.env === 'Production')?.store?.rejected ?? 0) > 0,
  },
  ask(
    'Why the signature fails now',
    `The webhooks reach ${SHB} and are refused with 401. The bridge checks X-Shopify-Hmac-Sha256 with its property shopify.apiSecret. What is the cause?`,
    [
      'Shopify signs webhooks with the Admin API access token',
      'A proxy changes the body on the way',
      'The topic orders/create is not signed',
      'The reinstall gave the app a new API secret key, and the bridge still holds the old one. The signature of every delivery is made with a key the bridge does not have, so 401 is the right answer to it',
    ],
    3,
    'Shopify signs the raw body with the API secret key of the app. A new installation can come with new credentials: the Admin API access token for the calls to Shopify, and the API secret key for checking webhooks. Both must be replaced.',
  ),
  {
    title: 'Put the new credentials into the bridge',
    how: `Shopify, Apps, ${SHP_APP}, API credentials. Reveal the Admin API access token (it is shown once: copy it before you leave the page; if it is lost, Uninstall app and Install app give a new one, and the subscription is created again) and the API secret key. Runtime Manager, Production, ${SHB}, Settings, Properties: the protected properties shopify.accessToken and shopify.apiSecret get the new values. Apply Changes.`,
    done: secretsOk,
  },
  {
    title: 'See the orders arrive',
    how: `Move the clock 10 minutes. The Deliveries end with 200 OK at the first try, and the new orders of the store are in the list of ${SHO}, GET /orders.`,
    done: ordersArrive,
  },
  ask(
    'The orders of the gap',
    'The orders between 06:40 and the new subscription were never sent. Will Shopify send them now?',
    [
      'Yes, Shopify keeps all failed webhooks and sends them to a new subscription',
      'No. Nothing was queued while there was no subscription. Read the orders updated since 06:40 from the Admin API, add the ones the order API lacks with the order name as key, and run that comparison on a schedule, with an alert when no order has come for some minutes',
      'Yes, if the subscription is created with the same URL as before',
      'Only the last 10 orders',
    ],
    1,
    'Webhooks are fast but not complete. A reconciliation from the Admin API with a watermark, idempotent on the order, closes the gap of any removal or outage. An alert on the silence of a feed that should never be silent finds this kind of failure in minutes.',
  ),
]
