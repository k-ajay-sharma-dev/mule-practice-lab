// The project that is open when Studio starts: a small Brightmart API with two flows, so every region has something to show.
const ORDERS = `<?xml version="1.0" encoding="UTF-8"?>
<mule xmlns="http://www.mulesoft.org/schema/mule/core"
      xmlns:ee="http://www.mulesoft.org/schema/mule/ee/core"
      xmlns:db="http://www.mulesoft.org/schema/mule/db"
      xmlns:http="http://www.mulesoft.org/schema/mule/http">

  <db:config name="Database_Config">
    <db:my-sql-connection host="\${db.host}" port="3306" user="app" password="\${secure::db.password}" database="orders"/>
  </db:config>

  <flow name="get-orders-flow">
    <http:listener path="/orders" allowedMethods="GET"/>
    <logger level="INFO" message="Orders requested"/>
    <set-variable variableName="region" value="#[attributes.queryParams.region default 'EU']"/>
    <db:select config-ref="Database_Config">
      <db:sql>SELECT * FROM orders WHERE region = :region</db:sql>
      <db:input-parameters>#[{ region: vars.region }]</db:input-parameters>
    </db:select>
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ region: vars.region, count: sizeOf(payload), orders: payload }]]></ee:set-payload>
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
db:
  host: "orders-db.brightmart.example"
  password: "changeme"
orders:
  region: "EU"
`

// what the outside world holds when the application runs (see run.js): a table of orders for the Database connector
const SCENARIO = `{
  "systems": {
    "db": {
      "tables": {
        "orders": {
          "key": "id",
          "rows": [
            { "id": 1001, "region": "EU", "total": 240 },
            { "id": 1002, "region": "EU", "total": 1800 },
            { "id": 1003, "region": "US", "total": 90 }
          ]
        }
      }
    }
  }
}
`

const MUNIT = `<?xml version="1.0" encoding="UTF-8"?>
<mule xmlns="http://www.mulesoft.org/schema/mule/core"
      xmlns:munit="http://www.mulesoft.org/schema/mule/munit"
      xmlns:munit-tools="http://www.mulesoft.org/schema/mule/munit-tools">

  <munit:config name="orders-test-suite.xml"/>

  <munit:test name="get-orders-reads-the-region-from-the-database" description="The two EU orders of the scenario come back">
    <munit:execution>
      <munit:set-event>
        <munit:attributes value="#[{ queryParams: { region: 'EU' } }]"/>
      </munit:set-event>
      <flow-ref name="get-orders-flow"/>
    </munit:execution>
    <munit:validation>
      <munit-tools:assert-that expression="#[payload.count]" is="#[MunitTools::equalTo(2)]"/>
      <munit-tools:assert-that expression="#[payload.region]" is="#[MunitTools::equalTo('EU')]"/>
    </munit:validation>
  </munit:test>

  <munit:test name="get-orders-with-the-database-mocked" description="The database is mocked, so the scenario is not used">
    <munit:behavior>
      <munit-tools:mock-when processor="db:select">
        <munit-tools:then-return>
          <munit-tools:payload value="#[[{ id: 7, region: 'EU', total: 15 }]]"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>
    </munit:behavior>
    <munit:execution>
      <flow-ref name="get-orders-flow"/>
    </munit:execution>
    <munit:validation>
      <munit-tools:assert-that expression="#[payload.count]" is="#[MunitTools::equalTo(1)]"/>
      <munit-tools:verify-call processor="db:select" times="1"/>
    </munit:validation>
  </munit:test>

  <munit:test name="get-orders-when-the-database-is-down" description="A connectivity error reaches the caller" expectedErrorType="DB:CONNECTIVITY">
    <munit:behavior>
      <munit-tools:mock-when processor="db:select">
        <munit-tools:then-return>
          <munit-tools:error typeId="DB:CONNECTIVITY"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>
    </munit:behavior>
    <munit:execution>
      <flow-ref name="get-orders-flow"/>
    </munit:execution>
  </munit:test>

  <munit:test name="post-order-accepts-an-order" description="Any order is accepted">
    <munit:execution>
      <munit:set-event>
        <munit:payload value="#[{ total: 2400 }]"/>
      </munit:set-event>
      <flow-ref name="post-order-flow"/>
    </munit:execution>
    <munit:validation>
      <munit-tools:assert-equals actual="#[payload.status]" expected="#['accepted']"/>
    </munit:validation>
  </munit:test>

</mule>
`

export function sampleProject() {
  return {
    name: 'brightmart-orders-papi',
    files: {
      'src/main/mule/orders.xml': ORDERS,
      'src/main/resources/config.yaml': CONFIG,
      'src/main/resources/log4j2.xml': '<?xml version="1.0" encoding="UTF-8"?>\n<Configuration>\n  <Appenders>\n    <Console name="Console"/>\n  </Appenders>\n</Configuration>\n',
      'src/test/resources/scenario.json': SCENARIO,
      'src/test/munit/orders-test-suite.xml': MUNIT,
      'pom.xml': POM,
      'mule-artifact.json': ARTIFACT,
    },
  }
}
