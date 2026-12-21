// @ts-check
import antfu from '@antfu/eslint-config'

export default antfu({
  unocss: true,
  formatters: true,
  pnpm: true,
}, {
  files: ['server/**/*.mjs', 'scripts/**/*.mjs'],
  rules: {
    // ts/unused-imports в этом наборе правил ложно срабатывают на .mjs — используем штатное правило
    'unused-imports/no-unused-vars': 'off',
    'ts/no-unused-vars': 'off',
    'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    'no-console': 'off',
  },
})
