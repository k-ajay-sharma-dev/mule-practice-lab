// Chapters 2 and 3 of go-live part 31: the replica of an app that keeps running out of memory on CloudHub 2.0, and the
// private space that reaches a name and an address of the company (DNS, a route and a static IP).
import { ask, sawLogs } from '../../platform-kit.js'
import { BAYLINE, BAYLINE_CONTACT, CARR, CAT, DNS_DOMAIN, ERP_HOST, ERP_NET, PO, SPACE } from './base.js'
import { catProved, dnsOk, erpProved, labelsProved, pageFixed, routeOk, seen, staticOk } from './checks.js'

export const memory = [
  {
    title: 'Read the memory of catalog-prc-api',
    how: `Monitoring, Built-in dashboards, ${CAT}, tab JVM or Infrastructure. Read the heap and memory charts: they climb to the top about every ten minutes. Then open Runtime Manager, Production, ${CAT}, Dashboard, and read the Restarts line and the Replicas table with the size of the replica.`,
    done: (s) => seen(s, `dash:${CAT}`) && seen(s, `replicas:${CAT}`),
  },
  sawLogs(CAT),
  ask(
    'What ended the replica',
    `The log of ${CAT} shows, every 10 minutes, the start of the cache refresh, then an error with java.lang.OutOfMemoryError: Java heap space, then a line that the JVM exited and the replica is restarted. What does this tell you?`,
    [
      'A Mule error that an error handler could catch and answer with a default list, so the fix is an On Error Continue around the cache refresh in the flow',
      'The refresh read more into the heap than this replica has. The JVM ran out of heap and ended, so no handler ran, and the web shop saw an empty product list while the replica restarted',
      'A network problem with products-sys-api: the refresh waits for it, and the platform kills a replica whose request waits too long for an answer',
      'The CPU of the replica is too slow for the refresh, so the platform kills it when the CPU stays at 100 percent for a minute',
    ],
    1,
    'OutOfMemoryError is not an error of a flow. When the heap is full the runtime cannot go on, so there is no handler, no retry and no answer. The restart count and the repeating pattern of the log are the evidence. A network or CPU cause would show another error type, and the line before the error names the heap.',
  ),
  ask(
    'Why a bigger replica is not the fix',
    `${CAT} runs on 0.1 vCore, which gives a heap of 480 MB. The refresh reads 1,150,000 products in one list and needs about 970 MB. A colleague proposes 0.2 vCore, which gives 1000 MB of heap. Why is this not the fix?`,
    [
      'CloudHub 2.0 does not offer 0.2 vCore in Production, so the next size is 0.5 vCore, which costs five times as much for the same API',
      'It moves the limit by a few MB: the need grows with the catalog, the heap sits at 97 percent at every refresh, and the first new products bring the OutOfMemoryError back',
      'A larger replica starts more slowly, so the platform restarts it more often because it misses its health check during the refresh',
      'More heap makes the garbage collector run longer, and a longer collection stops the app, which is worse than a restart',
    ],
    1,
    'Memory that depends on the size of the data is a defect that waits for data. Reading in pages makes the need independent of the catalog, and a replica sized for one page and the runtime has room to spare. The sizes of CloudHub 2.0 are in the Replica size list, and a collection that grows with a heap at 97 percent is a symptom, not a cause.',
  ),
  {
    title: 'Read the catalog in pages',
    how: `Runtime Manager, Production, ${CAT}, Settings, Properties: catalog.refresh.pageSize 1000. Apply Changes. The refresh then holds one page of 1000 products in the heap at a time. Keep the size of the replica as it is.`,
    done: pageFixed,
  },
  {
    title: 'Watch the next refresh',
    how: `Move the clock 15 minutes. The log of ${CAT} says the cache is refreshed with a peak heap far below 100 percent, there is no OutOfMemoryError, and the heap chart of Monitoring (tab JVM) stays low.`,
    done: catProved,
  },
  ask(
    'Which alert finds it first',
    'Nothing alerted before the product pages were empty. Which alert would have shown the problem at the first refresh?',
    [
      'Message Error Count above 0 on the app, because Mule counts every OutOfMemoryError as a failed message in the dashboard',
      'Memory Utilization above 85 percent for a few minutes on every Production app, with an alert on the restarts of a replica, since a dead runtime counts no errors',
      'Average Response Time above 10 seconds on the product route, because a refresh that runs out of memory answers slowly first',
      'Thread Count above 100, because a refresh that reads a whole catalog opens a thread for each product and the count shows it',
    ],
    1,
    'The runtime that counts the errors is the runtime that ended. Resource alerts are made outside it: heap use that climbs to the top and a replica that restarts. Set them on every app, with a size that the team has tested under load. A response time alert fires on the customers, not on the cause.',
  ),
]

