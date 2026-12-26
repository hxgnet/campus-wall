/**
 * Stable Result<T> contract shared by ViewModels and application use cases.
 *
 * Success: { ok: true, data: T, error: null, meta: object }
 * Failure: { ok: false, data: null, error: { code, message, retryable, status }, meta: object }
 *
 * Keep this module independent from React, browser APIs and transport libraries.
 */
export function success(data, meta = {}) {
  return Object.freeze({
    ok: true,
    data,
    error: null,
    meta: meta && typeof meta === 'object' ? meta : {},
  });
}

export function failure(code, message, retryable = false, status = null) {
  return Object.freeze({
    ok: false,
    data: null,
    error: Object.freeze({
      code: String(code || 'UNKNOWN_ERROR'),
      message: String(message || '发生未知错误'),
      retryable: Boolean(retryable),
      status: Number.isFinite(status) ? status : null,
    }),
    meta: {},
  });
}

export function isResult(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    typeof value.ok === 'boolean' &&
    Object.prototype.hasOwnProperty.call(value, 'data') &&
    Object.prototype.hasOwnProperty.call(value, 'error')
  );
}
