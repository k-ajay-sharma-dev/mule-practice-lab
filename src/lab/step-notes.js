// What a go-live step also needs to say: a value that was only in an Inbox mail, a login, or the exact choice to make.
// { lab id: { step title: the sentences added after the step's text } }. check-vault-steps fails on a title no lab has.
import { seedVaultSecrets } from './brightmart-secrets.js'

export const STEP_NOTES = {
  'p-golive-2': {
    'Snowflake: deploy stock-dw-sys-api and load a snapshot': 'The real value (for Key Vault) of snowflake.privateKey is the private key of the DBA mail in the Inbox: lab-only-private-key-stock-loader.',
  },
  'p-golive-3': {
    'Kafka: deploy the order events and the warehouse events System APIs': 'The real value (for Key Vault) of kafka.password (they are also in the Inbox): oa-lab-26 for the user svc-order-api, wh-lab-26 for the user svc-warehouse.',
    'Service Bus: deploy store-pickup-sys-api and prove both paths': 'Where the connection strings are: Azure, the Service Bus queue pickup-ready, Shared access policies. Open pickup-send and copy the Primary connection string, then do the same for pickup-listen.',
  },
  'p-golive-4': {
    'FTP: deploy pos-export-sys-api, a binary zip in, a damaged zip out': 'ftp.password is the password you gave the user mule_pos_export when you created it earlier in this lab.',
    'Blob: the SAS in brightmart-kv, then deploy and export': 'The real value (for Key Vault) of kv.client.secret is lab-practice-client-secret-42 (it is also in the Inbox).',
    'Files: deploy scanner-files-sys-api and see both kinds of scan': 'share.sas is the SAS token you created for the file share earlier in this lab: copy it where you created it.',
  },
  'p-golive-5': {
    'Salesforce: deploy loyalty-crm-sys-api and see the members': 'The real value (for Key Vault) of salesforce.keyStorePassword is lab-keystore, the practice password of the .jks file.',
  },
  'p-golive-6': {
    'Shopify: the queue, both System APIs and the webhook': 'Both apps also need a client of Anypoint MQ: MQ, Client Apps, add shopify-sbx, then copy its ID and secret into the properties mq.clientId and mq.clientSecret of both apps, protected.',
  },
  'p-golive-7': {
    'Epic: deploy epic-patients-sys-api and sync the patients': 'The real value (for Key Vault) of epic.keystore.password is lab-practice-keystore-26 (from the Inbox mail).',
    'HL7: the interface BVH_ADT_LIS and hl7-adt-sys-api': 'The real value (for Key Vault) of mllp.tls.keystorePassword is bvh-mllp-store-26 (from the Inbox mail).',
    'HL7: start the interface and register a test patient': 'To finish the step, open the tab Bayview LIS: it lists the patient with MRN 990001.',
    'HL7: a message without PID-3 is answered AE and kept': 'To finish the step, open the tab Error store and look at the message kept there.',
  },
  'p-golive-8': {
    'The 16 System API instances': 'There is no asset named ...-v1: for the two -v1 instances pick Products System API with asset version 1.3.0, and Customers System API with asset version 1.6.0, and give them the labels products-sys-api-v1-sbx and customers-sys-api-v1-sbx.',
  },
  'p-golive-9': {
    "The 8 Process APIs": "Where your IDs are: Client ID and Client Secret under Exchange, My applications, click the application; the API Instance ID under API Manager, the instance of this environment.",
    "The 5 Experience APIs": "Where your IDs are: Client ID and Client Secret under Exchange, My applications, click the application; the API Instance ID under API Manager, the instance of this environment.",
  },
  'p-golive-12': {
    "The 4 Process APIs in Production": "Where your IDs are: Client ID and Client Secret under Exchange, My applications, click the application; the API Instance ID under API Manager, the instance of this environment.",
    "web-shop-exp-api in Production": "Where your IDs are: Client ID and Client Secret under Exchange, My applications, click the application; the API Instance ID under API Manager, the instance of this environment.",
  },
  'p-golive-13': {
    "The 4 Process APIs and their alerts": "Where your IDs are: Client ID and Client Secret under Exchange, My applications, click the application; the API Instance ID under API Manager, the instance of this environment.",
    "The 4 Experience APIs": "Where your IDs are: Client ID and Client Secret under Exchange, My applications, click the application; the API Instance ID under API Manager, the instance of this environment.",
  },
  'p-golive-14': {
    "Service Bus: the policies and store-pickup-sys-api": "The two protected properties are sb.sendConnectionString (the primary connection string of pickup-send) and sb.listenConnectionString (that of pickup-listen).",
  },
  'p-golive-16': {
    "Shopify: both System APIs, the webhook and a test order": "The two protected properties are shopify.accessToken (the token you revealed in the step before) and shopify.apiSecret (the API secret key of the app Brightmart Order Bridge in Shopify, on its API credentials page).",
    "Epic: epic-patients-sys-api with the production client ID": "The values of Sandbox include the protected property epic.keystore.password: lab-practice-keystore-26.",
    "HL7: hl7-adt-sys-api on port 6691 and a test A04": "The values of Sandbox include the protected property mllp.tls.keystorePassword: bvh-mllp-store-26.",
  },
  'p-golive-31': {
    'Load the stock file of the supplier': 'The SFTP login: host sftp.brightmart.lab, user mule_stock, password lab. Accept the host key if asked.',
    'Check the money': 'The SFTP login: host sftp.brightmart.lab, user mule_stock, password lab. Accept the host key if asked.',
  },
  'p-golive-26': {
    'Sales and stock reach the hub': 'The SFTP login is mule_merch. Its password: Azure, Key vaults, brightmart-kv, Secrets, sftp-password-sbx, Show Secret Value. Accept the host key if asked.',
    'Hypercare: the first night run': 'The login on sftp-prd.brightmart.lab is mule_merch, with the password from the Key Vault secret sftp-password-prd (Show Secret Value).',
  },
  'p-golive-33': {
    'Prove it: the takings reach Finance': 'The password of mule_nightly: Azure, Key vaults, brightmart-kv, Secrets, orders-nightly-load-till-ftp-password-sbx, Show Secret Value.',
    'Verify the nightly load in Production': 'The login on ftp-prd.brightmart.lab is mule_nightly, with the password from the Key Vault secret orders-nightly-load-till-ftp-password-prd (Show Secret Value).',
  },
}

// The apps of earlier parts start with their secrets already in Key Vault: the learner of this part did that work in the
// part that deployed them, so Runtime Manager has nothing to warn about.
const EARLIER = /^p-golive-(?!1$)\d+$/
const withEarlierSecrets = (lab) => (EARLIER.test(lab.id) ? { ...lab, start: () => seedVaultSecrets(structuredClone(lab.start())) } : lab)

export const withStepNotes = (given) => {
  const lab = withEarlierSecrets(given)
  const notes = STEP_NOTES[lab.id]
  return notes ? { ...lab, steps: lab.steps.map((s) => (notes[s.title] ? { ...s, how: `${s.how ?? ''} ${notes[s.title]}` } : s)) } : lab
}
