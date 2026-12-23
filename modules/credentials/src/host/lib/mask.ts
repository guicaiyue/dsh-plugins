/**
 * Masked preview for a stored credential. Mirrors the DSH local credential
 * provider's rule so the Models page shows the same saved-key presentation.
 * @param {string} value - stored credential.
 * @returns {string} same-length code-point preview without the full credential.
 */
export function maskCredential(value: any) {
  const chars = Array.from(value)
  const providerEnd = chars.findIndex(char => char === '-' || char === '_') + 1
  const hidden = chars.length - providerEnd - 5 - 4
  return hidden < 8 ? '•'.repeat(chars.length)
    : `${chars.slice(0, providerEnd + 5).join('')}${'•'.repeat(hidden)}${chars.slice(-4).join('')}`
}
