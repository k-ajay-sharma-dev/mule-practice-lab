// The files of notifications-sys-api that parts 15 and 16 of the go-live both use: the SMTP connection and the flow that
// sends the customer mail. In part 23 the connection still holds the values of Sandbox; in part 24 it already reads them
// from properties and the task is about the logging.
import { wrapMule } from '../../../studio/lab-task.js'

export const SMTP_HOST_SBX = 'mail-test.brightmart.lab'
export const SMTP_USER = 'no-reply@brightmart.example'

export const SEND_FLOW = 'post:\\emails:notifications-sys-api-config'

// the flow that sends the mail of the contract: logger, send, the answer of the contract
export const sendFlow = (logMessage) => `  <flow name="${SEND_FLOW}">
    <logger level="INFO" message="${logMessage}" doc:name="Mail to send"/>
    <email:send config-ref="Email_SMTP" fromAddress="${SMTP_USER}" toAddresses="#[[payload.to]]" subject="#[payload.subject]" doc:name="Send the mail"/>
    <ee:transform doc:name="The answer of the contract">
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ messageId: correlationId, status: "QUEUED" }]]></ee:set-payload>
      </ee:message>
    </ee:transform>
  </flow>`

// the connection as the project of Sandbox has it: every value typed in, the password too
export const globalTyped = wrapMule(`<configuration-properties file="config.yaml"/>

<email:smtp-config name="Email_SMTP" doc:name="SMTP">
  <email:smtp-connection host="${SMTP_HOST_SBX}" port="587" user="${SMTP_USER}" password="Mail-Sbx-Pass-2611"/>
</email:smtp-config>`)

// the connection as it should be: the values are properties, the password is a protected one
export const globalFixed = wrapMule(`<configuration-properties file="config.yaml"/>

<email:smtp-config name="Email_SMTP" doc:name="SMTP">
  <email:smtp-connection host="\${smtp.host}" port="\${smtp.port}" user="\${smtp.user}" password="\${smtp.password}"/>
</email:smtp-config>`)

export const yamlStart = 'http:\n  port: "8081"\napi:\n  id: "0"\n'
export const yamlFixed = `${yamlStart}smtp:\n  host: "${SMTP_HOST_SBX}"\n  port: "587"\n  user: "${SMTP_USER}"\n`
