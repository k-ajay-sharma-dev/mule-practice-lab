// Studio for go-live part 04 (files): see index.js for the shape and golive-345-kit.js for the projects. Three small
// projects, each the app of a console step of the day: the SFTP intake (key pair and known hosts), the FTP intake (passive
// mode and binary transfer) and the Blob export (the SAS comes from the vault, never from a property).
// The scanner files System API (a SAS on Azure Files) is a fourth project. Its jar comes from Commit and Push.
import { at, chk, keys, ph, studioPart } from './golive-345-kit.js'
import { withoutJar } from '../../studio-kit-lifecycle.js'
import { SCANNER_STUDIO_STEP } from '../../late-steps.js'
import { NAME as FILES_APP, PICKS, SCANS } from '../setup-azure-files.pkg.js'

const PROPS = 'Load config.yaml with a Configuration properties element and add a Secure Properties Config, so the ${secure::...} values resolve'
const HAS_PROPS = '<configuration-properties[^>]*config\\.yaml.*?<secure-properties:config|<secure-properties:config.*?<configuration-properties[^>]*config\\.yaml'
const SECURE_XML = `<configuration-properties file="config.yaml"/>
<secure-properties:config name="Secure_Properties" file="secure.yaml" key="@{mule.key}">
  <secure-properties:encrypt algorithm="Blowfish"/>
</secure-properties:config>
`

const sftp = {
  app: 'stock-files-sys-api',
  after: 'SFTP: the user',
  title: 'Studio: the SFTP connection with a key and known hosts',
  about: 'The same user, key file and three folders as in the console step, as the System API uses them.',
  taskTitle: 'Connect the stock files System API to the SFTP server of Brightline',
  brief: `stock-files-sys-api reads the stock files that Brightline drops on sftp.brightmart.lab. The console step of the day made the user mule_brightline with a key pair and no password, and the deployment sets sftp.host, sftp.port, sftp.user, sftp.inDir, sftp.moveToDirectory, sftp.errorDir, sftp.timeBetweenSizeCheck, sftp.knownHosts and the protected sftp.identityFile. Build the app so that it uses exactly those names. It logs in with the key file and no password, checks the host key against known_hosts, waits until a file stops growing, moves a read file to the archive and a file that cannot be read to the error folder. The practice password in config.yaml must go.`,
  starter: `<flow name="stock-listener-flow">
  <logger level="INFO" message="Stock file arrived"/>
</flow>`,
  yaml: `http:
  port: "8081"
sftp:
  host: "sftp.brightmart.lab"
  port: "22"
  user: "mule_brightline"
  password: "practice-only-password"
`,
  checks: [
    chk('Properties', 'config.yaml has the sftp settings host, port, user, inDir, moveToDirectory, errorDir, timeBetweenSizeCheck and knownHosts', { in: 'config.yaml', has: keys('sftp', 'host', 'port', 'user', 'inDir', 'moveToDirectory', 'errorDir', 'timeBetweenSizeCheck', 'knownHosts') }),
    chk('Properties', 'There is no password in config.yaml: the user logs in with a key', { in: 'config.yaml', not: 'password\\s*:' }),
    chk('Global Elements', PROPS, { has: HAS_PROPS }),
    chk('Global Elements', 'An SFTP Config whose connection uses ${sftp.host}, ${sftp.port} and the user ${sftp.user}', { has: `<sftp:config.*?${at('sftp:connection', { host: ph('sftp.host'), port: ph('sftp.port'), username: ph('sftp.user') })}` }),
    chk('Global Elements', 'The connection logs in with the identity file ${secure::sftp.identityFile} and has no password', { has: `<sftp:connection[^>]*identityFile="${ph('secure::sftp.identityFile')}"`, not: '<sftp:connection[^>]*\\spassword=' }),
    chk('Global Elements', 'The connection checks the host key against ${sftp.knownHosts} (Known hosts file)', { has: `<sftp:connection[^>]*knownHostsFile="${ph('sftp.knownHosts')}"` }),
    chk('Flow stock-listener-flow', 'The flow stock-listener-flow starts with an SFTP On New or Updated File on ${sftp.inDir}, moving read files to ${sftp.moveToDirectory}, with ${sftp.timeBetweenSizeCheck} between size checks', { flow: 'stock-listener-flow', has: `${at('sftp:listener', { directory: ph('sftp.inDir'), moveToDirectory: ph('sftp.moveToDirectory'), timeBetweenSizeCheck: ph('sftp.timeBetweenSizeCheck') })}` }),
    chk('Flow stock-listener-flow', 'When a file cannot be read, an error handler moves it to ${sftp.errorDir} (SFTP Move) and logs why', { flow: 'stock-listener-flow', has: `<on-error-(?:continue|propagate).*?<sftp:move[^>]*targetPath="${ph('sftp.errorDir')}".*?<logger` }),
  ],
  fixed: {
    xml: `${SECURE_XML}
<sftp:config name="Brightline_SFTP">
  <sftp:connection host="@{sftp.host}" port="@{sftp.port}" username="@{sftp.user}" identityFile="@{secure::sftp.identityFile}" knownHostsFile="@{sftp.knownHosts}"/>
</sftp:config>

<flow name="stock-listener-flow">
  <sftp:listener config-ref="Brightline_SFTP" directory="@{sftp.inDir}" moveToDirectory="@{sftp.moveToDirectory}" timeBetweenSizeCheck="@{sftp.timeBetweenSizeCheck}" timeBetweenSizeCheckUnit="SECONDS">
    <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>
  </sftp:listener>
  <set-variable variableName="fileName" value="#[attributes.fileName]"/>
  <logger level="INFO" message="#['Stock file ' ++ vars.fileName ++ ' read']"/>
  <error-handler>
    <on-error-continue type="ANY">
      <sftp:move config-ref="Brightline_SFTP" sourcePath="@{sftp.moveToDirectory}/#[vars.fileName]" targetPath="@{sftp.errorDir}" overwrite="true"/>
      <logger level="WARN" message="#['Bad file ' ++ vars.fileName ++ ': ' ++ (error.description default '')]"/>
    </on-error-continue>
  </error-handler>
</flow>`,
    yaml: `http:
  port: "8081"
sftp:
  host: "sftp.brightmart.lab"
  port: "22"
  user: "mule_brightline"
  inDir: "/partners/brightline/in"
  moveToDirectory: "/partners/brightline/archive"
  errorDir: "/partners/brightline/error"
  timeBetweenSizeCheck: "5"
  knownHosts: "/opt/mule/known_hosts"
`,
  },
}

