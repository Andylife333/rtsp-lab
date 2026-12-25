// @ts-check
import antfu from '@antfu/eslint-config'

export default antfu({
  unocss: true,
  formatters: true,
  pnpm: true,
  ignores: ['src/generated/**', 'python-dvr/**'],
}, {
  files: ['server/**/*.mjs', 'scripts/**/*.mjs'],
  rules: {
    // ts/unused-imports from this config set falsely trigger on .mjs — use the built-in rule instead
    'unused-imports/no-unused-vars': 'off',
    'ts/no-unused-vars': 'off',
    'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    'no-console': 'off',
  },
})
