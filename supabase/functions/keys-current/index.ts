/**
 * Publishes the ticket-signing public keys (plan §8.4). Public endpoint:
 * clients cache these to verify QR credentials offline. Retired keys stay
 * published so in-flight offline credentials (service-day TTL) still verify.
 * Private keys never leave Edge secrets and are never served here.
 */
import { errorResponse, jsonResponse } from '../_shared/errors.ts'
import { anonClient, unwrap } from '../_shared/supabase.ts'

interface SigningKeyRow {
  kid: string
  public_key_jwk: unknown
  status: 'active' | 'retired'
}

Deno.serve(async () => {
  try {
    const supabase = anonClient()
    const rows = unwrap<SigningKeyRow[]>(
      await supabase
        .from('signing_keys')
        .select('kid, public_key_jwk, status')
        .order('created_at', { ascending: true }),
    )

    const keys = rows.map((row) => ({
      kid: row.kid,
      status: row.status,
      publicKeyJwk: row.public_key_jwk,
    }))
    const active = rows.find((row) => row.status === 'active')

    return jsonResponse({
      current: active
        ? {
            kid: active.kid,
            algorithm: 'ECDSA-P256',
            version: 2,
            publicKeyJwk: active.public_key_jwk,
          }
        : null,
      keys,
    })
  } catch (err) {
    return errorResponse(err)
  }
})
