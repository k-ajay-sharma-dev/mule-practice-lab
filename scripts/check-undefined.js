// Fails when the code uses a name that is not defined where it is used, such as a state variable left behind when
// a piece of a screen moved to another component. The build does not catch these: the page breaks only when it renders.
// Run: node scripts/check-undefined.js (the deploy runs it before the build).
import { ESLint } from 'eslint'
import globals from 'globals'

const eslint = new ESLint({
  // files that did not change since the last run are not read again
  cache: true,
  cacheLocation: 'node_modules/.cache/check-undefined/',
  overrideConfigFile: true,
  overrideConfig: [
    {
      files: ['**/*.{js,jsx}'],
      languageOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        parserOptions: { ecmaFeatures: { jsx: true } },
        globals: { ...globals.browser, ...globals.node },
      },
      // the source has comments for the React hooks rule; its plugin is not part of this check
      linterOptions: { reportUnusedDisableDirectives: 'off' },
      plugins: { 'react-hooks': { rules: { 'exhaustive-deps': { create: () => ({}) }, 'rules-of-hooks': { create: () => ({}) } } } },
      rules: { 'no-undef': 'error' },
    },
  ],
})

const results = await eslint.lintFiles(['src/**/*.{js,jsx}', 'scripts/**/*.js'])
const problems = results.flatMap((r) => r.messages.filter((m) => m.ruleId === 'no-undef' || m.fatal).map((m) => `${r.filePath.replace(process.cwd(), '.')}:${m.line}:${m.column}  ${m.message}`))
if (problems.length) {
  console.error(`${problems.length} undefined name${problems.length === 1 ? '' : 's'}:\n${problems.join('\n')}`)
  process.exit(1)
}
console.log(`No undefined names in ${results.length} files.`)
