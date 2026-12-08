// The learning tracks of the Platform Lab list. Every lab group belongs to one track.
// scripts/check-start-path.js fails when a track names a group that does not exist or a group is in no track.

export const INCIDENT_PREFIX = 'Production failures: '

// in the order a learner would take them; `groups` is the order inside a track
export const TRACKS = [
  {
    id: 'golive',
    title: 'Life cycle and go-live',
    purpose: 'One project from RAML design to a live Production landscape.',
    groups: ['Full life cycle', 'Brightmart go-live'],
  },
  {
    id: 'build',
    title: 'Build',
    purpose: 'Anypoint Studio, API-led layers, Mule XML and whole integrations.',
    groups: ['Anypoint Studio', 'API-led project', 'Mule XML', 'End to end by system'],
  },
  {
    id: 'release',
    title: 'Release and deploy',
    purpose: 'CI/CD pipelines, deployments, scaling and safe versioning.',
    groups: ['CI/CD with GitHub Actions', 'Deployments', 'Scaling and release', 'Versioning without breaking consumers'],
  },
  {
    id: 'integrate',
    title: 'Integration and messaging',
    purpose: 'Files, databases, queues, streams, email and networking.',
    groups: ['Files, SFTP and batch', 'Databases and queues', 'ActiveMQ', 'Kafka', 'Azure Service Bus', 'Email', 'Networking'],
  },
  {
    id: 'secure',
    title: 'Security and governance',
    purpose: 'Authentication, policies, quotas and who may do what.',
    groups: ['Security', 'Policies and quotas', 'Governance and access'],
  },
  {
    id: 'operate',
    title: 'Operate and troubleshoot',
    purpose: 'Failed jobs, broken APIs, your own servers and observability.',
    groups: ['Failed jobs', 'API operations', 'More production failures', 'API-led failures', 'Chained incidents', 'Observability', 'Your own servers', 'Runtime Fabric and gateways'],
  },
  {
    id: 'systems',
    title: 'Business systems',
    purpose: 'Salesforce, SAP, EDI, Epic, HR, ITSM, data and cloud.',
    groups: ['Salesforce and SAP', 'B2B and EDI', 'Epic and healthcare', 'HR, ITSM and CRM', 'Data and cloud'],
  },
  {
    id: 'incidents',
    title: 'Production incidents',
    purpose: 'Short incidents by system: read the symptom, find the cause, fix it.',
    groups: [], // one group per system, named with INCIDENT_PREFIX
  },
]

export const trackOf = (group) => (group.startsWith(INCIDENT_PREFIX) ? 'incidents' : (TRACKS.find((t) => t.groups.includes(group))?.id ?? 'more'))
