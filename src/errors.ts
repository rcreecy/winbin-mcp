export type ErrorCode =
  | 'INVALID_INPUT' | 'UNSUPPORTED' | 'NO_MATCH' | 'AMBIGUOUS'
  | 'INCOMPLETE_IDENTITY' | 'UPSTREAM_UNAVAILABLE' | 'RATE_LIMITED'
  | 'NETWORK_FAILURE' | 'INTEGRITY_FAILURE' | 'RESOURCE_LIMIT'
  | 'INCOMPATIBLE_SCHEMA' | 'SNAPSHOT_UNAVAILABLE' | 'OFFLINE' | 'INTERNAL';

export class WinbinError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly details?: Record<string, unknown>) {
    super(message);
    this.name = 'WinbinError';
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      retryable: ['NETWORK_FAILURE', 'RATE_LIMITED', 'UPSTREAM_UNAVAILABLE'].includes(this.code),
      ...(this.details ? { details: this.details } : {}),
    };
  }
}
