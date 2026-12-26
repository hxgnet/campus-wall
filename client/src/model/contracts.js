/**
 * Application boundary contracts.
 *
 * Keep this module framework- and platform-independent.
 * ViewModels and use cases may depend on these contracts; Views must not.
 *
 * @typedef {Object} AppError
 * @property {string} code Stable machine-readable error code.
 * @property {string} message Safe user-facing message.
 * @property {number|null} status HTTP status when available.
 * @property {boolean} retryable Whether retrying may succeed.
 *
 * @template T
 * @typedef {Object} Result
 * @property {boolean} ok
 * @property {T|null} data
 * @property {AppError|null} error
 * @property {Object} meta
 */

/** @type {string} */
export const CONTRACT_VERSION = '1.0.0';

/**
 * @template T
 * @param {T} data
 * @param {Object} [meta]
 * @returns {Result<T>}
 */
export function success(data, meta = {}) {
  return { ok: true, data, error: null, meta };
}

/**
 * @param {unknown} cause
 * @param {Object} [meta]
 * @returns {Result<never>}
 */
export function failure(cause, meta = {}) {
  return {
    ok: false,
    data: null,
    error: normalizeAppError(cause),
    meta,
  };
}

/**
 * Converts transport/runtime errors to a stable application error contract.
 * It deliberately does not clear credentials or mutate session state.
 *
 * @param {unknown} cause
 * @returns {AppError}
 */
export function normalizeAppError(cause) {
  const error = cause instanceof Error ? cause : new Error(String(cause || '未知错误'));
  const status = Number.isFinite(Number(error.status)) ? Number(error.status) : null;
  const code = typeof error.code === 'string' && error.code
    ? error.code
    : status ? 'HTTP_' + status : error.name || 'UNKNOWN_ERROR';

  return {
    code,
    message: error.message || '操作失败，请稍后重试',
    status,
    retryable: status === 0 || status === 408 || status === 429 || (status !== null && status >= 500),
  };
}

/**
 * Adapts a legacy promise-based service to the Result contract.
 * New ViewModels should depend on use cases/repository ports, not call this
 * helper from Views. Existing legacy APIs remain unchanged during migration.
 *
 * @template T
 * @param {() => Promise<T>|T} operation
 * @param {Object} [meta]
 * @returns {Promise<Result<T>>}
 */
export async function runAsResult(operation, meta = {}) {
  try {
    return success(await operation(), meta);
  } catch (error) {
    return failure(error, meta);
  }
}
