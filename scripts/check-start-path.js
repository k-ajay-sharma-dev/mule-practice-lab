// The Platform Lab list names labs and groups: every lab of the core route must exist, once, and every lab group must
// be in one learning track.
import assert from 'node:assert/strict'
import { GROUPS, PLATFORM_LABS } from '../src/lab/platform-labs.js'
import { PIPELINE_LABS } from '../src/lab/pipeline-labs.js'
import { GUIDED_LABS } from '../src/lab/labs.js'
import { nextOnPath, PATH, PATH_IDS } from '../src/pages/lab/start-path.js'
import { INCIDENT_PREFIX, TRACKS, trackOf } from '../src/pages/lab/tracks.js'

const ids = new Set([...PLATFORM_LABS, ...PIPELINE_LABS, ...GUIDED_LABS].map((l) => l.id))
const names = [...GROUPS, 'CI/CD with GitHub Actions', 'Policies and quotas', 'Deployments']

assert.deepEqual(PATH_IDS.filter((id) => !ids.has(id)), [], 'labs on the route that do not exist')
assert.equal(new Set(PATH_IDS).size, PATH_IDS.length, 'a lab is on the route twice')
assert.deepEqual(PATH.filter((s) => !s.title || !s.labs.length), [], 'a route step without a title or labs')

const listed = TRACKS.flatMap((t) => t.groups)
assert.deepEqual(listed.filter((g) => !names.includes(g)), [], 'groups in a track that do not exist')
assert.deepEqual(names.filter((g) => !listed.includes(g)), [], 'groups in no track')
assert.equal(new Set(listed).size, listed.length, 'a group is in two tracks')
assert.equal(new Set(TRACKS.map((t) => t.id)).size, TRACKS.length, 'two tracks share an id')
assert.equal(trackOf(`${INCIDENT_PREFIX}SFTP`), 'incidents')

assert.equal(nextOnPath({}), PATH_IDS[0])
assert.equal(nextOnPath({}, PATH_IDS[0]), PATH_IDS[1])
assert.equal(nextOnPath(Object.fromEntries(PATH_IDS.map((id) => [id, 1]))), null)

console.log(`Core route: ${PATH.length} steps, ${PATH_IDS.length} labs. Learning tracks: ${TRACKS.length}, every group in one.`)
