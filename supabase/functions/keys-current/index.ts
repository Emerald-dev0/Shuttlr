/**
 * Publishes the ticket-signing public keys (plan §8.4). Public endpoint:
 * clients cache these to verify QR credentials offline. Retired keys stay
 * published so in-flight offline credentials (service-day TTL) still verify.
 * Private keys never leave Edge secrets and are never served here.
 *
 * Ordering matches `issue-credential` (`created_at` descending) so `current`
 * always advertises the newest active signing key while all active & retired
 * keys remain in `keys[]`.
 */
import { selectPublishedKeys, type SigningKeyRecord } from '../_shared/crypto.ts'
import {
  errorResponse,
  handleCorsPreflight,
  jsonResponse,
} from '../_shared/errors.ts'
import { anonClient, unwrap } from '../_shared/supabase.ts'

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  try {
    const supabase = anonClient()
    const rows = unwrap<SigningKeyRecord[]>(
      await supabase
        .from('signing_keys')
        .select('kid, public_key_jwk, status, created_at')
        .order('created_at', { ascending: false }),
    )

    return jsonResponse(selectPublishedKeys(rows), 200, req)
  } catch (err) {
    return errorResponse(err, req)
  }
})
