/**
 * Self-check tests for `scripts/scan-dist-secrets.mjs`.
 * Plants synthetic patterns strictly inside an OS temp directory (never inside
 * the repository tree) and invokes the CLI script to verify exit codes, rule
 * detection, and that matched secret values are never printed in output.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const SCRIPT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../scripts/scan-dist-secrets.mjs',
)

const tempDirs: string[] = []

function makeTempDist(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shuttlr-dist-scan-'))
  tempDirs.push(dir)
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, content, 'utf8')
  }
  return dir
}

function runScanner(targetDir: string) {
  return spawnSync(process.execPath, [SCRIPT_PATH, targetDir], { encoding: 'utf8' })
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('scripts/scan-dist-secrets.mjs', () => {
  it('exits 0 on a clean bundle containing only public Supabase config', () => {
    const dir = makeTempDist({
      'index.html': '<!doctype html><html><body>Shuttlr</body></html>',
      'assets/index.js':
        'const url="https://placeholder-ci.supabase.co";const key="sb_publishable_demo_public_only";const obj={"d":"short"};',
    })
    const res = runScanner(dir)
    expect(res.status).toBe(0)
    expect(res.stdout).toContain('PASS')
  })

  it('exits 1 and reports rule IDs (without printing secret values) on planted secret patterns', () => {
    const fakeHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
    const fakePayload = Buffer.from(JSON.stringify({ role: 'service_role', iss: 'test' })).toString('base64url')
    const fakeJwt = `${fakeHeader}.${fakePayload}.synthetic_signature_123456`
    const fakeJwkD = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
    const fakeSbSecret = 'sb_secret_synthetic123456'

    const dir = makeTempDist({
      'assets/leak1.js': 'const a = "SUPABASE_SERVICE_ROLE"; const b = "SIGNING_PRIVATE_KEYS_JWK";',
      'assets/leak2.js': 'const c = "NOVAC_SECRET"; const d = "VAPID_PRIVATE";',
      'assets/leak3.js': 'const pem = "-----BEGIN PRIVATE KEY-----\\nabc";',
      'assets/leak4.js': `const jwk = {"kty":"EC","crv":"P-256","d":"${fakeJwkD}"};`,
      'assets/leak5.js': `const tok = "${fakeJwt}"; const sb = "${fakeSbSecret}";`,
    })

    const res = runScanner(dir)
    expect(res.status).toBe(1)
    expect(res.stderr).toContain('supabase-service-role-env')
    expect(res.stderr).toContain('signing-private-keys-jwk')
    expect(res.stderr).toContain('novac-secret')
    expect(res.stderr).toContain('vapid-private')
    expect(res.stderr).toContain('pem-private-key')
    expect(res.stderr).toContain('jwk-private-scalar')
    expect(res.stderr).toContain('supabase-service-role-jwt')
    expect(res.stderr).toContain('supabase-secret-key-prefix')
    // Must never echo actual secret values to logs
    expect(res.stderr).not.toContain(fakeJwkD)
    expect(res.stderr).not.toContain(fakeJwt)
    expect(res.stderr).not.toContain(fakeSbSecret)
  })

  it('exits 2 when the target directory does not exist', () => {
    const res = runScanner(path.join(os.tmpdir(), 'shuttlr-nonexistent-dist-dir'))
    expect(res.status).toBe(2)
    expect(res.stderr).toContain('ERROR')
  })
})
