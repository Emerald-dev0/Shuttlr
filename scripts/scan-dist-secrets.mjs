#!/usr/bin/env node
/**
 * Dist bundle secret scanner (BACKEND_PLAN §10, §13, §14, §18 #7).
 *
 * Scans built frontend assets (default: `dist/`) and fails if any server-only
 * secret name, private key material, or service-role token leaks into the
 * client bundle. Never prints matched secret values — only file path, line
 * number, and rule name.
 *
 * Usage:
 *   node scripts/scan-dist-secrets.mjs [targetDir]
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.pdf',
  '.zip',
  '.gz',
  '.br',
])

export const SECRET_RULES = [
  {
    id: 'supabase-service-role-env',
    description: 'SUPABASE_SERVICE_ROLE identifier',
    pattern: /SUPABASE_SERVICE_ROLE/g,
  },
  {
    id: 'supabase-secret-key-prefix',
    description: 'Supabase secret key prefix (sb_secret_)',
    pattern: /sb_secret_[A-Za-z0-9_-]{8,}/g,
  },
  {
    id: 'signing-private-keys-jwk',
    description: 'SIGNING_PRIVATE_KEYS_JWK identifier',
    pattern: /SIGNING_PRIVATE_KEYS_JWK/g,
  },
  {
    id: 'novac-secret',
    description: 'NOVAC_SECRET identifier',
    pattern: /NOVAC_SECRET/g,
  },
  {
    id: 'vapid-private',
    description: 'VAPID_PRIVATE identifier',
    pattern: /VAPID_PRIVATE/g,
  },
  {
    id: 'pem-private-key',
    description: 'PEM private key header',
    pattern: /BEGIN (?:EC |RSA |OPENSSH )?PRIVATE KEY/g,
  },
  {
    id: 'jwk-private-scalar',
    description: 'Private JWK scalar field ("d": "<key>")',
    // Matches a JSON/JS string property `"d":"<base64url>=20+ chars"` (EC/RSA JWK private key).
    pattern: /"d"\s*:\s*"[A-Za-z0-9_-]{20,}"/g,
  },
]

const JWT_CANDIDATE = /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g

function decodeJwtPayload(token) {
  try {
    const payloadB64 = token.split('.')[1]
    const b64 = payloadB64.replace(/-/g, '+').replace(/_/g, '/')
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'))
  } catch {
    return null
  }
}

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walkFiles(full, out)
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase()
      if (!BINARY_EXTENSIONS.has(ext)) out.push(full)
    }
  }
  return out
}

function lineNumberAt(content, index) {
  let line = 1
  for (let i = 0; i < index; i++) {
    if (content.charCodeAt(i) === 10) line += 1
  }
  return line
}

/**
 * Scan all text files under `targetDir`.
 * Returns `{ scannedFiles, findings }` where each finding is `{ file, line, ruleId, description }`.
 */
export function scanDirectory(targetDir) {
  const absDir = path.resolve(targetDir)
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    throw new Error(`Target directory does not exist: ${targetDir}`)
  }

  const files = walkFiles(absDir)
  const findings = []

  for (const filePath of files) {
    const relPath = path.relative(absDir, filePath).replace(/\\/g, '/')
    const content = fs.readFileSync(filePath, 'utf8')

    for (const rule of SECRET_RULES) {
      rule.pattern.lastIndex = 0
      const match = rule.pattern.exec(content)
      if (match) {
        findings.push({
          file: relPath,
          line: lineNumberAt(content, match.index),
          ruleId: rule.id,
          description: rule.description,
        })
      }
    }

    JWT_CANDIDATE.lastIndex = 0
    let jwtMatch
    while ((jwtMatch = JWT_CANDIDATE.exec(content)) !== null) {
      const payload = decodeJwtPayload(jwtMatch[0])
      if (payload && payload.role === 'service_role') {
        findings.push({
          file: relPath,
          line: lineNumberAt(content, jwtMatch.index),
          ruleId: 'supabase-service-role-jwt',
          description: 'Supabase legacy service_role JWT',
        })
        break
      }
    }
  }

  return { scannedFiles: files.length, findings }
}

function main() {
  const targetDir = process.argv[2] ?? 'dist'
  try {
    const { scannedFiles, findings } = scanDirectory(targetDir)
    if (findings.length > 0) {
      console.error(
        `[scan-dist-secrets] FAIL: found ${findings.length} prohibited secret pattern(s) across ${scannedFiles} file(s) in ${targetDir}:`,
      )
      for (const f of findings) {
        console.error(`  - ${f.file}:${f.line} [${f.ruleId}] ${f.description}`)
      }
      process.exit(1)
    }
    console.log(`[scan-dist-secrets] PASS: ${scannedFiles} file(s) scanned in ${targetDir}, 0 secret patterns found.`)
    process.exit(0)
  } catch (err) {
    console.error(`[scan-dist-secrets] ERROR: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(2)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main()
}