const ftp = {
  app: 'pos-export-sys-api',
  after: 'FTP: the user mule_pos_export',
  title: 'Studio: the FTP connection, passive and binary',
  about: 'Passive mode and the binary transfer type of the console step, set in the connection of the app.',
  taskTitle: 'Connect the POS export System API to the FTP server',
  brief: `pos-export-sys-api picks up the zip files of the tills from ftp.legacy.brightmart.lab. The console step of the day made the user mule_pos_export, with write on the outbox, done and error folders and the passive ports open. The deployment sets ftp.host, ftp.port, ftp.user, ftp.passive, ftp.transferMode, ftp.inDir, ftp.doneDir, ftp.errorDir and the protected ftp.password. Build the app so that it uses exactly those names. A zip must be moved in binary mode: in ASCII mode the bytes of the file change and the archive is damaged. The server sits behind a firewall, so the connection is passive. A file that cannot be read goes to the error folder. The practice password in config.yaml must go.`,
  starter: `<flow name="pos-export-flow">
  <logger level="INFO" message="POS export arrived"/>
</flow>`,
  yaml: `http:
  port: "8081"
ftp:
  host: "ftp.legacy.brightmart.lab"
  port: "21"
  user: "mule_pos_export"
  password: "practice-only-password"
  passive: "false"
  transferMode: "ASCII"
`,
  checks: [
    chk('Properties', 'config.yaml has the ftp settings host, port, user, passive, transferMode, inDir, doneDir and errorDir', { in: 'config.yaml', has: keys('ftp', 'host', 'port', 'user', 'passive', 'transferMode', 'inDir', 'doneDir', 'errorDir') }),
    chk('Properties', 'The values are passive true and transferMode BINARY', { in: 'config.yaml', has: '^(?=.*passive:\\s*"?true)(?=.*transferMode:\\s*"?BINARY)', not: 'transferMode:\\s*"?ASCII' }),
    chk('Properties', 'The password is not in config.yaml: it is the protected property ftp.password', { in: 'config.yaml', not: 'password\\s*:' }),
    chk('Global Elements', PROPS, { has: HAS_PROPS }),
    chk('Global Elements', 'An FTP Config whose connection uses ${ftp.host}, ${ftp.port}, the user ${ftp.user} and the password ${secure::ftp.password}', { has: `<ftp:config.*?${at('ftp:connection', { host: ph('ftp.host'), port: ph('ftp.port'), username: ph('ftp.user'), password: ph('secure::ftp.password') })}` }),
    chk('Global Elements', 'The connection is passive and uses the transfer mode from the properties: Passive ${ftp.passive}, Transfer mode ${ftp.transferMode}', { has: `${at('ftp:connection', { passive: ph('ftp.passive'), transferMode: ph('ftp.transferMode') })}` }),
    chk('Flow pos-export-flow', 'The flow pos-export-flow starts with an FTP On New or Updated File on ${ftp.inDir}, moving read files to ${ftp.doneDir}', { flow: 'pos-export-flow', has: `${at('ftp:listener', { directory: ph('ftp.inDir'), moveToDirectory: ph('ftp.doneDir') })}` }),
    chk('Flow pos-export-flow', 'When a file cannot be read, an error handler moves it to ${ftp.errorDir} (FTP Move) and logs why', { flow: 'pos-export-flow', has: `<on-error-(?:continue|propagate).*?<ftp:move[^>]*targetPath="${ph('ftp.errorDir')}".*?<logger` }),
  ],
  fixed: {
    xml: `${SECURE_XML}
<ftp:config name="POS_FTP">
  <ftp:connection host="@{ftp.host}" port="@{ftp.port}" username="@{ftp.user}" password="@{secure::ftp.password}" passive="@{ftp.passive}" transferMode="@{ftp.transferMode}"/>
</ftp:config>

<flow name="pos-export-flow">
  <ftp:listener config-ref="POS_FTP" directory="@{ftp.inDir}" moveToDirectory="@{ftp.doneDir}">
    <scheduling-strategy><fixed-frequency frequency="300000"/></scheduling-strategy>
    <ftp:matcher filenamePattern="*.zip"/>
  </ftp:listener>
  <set-variable variableName="zipName" value="#[attributes.fileName]"/>
  <logger level="INFO" message="#['POS export ' ++ vars.zipName ++ ' read']"/>
  <error-handler>
    <on-error-continue type="ANY">
      <ftp:move config-ref="POS_FTP" sourcePath="@{ftp.doneDir}/#[vars.zipName]" targetPath="@{ftp.errorDir}" overwrite="true"/>
      <logger level="WARN" message="#['Bad zip ' ++ vars.zipName ++ ': ' ++ (error.description default '')]"/>
    </on-error-continue>
  </error-handler>
</flow>`,
    yaml: `http:
  port: "8081"
ftp:
  host: "ftp.legacy.brightmart.lab"
  port: "21"
  user: "mule_pos_export"
  passive: "true"
  transferMode: "BINARY"
  inDir: "/export/outbox"
  doneDir: "/export/done"
  errorDir: "/export/error"
`,
  },
}

