/** Every refusal the backend can give. The code is stable; the message is written for a person. */
export type ErrorCode =
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "ALLERGEN_BLOCKED"
  | "DIET_BLOCKED"
  | "RESTAURANT_CLOSED"
  | "OUTSIDE_DELIVERY_AREA"
  | "DIFFERENT_RESTAURANT"
  | "CART_EMPTY"
  | "OVER_MAX_TOTAL"
  | "INVALID_CONFIRMATION"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CART_CHANGED"
  | "EXTRA_CONFIRMATION_REQUIRED"
  | "TOO_LATE_TO_CANCEL";

const HTTP_STATUS: Partial<Record<ErrorCode, 400 | 401 | 404 | 409 | 429>> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  NOT_FOUND: 404,
  RATE_LIMITED: 429,
};

export class TwiggyError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }

  get status() {
    return HTTP_STATUS[this.code] ?? 409;
  }

  toJSON() {
    return { error: { code: this.code, message: this.message, ...this.details } };
  }
}
