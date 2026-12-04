// The project that is open when Studio starts: a small Brightmart API with two flows, so every region has something to show.
const ORDERS = `<?xml version="1.0" encoding="UTF-8"?>
<mule xmlns="http://www.mulesoft.org/schema/mule/core"
      xmlns:ee="http://www.mulesoft.org/schema/mule/ee/core"
      xmlns:http="http://www.mulesoft.org/schema/mule/http">

  <flow name="get-orders-flow">
    <http:listener path="/orders" allowedMethods="GET"/>
    <logger level="INFO" message="Orders requested"/>
    <set-variable variableName="region" value="#[attributes.queryParams.region default 'EU']"/>
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ region: vars.region, orders: [] }]]></ee:set-payload>
      </ee:message>
    </ee:transform>
  </flow>

  <flow name="post-order-flow">
    <http:listener path="/orders" allowedMethods="POST"/>
    <choice>
      <when expression="#[payload.total > 1000]">
        <logger level="WARN" message="Large order"/>
      </when>
      <otherwise>
        <logger level="INFO" message="Normal order"/>
      </otherwise>
    </choice>
    <set-payload value="#[{ status: 'accepted' }]"/>
  </flow>

</mule>
`

const POM = `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>com.brightmart</groupId>
  <artifactId>brightmart-orders-papi</artifactId>
  <version>1.0.0-SNAPSHOT</version>
  <packaging>mule-application</packaging>
  <name>brightmart-orders-papi</name>
</project>
`

const ARTIFACT = `{
  "minMuleVersion": "4.6.0"
}
`

const CONFIG = `http:
  port: "8081"
orders:
  region: "EU"
`

export function sampleProject() {
  return {
    name: 'brightmart-orders-papi',
    files: {
      'src/main/mule/orders.xml': ORDERS,
      'src/main/resources/config.yaml': CONFIG,
      'src/main/resources/log4j2.xml': '<?xml version="1.0" encoding="UTF-8"?>\n<Configuration>\n  <Appenders>\n    <Console name="Console"/>\n  </Appenders>\n</Configuration>\n',
      'src/test/munit/orders-test-suite.xml': '<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core">\n</mule>\n',
      'pom.xml': POM,
      'mule-artifact.json': ARTIFACT,
    },
  }
}
