// ==================================================================
// Typed API error for the Green Campus contract.
// Backend error envelope: {"error": "<code>", "detail": "<message>"}
// ==================================================================
export class ApiError extends Error {
  /**
   * @param {number} status HTTP status, or 0 for network / abort failures
   * @param {string} code machine-readable error code (e.g. "unauthorized")
   * @param {string} detail human-readable message from the API envelope
   * @param {{ payload?: unknown }} [extra]
   */
  constructor(status, code, detail, extra = {}) {
    const message = detail ? String(detail) : 'Request failed';
    super(message);
    this.name = 'ApiError';
    this.status = Number.isFinite(Number(status)) ? Number(status) : 0;
    this.statusCode = this.status;
    this.code = code ? String(code) : 'error';
    this.detail = message;
    if (extra && typeof extra === 'object' && 'payload' in extra) {
      this.payload = extra.payload;
    }
  }

  get isNetworkError() {
    return this.status === 0 && this.code === 'network_error';
  }

  get isUnauthorized() {
    return this.status === 401;
  }

  get isForbidden() {
    return this.status === 403;
  }

  get isValidationError() {
    return this.status === 422;
  }

  /** Contract-shaped envelope for renderers that expect {error, detail}. */
  toEnvelope() {
    return { error: this.code, detail: this.detail };
  }

  toJSON() {
    return { status: this.status, error: this.code, detail: this.detail };
  }
}
