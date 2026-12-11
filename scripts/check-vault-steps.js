// src/lab/vault-steps.json matches the labs, and the pipeline can set every secret it names
process.argv.push('--check')
await import('./build-vault-steps.js')
