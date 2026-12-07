// The Platform Lab's Start here route names labs and groups by id: every one must still exist, once on the route.
import assert from 'node:assert/strict'
import { GROUPS, PLATFORM_LABS } from '../src/lab/platform-labs.js'
import { PIPELINE_LABS } from '../src/lab/pipeline-labs.js'
import { GUIDED_LABS } from '../src/lab/labs.js'
import { BRANCHES, nextOnPath, PATH, PATH_IDS } from '../src/pages/lab/start-path.js'

const ids = new Set([...PLATFORM_LABS, ...PIPELINE_LABS, ...GUIDED_LABS].map((l) => l.id))
const names = [...GROUPS, 'CI/CD with GitHub Actions', 'Policies and quotas', 'Deployments']

assert.deepEqual(PATH_IDS.filter((id) => !ids.has(id)), [], 'labs on the route that do not exist')
assert.equal(new Set(PATH_IDS).size, PATH_IDS.length, 'a lab is on the route twice')
const listed = [...PATH.flatMap((s) => s.more), ...BRANCHES]
assert.deepEqual(listed.filter((g) => !names.includes(g)), [], 'groups that do not exist')
assert.deepEqual(names.filter((g) => !listed.includes(g)), [], 'groups no step or branch offers')

assert.equal(nextOnPath({}), PATH_IDS[0])
assert.equal(nextOnPath({}, PATH_IDS[0]), PATH_IDS[1])
assert.equal(nextOnPath(Object.fromEntries(PATH_IDS.map((id) => [id, 1]))), null)

console.log(`Start here route: ${PATH.length} steps, ${PATH_IDS.length} labs, all groups offered.`)