export const network = [
  sawLogs(PO),
  ask(
    'Read the error of the ERP export',
    `${PO} runs in the private space ${SPACE}, which has a VPN to the data center. Each run of the export fails with HTTP:CONNECTIVITY and java.net.UnknownHostException for ${ERP_HOST}. Why can it not find the host?`,
    [
      'The ERP is down for maintenance, so the app cannot connect to it, and a host that is down shows in the log as an UnknownHostException',
      `A private space asks its default DNS, which knows public names only. A name of your own network resolves only when the space forwards its domain, here ${DNS_DOMAIN}, to your DNS servers`,
      'The VPN encrypts the name in the packet, so the DNS server of the data center cannot read it and the name stays unknown to the app',
      'The app needs a public endpoint, because only an app that the internet can reach may ask a DNS server for the address of another name',
    ],
    1,
    'UnknownHostException comes before any connection: no address was found for the name. An ERP that is down would give a timeout or a refused connection. The names of the company live on its own DNS servers, so the space has to send that domain to them over the VPN.',
  ),
  {
    title: 'Forward the company domain',
    how: `Private spaces from the console menu, ${SPACE}, tab Network. Under Internal DNS servers press Configure and add the domain ${DNS_DOMAIN} with the DNS servers of the mail of the ERP team. They sit in 10.20.0.0/16, which the VPN already routes.`,
    done: dnsOk,
  },
  ask(
    'Read the next error',
    `Move the clock 10 minutes and open the log of ${PO}. The name now resolves to 10.40.12.30 and the next run fails with connect timed out. What is missing?`,
    [
      'The ERP refuses the app and its port 8443 is closed, which a connect timeout shows the same way as a refused connection',
      'A route to the new network: the VPN sends only 10.20.0.0/16 to the data center, so packets to 10.40.12.30 have no path and nothing answers',
      'A static IP for the app, because the ERP team answers only calls from addresses it knows and drops the rest silently',
      'The DNS answer is wrong, because a name that resolves to a private address of another network cannot be reached from any space',
    ],
    1,
    'A closed port answers at once with Connection refused. A timeout means no answer came back, which is what happens when the packets have no path or a firewall drops them. A static route tells the space which ranges to send through the VPN tunnels.',
  ),
  {
    title: 'Route the new network through the VPN',
    how: `Private spaces, ${SPACE}, Network, Connections, brightmart-dc-vpn: open the connection, under Static Routes type ${ERP_NET} and press Add route. The connection is Updating for about two minutes: move the clock 2 minutes and the step is done. Do not add 10.0.0.0/8, it overlaps the CIDR block of the space.`,
    done: routeOk,
  },
  ask(
    'One tunnel is DOWN',
    'The log of the connection says that Tunnel 2 is DOWN since Sunday night and Tunnel 1 is UP. Is that the cause of the failing export?',
    [
      'Yes, an app cannot reach the data center until both tunnels are UP, because the VPN needs the pair to build the connection',
      'No: the traffic uses the tunnel that is UP, so Tunnel 2 is a lost spare and a risk to alert on, while the failures here are a name and a route',
      'Yes, Tunnel 2 carries DNS and Tunnel 1 carries the rest, so the name lookup fails while Tunnel 2 is down',
      'No, the state of a tunnel never matters for an app, only the routes and the firewall rules of the space count',
    ],
    1,
    'With both tunnels DOWN every call to the data center would time out, the same as with a missing route. One tunnel DOWN is not the cause here, and it is not irrelevant either: it is a risk. Ask the network team to repair it and alert on the tunnel state, so that the next failure is not the second one.',
  ),
  {
    title: 'Watch the export deliver',
    how: `Move the clock until the next run after the route is active, up to 12 minutes. The log of ${PO} says the ERP answered 200 with the price list lines.`,
    done: erpProved,
  },
  ask(
    'Seeing it before the ERP team does',
    'Which check finds a name that does not resolve, or a missing route, within minutes of a change?',
    [
      'An alert on the CPU of the apps in the private space, because a name that does not resolve keeps the replicas busy for a long time and shows as a load',
      'A probe from inside the space every few minutes that resolves each name and opens each port the apps depend on, with an alert on the result, and the DNS and routes written in the change of the ERP move',
      'A weekly review of the cost of the VPN, because a connection that carries nothing shows as an unusual figure on the bill of the network team',
      'A longer connect timeout on every request of every app, so that the app waits until the network team has repaired the name or the route',
    ],
    1,
    'DNS and routes are properties of the network, not of the app, so the app logs show them late. A probe from the same place as the app shows the break when the other team moves the system, not when the next scheduled run fails. A longer timeout only delays the same failure.',
  ),
  // ---- the static IP of Bayline
  sawLogs(CARR),
  ask(
    'Read the 403 of Bayline',
    `The label push of ${CARR} gets 403 from ${BAYLINE} since 07:35. The body says the client IP is not on the allowlist, and the mail of Bayline names the one address on its list. What happened at 07:30?`,
    [
      'Bayline rotated the API key of Brightmart, so the new key is needed, and the body only reports the old one as an unknown address',
      `${CARR} was deployed again at 07:30. The space ${SPACE} has two static IPs, the new configuration calls out from the second one, and Bayline got only the first`,
      'The label request is larger since 07:30, and the gateway of Bayline answers 403 for a body above its limit, with the address in the text',
      'The certificate of Bayline expired at 07:30, and its gateway answers 403 to every client that does not renew its trust store',
    ],
    1,
    'A 403 that names the client IP is an allowlist, not a login. The two static IPs of the space are both valid addresses of every app in it, so a partner must have both. One was sent, and the first redeploy moved the app to the other. A key, a size or a certificate problem would name something else.',
  ),
  {
    title: 'Read the static IPs of the space',
    how: `Private spaces from the console menu, ${SPACE}, tab Network. Under Outbound Static IPs read the addresses, and compare them with the address in the log of ${CARR} and the one in the mail of Bayline.`,
    done: (s) => seen(s, `ps:${SPACE}`),
  },
  ask(
    'What to send to Bayline',
    'Which addresses do you ask Bayline to allowlist?',
    [
      'The address of the failing call, the one in the 403 body, since that is the address Bayline sees and refuses at the moment',
      'Every static IP of the private space, because an app can call out from any of them and a redeploy can switch it',
      'The CIDR block of the space, 10.110.0.0/22, which covers every replica in it whatever address it uses',
      '0.0.0.0/0, so that the allowlist never refuses a call of ours again, whatever the space does next',
    ],
    1,
    'The static IPs are the public addresses the space uses for outbound calls. The CIDR block is private and never reaches Bayline. One address works until the next redeploy. 0.0.0.0/0 would turn the allowlist off, and Bayline refuses ranges wider than /24 anyway.',
  ),
  {
    title: 'Send both addresses to Bayline',
    how: `Private spaces, ${SPACE}, Network, Outbound Static IPs: Mail these addresses. Send them to ${BAYLINE_CONTACT} and move the clock 12 minutes. Bayline answers in about ten minutes and adds the addresses to its list. The Inbox shows the answer.`,
    done: staticOk,
  },
  {
    title: 'Watch the labels go out',
    how: `Move the clock until the next run of the label push. The log of ${CARR} says Bayline answered 201 Created for the labels that waited, and the waiting count is gone.`,
    done: labelsProved,
  },
  ask(
    'Static IPs as a process',
    `The network team enabled the static IPs and told one partner about one of them. How should it have run, so that the next redeploy of any app in ${SPACE} is safe?`,
    [
      'Tell each partner the address of the app that calls it and update the partner after every redeploy, since the app is the unit that owns the call',
      'Give every partner that allowlists Brightmart the whole set of static IPs in one request, keep a register of who holds it, and test a new partner from the space before its first live call',
      'Move every app out of the private space, because the shared space keeps the same address for an app for as long as it runs',
      'Ask the partners to turn their allowlist off, so that the identity of a call is proven by the API key alone',
    ],
    1,
    'The set of static IPs belongs to the space and not to one app, so it is one fact that every partner must hold. A register of who has it, and a test call from the space for each new partner, turn a morning of 403 answers into a check before the first live call. The shared space is the one whose addresses change.',
  ),
]