const blob = {
  app: 'customer-export-sys-api',
  after: 'Blob: the container',
  title: 'Studio: the export reads its SAS from the vault',
  about: 'The SAS of the container is never a property: the app reads it from the vault on each run.',
  taskTitle: 'Build the customer export with the SAS from Key Vault',
  brief: `customer-export-sys-api writes the daily customer export to the container customer-exports of the storage account brightmartexports, under daily/. The next console step puts a SAS for that container in the vault brightmart-kv as customer-export-sas, and the deployment sets blob.account, blob.container, blob.prefix, kv.name, kv.secret.name, kv.client.id and the protected kv.client.secret. Build the app so that it uses exactly those names. The SAS is not a property: it would show in the deployment settings and it would need a new deployment each time it is renewed. The app signs in to the vault with its app registration, reads the secret by name on each run, keeps it in a variable and sends it with the upload. The SAS in config.yaml must go.`,
  starter: `<flow name="customer-export-flow">
  <logger level="INFO" message="Customer export started"/>
</flow>`,
  yaml: `http:
  port: "8081"
blob:
  account: "brightmartexports"
  container: "customer-exports"
  prefix: "daily"
  sas: "?sv=2022-11-02&sp=cw&sig=practice-only-signature"
`,
  checks: [
    chk('Properties', 'config.yaml has the blob settings account, container and prefix and the kv settings name, secret name and client id', { in: 'config.yaml', has: keys('blob', 'account', 'container', 'prefix', 'kv', 'secret', 'name', 'client', 'id') }),
    chk('Properties', 'There is no SAS in config.yaml: no key sas or sasToken, no sig= value', { in: 'config.yaml', not: '\\bsas(?:Token)?\\s*:|sig=' }),
    chk('Global Elements', PROPS, { has: HAS_PROPS }),
    chk('Global Elements', 'An HTTP Request config for the vault, over HTTPS to the host ${kv.name}.vault.azure.net', { has: `<http:request-config.*?<http:request-connection[^>]*host="${ph('kv.name')}\\.vault\\.azure\\.net"` }),
    chk('Global Elements', 'The vault config signs in with the app registration: client ID ${kv.client.id} and client secret ${secure::kv.client.secret}', { has: `^(?=.*?${ph('kv.name')}\\.vault\\.azure\\.net)(?=.*?${ph('kv.client.id')})(?=.*?${ph('secure::kv.client.secret')})` }),
    chk('Global Elements', 'An HTTP Request config for the storage account, over HTTPS to the host ${blob.account}.blob.core.windows.net', { has: `<http:request-config.*?<http:request-connection[^>]*host="${ph('blob.account')}\\.blob\\.core\\.windows\\.net"` }),
    chk('Sub-flow get-sas', 'The sub-flow get-sas reads the secret ${kv.secret.name} from the vault and keeps the value in a variable sas', { flow: 'get-sas', has: `<http:request[^>]*path="/secrets/${ph('kv.secret.name')}".*?<set-variable[^>]*variableName="sas"` }),
    chk('Sub-flow upload-export', 'The sub-flow upload-export sends a PUT request into the container ${blob.container} under ${blob.prefix}, with the SAS from the variable', { flow: 'upload-export', has: `<http:request[^>]*method="PUT"[^>]*${ph('blob.container')}.*?${ph('blob.prefix')}.*?vars\\.sas|<http:request[^>]*${ph('blob.container')}.*?${ph('blob.prefix')}.*?vars\\.sas[^>]*method="PUT"` }),
    chk('Flow customer-export-flow', 'The flow customer-export-flow calls get-sas first, then upload-export', { flow: 'customer-export-flow', has: '<flow-ref[^>]*get-sas.*?<flow-ref[^>]*upload-export' }),
  ],
  fixed: {
    xml: `${SECURE_XML}
<http:request-config name="Vault_Config">
  <http:request-connection protocol="HTTPS" host="@{kv.name}.vault.azure.net" port="443">
    <http:authentication>
      <oauth:client-credentials-grant-type clientId="@{kv.client.id}" clientSecret="@{secure::kv.client.secret}" tokenUrl="https://login.microsoftonline.com/brightmart/oauth2/v2.0/token" scopes="https://vault.azure.net/.default"/>
    </http:authentication>
  </http:request-connection>
</http:request-config>

<http:request-config name="Customer_Blob_Config">
  <http:request-connection protocol="HTTPS" host="@{blob.account}.blob.core.windows.net" port="443"/>
</http:request-config>

<flow name="customer-export-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="86400000"/></scheduling-strategy></scheduler>
  <flow-ref name="get-sas"/>
  <flow-ref name="upload-export"/>
  <logger level="INFO" message="Customer export uploaded"/>
</flow>

<sub-flow name="get-sas">
  <http:request config-ref="Vault_Config" method="GET" path="/secrets/@{kv.secret.name}">
    <http:query-params>#[{ "api-version": "7.4" }]</http:query-params>
  </http:request>
  <set-variable variableName="sas" value="#[payload.value]"/>
</sub-flow>

<sub-flow name="upload-export">
  <http:request config-ref="Customer_Blob_Config" method="PUT" path="#['/@{blob.container}/@{blob.prefix}/customers.csv?' ++ vars.sas]">
    <http:headers>#[{ "x-ms-blob-type": "BlockBlob" }]</http:headers>
  </http:request>
</sub-flow>`,
    yaml: `http:
  port: "8081"
blob:
  account: "brightmartexports"
  container: "customer-exports"
  prefix: "daily"
kv:
  name: "brightmart-kv"
  secret:
    name: "customer-export-sas"
  client:
    id: "lab-app-registration-0042"
`,
  },
}

