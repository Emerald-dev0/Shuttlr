import { describe, expect, it } from 'vitest'
import { isExternalHostedCheckoutUrl } from './novac'

describe('isExternalHostedCheckoutUrl', () => {
  it('returns true for real HTTPS hosted checkout URLs', () => {
    expect(
      isExternalHostedCheckoutUrl('https://checkout.novacpay.ng/pay/ref_12345', 'ref_12345'),
    ).toBe(true)
    expect(
      isExternalHostedCheckoutUrl('https://pay.novac.com/checkout?token=abc'),
    ).toBe(true)
  })

  it('returns false for mock placeholder URLs and mock_ gateway references', () => {
    expect(
      isExternalHostedCheckoutUrl(
        'https://novac.example.com/checkout?reference=mock_123',
        'mock_123',
      ),
    ).toBe(false)
    expect(
      isExternalHostedCheckoutUrl('https://checkout.novacpay.ng/pay/abc', 'mock_abc'),
    ).toBe(false)
    expect(
      isExternalHostedCheckoutUrl('https://sub.example.com/checkout'),
    ).toBe(false)
  })

  it('returns false for non-HTTPS, empty, or malformed URLs', () => {
    expect(isExternalHostedCheckoutUrl('http://checkout.novacpay.ng/pay/abc')).toBe(false)
    expect(isExternalHostedCheckoutUrl('javascript:alert(1)')).toBe(false)
    expect(isExternalHostedCheckoutUrl('')).toBe(false)
    expect(isExternalHostedCheckoutUrl(undefined)).toBe(false)
    expect(isExternalHostedCheckoutUrl('not-a-url')).toBe(false)
  })
})
