// What Commit and push in Studio builds, for a project whose jar behaves according to the code in it (a production
// incident, lab/incident.js). The lab that owns the project registers how to read its files; the build then gives the
// package the jar runs, so deploying that jar in Runtime Manager is what changes the application.
const BUILDS = new Map()
export const registerBuild = (key, packageFor) => BUILDS.set(key, packageFor)
export const builtPackage = (project) => (project?.incident ? (BUILDS.get(project.incident)?.(project.files ?? {}) ?? null) : null)
