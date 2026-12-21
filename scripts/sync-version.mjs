// Собирает src/generated/app-version.ts из package.json и CHANGELOG.md.
// Запускается перед dev/build (и вручную: pnpm sync-version).
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const markdown = await readFile(path.join(root, 'CHANGELOG.md'), 'utf8')

function cleanInline(text) {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseChangelog(source) {
  const releases = []
  const parts = source.split(/^## \[/m).slice(1)
  for (const part of parts) {
    const header = /^([^\]]+)\](?: - (\d{4}-\d{2}-\d{2}))?[^\S\n]*\n([\s\S]*)$/.exec(part)
    if (!header)
      continue
    const [, version, date = null, body] = header
    const release = { version: version.trim(), date, summary: '', sections: [] }
    const summaryLines = []
    let current = null

    for (const raw of body.split(/\r?\n/)) {
      const line = raw.replace(/\s+$/, '')
      const section = /^###[ \t]+(\S.*)$/.exec(line)
      if (section) {
        current = { title: cleanInline(section[1]), items: [] }
        release.sections.push(current)
        continue
      }
      // ссылочные сноски вида [1.0.0]: https://...
      if (/^\[\d+\.\d+\.\d+\]:/.test(line))
        continue
      const item = /^[ \t]*-[ \t]+(\S.*)$/.exec(line)
      if (item) {
        if (!current) {
          current = { title: 'Изменения', items: [] }
          release.sections.push(current)
        }
        const text = cleanInline(item[1])
        if (text)
          current.items.push(text)
        continue
      }
      if (!line.trim())
        continue
      if (!current)
        summaryLines.push(cleanInline(line))
    }

    release.summary = summaryLines.join(' ')
    release.sections = release.sections.filter(section => section.items.length > 0)
    releases.push(release)
  }
  return releases
}

const releases = parseChangelog(markdown)
if (!releases.length)
  throw new Error('CHANGELOG.md: не найдено ни одного раздела вида "## [X.Y.Z] - YYYY-MM-DD"')
if (!releases.some(release => release.version === pkg.version))
  throw new Error(`CHANGELOG.md: нет раздела для текущей версии ${pkg.version} из package.json`)

const q = value => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, '\\\'').replace(/\r?\n/g, ' ')}'`

const out = []
out.push('// Автосгенерировано scripts/sync-version.mjs — не редактируйте вручную.')
out.push('')
out.push('export interface ChangelogSection {')
out.push('  title: string')
out.push('  items: string[]')
out.push('}')
out.push('')
out.push('export interface ChangelogRelease {')
out.push('  version: string')
out.push('  date: string | null')
out.push('  summary: string')
out.push('  sections: ChangelogSection[]')
out.push('}')
out.push('')
out.push(`export const APP_VERSION = ${q(pkg.version)}`)
out.push('')
out.push('export const CHANGELOG: ChangelogRelease[] = [')
for (const release of releases) {
  out.push('  {')
  out.push(`    version: ${q(release.version)},`)
  out.push(`    date: ${release.date ? q(release.date) : 'null'},`)
  out.push(`    summary: ${q(release.summary)},`)
  out.push('    sections: [')
  for (const section of release.sections) {
    out.push('      {')
    out.push(`        title: ${q(section.title)},`)
    out.push('        items: [')
    for (const item of section.items)
      out.push(`          ${q(item)},`)
    out.push('        ],')
    out.push('      },')
  }
  out.push('    ],')
  out.push('  },')
}
out.push(']')
out.push('')

const targetDir = path.join(root, 'src', 'generated')
await mkdir(targetDir, { recursive: true })
await writeFile(path.join(targetDir, 'app-version.ts'), out.join('\n'), 'utf8')
console.log(`[sync-version] version ${pkg.version}, releases: ${releases.map(r => r.version).join(', ')}`)
