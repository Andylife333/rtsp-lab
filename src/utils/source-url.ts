export interface SourceUrlParts {
  prefix: string
  secret: string
  suffix: string
}

const CREDENTIALS_RE = /^([a-z][a-z0-9+.-]*:\/\/[^:/@\s]*:)([^@\s]*)(@.*)$/i

export function parseSourceUrl(source: string): SourceUrlParts {
  const match = source.match(CREDENTIALS_RE)
  if (!match)
    return { prefix: source, secret: '', suffix: '' }
  return { prefix: match[1], secret: match[2], suffix: match[3] }
}

export function maskSourceUrl(source: string) {
  const { prefix, secret, suffix } = parseSourceUrl(source)
  if (!secret)
    return source
  return `${prefix}${'•'.repeat(Math.max(4, secret.length))}${suffix}`
}
