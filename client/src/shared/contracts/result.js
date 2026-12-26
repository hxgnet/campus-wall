/**
 * Stable application result contract.
 * Success: { ok: true, data, meta }
 * Failure: { ok: false, error: { code, message, retryable, details } }
 * Framework- and transport-independent.
 */
export function success(data, meta = null) {
  return Object.freeze({ ok: true, data, meta });
}

export function failure(code, message, retryable = false, details = null) {
  return Object.freeze({
    ok: false,
    error: Object.freeze({
      code: String(code || 'UNKNOWN_ERROR'),
      message: String(message || '发生未知错误'),
      retryable: Boolean(retryable),
      details,
    }),
  });
}

export function isResult(value) {
  return Boolean(value && typeof value === 'object' && typeof value.ok === 'boolean');
}