const files = {
  app: FILES_APP,
  after: 'Files: the share',
  title: SCANNER_STUDIO_STEP,
  about: 'The share, the three folders and the SAS of the console step, as the System API uses them.',
  taskTitle: 'Connect the scanner files System API to the file share',
  brief: `${FILES_APP} writes the pick lists of the warehouse to the Azure Files share and reads the scan files of the handheld scanners. The console step of the day made the share, its folders and a SAS, and the deployment sets share.account, share.name, share.picksDir, share.scansDir, share.errorDir and the protected share.sas. Build the app so that it uses exactly those names. CloudHub cannot mount the share, so it calls the File REST API with an HTTP Request over HTTPS, and the SAS goes at the end of the path as p('secure::share.sas'). The SAS typed in config.yaml must go. ${PICKS} runs every 15 minutes: it gets the next pick list as CSV from the warehouse system (GET /api/pick-lists/next with an HTTP Request configuration Wms_Config, HTTPS to @{wms.host}; add wms.host "wms.brightmart.lab" to config.yaml) and writes it to the share. ${SCANS} runs every minute: it lists the scans folder (the SAS, then &restype=directory&comp=list), and in a For Each it reads each file with its own GET. When the first line of a file is not bin,sku,counted it raises APP:BAD_SCAN_FILE. A Try scope around one file has an On Error Continue that logs the problem and copies the file to the error folder, so the next file is still read. Remembering which files are already booked is left out of this task.`,
  starter: `<flow name="${PICKS}">
  <logger level="INFO" message="Pick list run"/>
</flow>`,
  yaml: `http:
  port: "8081"
share:
  account: "brightmartwarehouse"
  name: "scanner-files"
  sas: "?practice-only-sas"
`,
  checks: [
    chk('Properties', 'config.yaml has the share settings account, name, picksDir, scansDir and errorDir', { in: 'config.yaml', has: keys('share', 'account', 'name', 'picksDir', 'scansDir', 'errorDir') }),
    chk('Properties', 'The SAS is not in config.yaml: it is the protected property share.sas', { in: 'config.yaml', not: 'sas\\s*:' }),
    chk('Global Elements', PROPS, { has: HAS_PROPS }),
    chk('Global Elements', 'An HTTP Request configuration Files_Config: HTTPS to the host of the account, ${share.account}.file.core.windows.net', { has: `<http:request-config[^>]*name="Files_Config".*?${at('http:request-connection', { protocol: 'HTTPS', host: `${ph('share.account')}\\.file\\.core\\.windows\\.net` })}` }),
    chk('Properties', 'config.yaml has the warehouse system host: wms.host', { in: 'config.yaml', has: keys('wms', 'host') }),
    chk('Global Elements', 'An HTTP Request configuration Wms_Config: HTTPS to the host ${wms.host}', { has: `<http:request-config[^>]*name="Wms_Config".*?${at('http:request-connection', { protocol: 'HTTPS', host: ph('wms.host') })}` }),
    chk(`Flow ${PICKS}`, 'The pick list comes from the warehouse system: an HTTP Request GET with Wms_Config, before the PUT', { flow: PICKS, has: '<http:request(?=[^>]*method="GET")(?=[^>]*config-ref="Wms_Config").*?<http:request(?=[^>]*method="PUT")' }),
    chk(`Flow ${PICKS}`, 'A Scheduler every 15 minutes, then an HTTP Request PUT into the folder share.picksDir with the SAS', { flow: PICKS, has: '<scheduler>.*?frequency="15"\\s+timeUnit="MINUTES".*?<http:request(?=[^>]*method="PUT")(?=[^>]*share\\.picksDir)(?=[^>]*secure::share\\.sas)' }),
    chk(`Flow ${SCANS}`, 'A second flow, scans-flow, with a Scheduler every minute and an HTTP Request GET on the folder share.scansDir with the SAS', { flow: SCANS, has: '<scheduler>.*?frequency="1"\\s+timeUnit="MINUTES".*?<http:request(?=[^>]*method="GET")(?=[^>]*share\\.scansDir)(?=[^>]*secure::share\\.sas)' }),
    chk(`Flow ${SCANS}`, 'The GET on the folder lists its files (restype=directory&comp=list)', { flow: SCANS, has: '<http:request(?=[^>]*method="GET")(?=[^>]*comp=list)' }),
    chk(`Flow ${SCANS}`, 'A For Each reads each file of the list with its own HTTP Request GET', { flow: SCANS, has: '<foreach.*?<http:request(?=[^>]*method="GET")(?=[^>]*share\\.scansDir)' }),
    chk(`Flow ${SCANS}`, 'A file whose first line is not bin,sku,counted raises APP:BAD_SCAN_FILE', { flow: SCANS, has: 'bin,sku,counted.*?<raise-error[^>]*type="APP:BAD_SCAN_FILE"' }),
    chk(`Flow ${SCANS}`, 'An On Error Continue logs a bad scan file and copies it (PUT) to the folder share.errorDir', { flow: SCANS, has: '<on-error-continue.*?<logger.*?<http:request(?=[^>]*method="PUT")(?=[^>]*share\\.errorDir)' }),
  ],
  fixed: {
    xml: `${SECURE_XML}
<http:request-config name="Files_Config">
  <http:request-connection protocol="HTTPS" host="@{share.account}.file.core.windows.net" port="443"/>
</http:request-config>

<http:request-config name="Wms_Config">
  <http:request-connection protocol="HTTPS" host="@{wms.host}" port="443"/>
</http:request-config>

<flow name="${PICKS}">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <http:request method="GET" config-ref="Wms_Config" path="/api/pick-lists/next"/>
  <http:request method="PUT" config-ref="Files_Config" path="#['/' ++ p('share.name') ++ '/' ++ p('share.picksDir') ++ '/picks.csv' ++ p('secure::share.sas')]"/>
</flow>

<flow name="${SCANS}">
  <scheduler><scheduling-strategy><fixed-frequency frequency="1" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <http:request method="GET" config-ref="Files_Config" path="#['/' ++ p('share.name') ++ '/' ++ p('share.scansDir') ++ p('secure::share.sas') ++ '&amp;restype=directory&amp;comp=list']"/>
  <foreach collection="#[payload.EnumerationResults.Entries.*File default []]">
    <set-variable variableName="scanName" value="#[payload.Name]"/>
    <try>
      <http:request method="GET" config-ref="Files_Config" outputMimeType="text/plain" path="#['/' ++ p('share.name') ++ '/' ++ p('share.scansDir') ++ '/' ++ vars.scanName ++ p('secure::share.sas')]"/>
      <set-variable variableName="scanFile" value="#[payload]"/>
      <choice>
        <when expression="#[trim((payload splitBy '\\n')[0] default '') != 'bin,sku,counted']">
          <raise-error type="APP:BAD_SCAN_FILE" description="The first line is not bin,sku,counted"/>
        </when>
      </choice>
      <logger level="INFO" message="#['Scan file ' ++ vars.scanName ++ ' booked']"/>
      <error-handler>
        <on-error-continue type="ANY">
          <logger level="ERROR" message="#['Scan file ' ++ vars.scanName ++ ' kept aside: ' ++ (error.description default '')]"/>
          <set-payload value="#[vars.scanFile default '']"/>
          <http:request method="PUT" config-ref="Files_Config" path="#['/' ++ p('share.name') ++ '/' ++ p('share.errorDir') ++ '/' ++ vars.scanName ++ p('secure::share.sas')]"/>
        </on-error-continue>
      </error-handler>
    </try>
  </foreach>
</flow>`,
    yaml: `http:
  port: "8081"
share:
  account: "brightmartwarehouse"
  name: "scanner-files"
  picksDir: "picks"
  scansDir: "scans"
  errorDir: "errors"
wms:
  host: "wms.brightmart.lab"
`,
  },
}

const part = studioPart([sftp, ftp, blob, files])

export default { ...part, start: (state) => withoutJar(part.start(state), FILES_APP) }
