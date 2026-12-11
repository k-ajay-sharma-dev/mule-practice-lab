// src/lab/app-code.json (the code Studio shows for the running apps) is the one the labs give now.
process.argv.push('--check')
await import('./build-app-code.js')
