// Chapter 1 of go-live part 29: the loyalty members are not updated in Salesforce. Two causes in a row, both behind the login
// of loyalty-crm-sys-api: the certificate of the connected app was renewed, then the permission of a field was trimmed.
import { ask } from '../../platform-kit.js'
import { SF_APP, SF_CERT_NEW, SF_CERT_OLD, SF_CONNECTED, SF_FIELD, SF_KEY_PROP, SF_PERMSET, SF_USER } from './base.js'
import { jwtLogin, keystoreFixed, membersFresh, seen, syncProved, tierWritable } from './checks.js'
import { studioStep } from './studio.js'

export const steps = [
  {
    title: `Read the log of ${SF_APP}`,
    how: `Runtime Manager, Applications, Production, ${SF_APP}, Logs. The flow loyalty-customer-sync runs every 5 minutes. Read what its newest runs end with, and since when.`,
    done: (s) => seen(s, `logs:${SF_APP}`),
  },
  {
    title: 'Read the login history of the org',
    how: `Salesforce from the console menu, Login History. Look at the logins of ${SF_USER} of the type Remote Access 2.0: compare the line before 05:05 with the lines after it, in Status and Application.`,
    done: (s) => seen(s, 'sf:login-history'),
  },
  {
    title: 'Open the connected app',
    how: `Salesforce, App Manager, ${SF_CONNECTED}. Read the certificate under Use digital signatures, then compare it with the property ${SF_KEY_PROP} of ${SF_APP} in Runtime Manager, Settings, Properties.`,
    done: (s) => seen(s, 'sf:apps'),
  },
  ask(
    'Why the token request fails',
    `Since 05:05 every login of ${SF_APP} is Failed: Invalid assertion, and the log says invalid_grant, invalid assertion. The user is active, the audience is login.salesforce.com and the consumer key is the one of the connected app. What is the cause?`,
    [
      `The password of ${SF_USER} was changed`,
      `The connected app now holds the certificate ${SF_CERT_NEW}, renewed at 05:05, while the app still signs with the keystore of ${SF_CERT_OLD}. Salesforce checks the signature of the JWT with the certificate of the app, so it does not verify`,
      `${SF_USER} is not pre-authorized for the connected app any more`,
      'The IP address of the app is outside the login IP ranges of the profile',
    ],
    1,
    'The JWT bearer flow sends no password. Invalid assertion is the answer when the signature, the audience or the expiry does not fit. A user that is not approved gives a different status (the user has not approved this consumer), and a blocked address gives Restricted IP. Here the audience is right and the certificate of the app is a new one, so the key that signs must be the new one.',
  ),
  studioStep(SF_APP),
  {
    title: 'Put the new keystore into Production',
    how: `Runtime Manager, Applications, Production, ${SF_APP}, Settings, Properties: ${SF_KEY_PROP} gets the file name of the new keystore from the mail of the security team. Apply Changes. The emergency change CHG0041247 covers this app.`,
    done: keystoreFixed,
  },
  {
    title: 'Watch the next login',
    how: 'Move the clock 6 minutes. Salesforce, Login History has a Success of the subtype OAuth JWT Bearer for the connected app, and the log of the sync has a different error now: the login works.',
    done: (s) => keystoreFixed(s) && jwtLogin(s),
  },
  {
    title: 'Read the permission set of the integration',
    how: `Salesforce, Permission Sets, ${SF_PERMSET}. Open the Field Permissions of Account and read the access of Brightmart_Customer_Id__c and ${SF_FIELD}. Compare with the mail of the security team about the access review of 05:15.`,
    done: (s) => seen(s, 'sf:permsets'),
  },
  ask(
    'What the field error says',
    `The log now says: 3 of 3 loyalty members were not saved, INVALID_FIELD_FOR_INSERT_UPDATE: Unable to create/update fields: ${SF_FIELD}. Please check the security settings of this field. The login works. What does this tell you?`,
    [
      'The connected app lost its API scope',
      `The user can see ${SF_FIELD} but may not write it: in the permission set ${SF_PERMSET} the field went from edit to read access in the access review. The login and the object rights are fine, and each record fails because it carries the tier`,
      `${SF_FIELD} is a formula field, so nobody can write it`,
      'A validation rule on Account refuses the tier',
    ],
    1,
    'A missing scope or a failed login stops the whole call before any record is read. A formula field is read only for everybody, but the Object Manager shows it as a picklist, and a validation rule gives FIELD_CUSTOM_VALIDATION_EXCEPTION with its own message. INVALID_FIELD_FOR_INSERT_UPDATE with the hint about security settings names field level security of this user.',
  ),
  {
    title: 'Give the tier its edit access back',
    how: `Salesforce, Permission Sets, ${SF_PERMSET}, Field Permissions of Account: tick Edit Access for ${SF_FIELD}. Keep Brightmart_Customer_Id__c as it is.`,
    done: tierWritable,
  },
  {
    title: 'See the members saved',
    how: 'Move the clock 6 minutes. The log of the sync says Upserted 3 loyalty members. Salesforce, Accounts: Gull Rock Coffee, Breakwater Books and Lighthouse Deli have a new Last Modified Date and the integration user in Last Modified By.',
    done: (s) => syncProved(s) && membersFresh(s),
  },
  ask(
    'Seeing it before the sync',
    'The certificate and the permission were changed by the security team in one morning, and nobody told the owner of the integration. What would have found both within minutes?',
    [
      'Nothing, certificates and permissions change too rarely to watch',
      'One test of the connection (the flow sf-connection-test) after each change of the org, certificate renewal in the same change as the deploy of the keystore, and the permission sets of the integration users in version control, so that the review of access shows a diff before it is applied',
      'Give the integration user the System Administrator profile, so that no permission can ever block it',
      'Go back to username, password and security token',
    ],
    1,
    'A change of identity or access made outside the integration is only found when a run fails. A scheduled connection test, a renewal that is one change with the keystore, and permissions kept as files turn a failed morning into a diff that someone reads first. More rights for the user remove the check, they do not remove the cause.',
  ),
]
