export const GROVE_ERROR_CODES = {
  INVALID_ENTITY_ID: "INVALID_ENTITY_ID",
  INVALID_PATH: "INVALID_PATH",
  PATH_ESCAPE: "PATH_ESCAPE",
  PATH_COLLISION: "PATH_COLLISION",
  INVALID_ARTICLE_LAYOUT: "INVALID_ARTICLE_LAYOUT",
  INVALID_COORDINATE: "INVALID_COORDINATE",
  SURROGATE_SPLIT: "SURROGATE_SPLIT",
  INDIVISIBLE_BLOCK_OFFSET: "INDIVISIBLE_BLOCK_OFFSET",
  INVALID_HIGHLIGHT_COLOR: "INVALID_HIGHLIGHT_COLOR",
  INVALID_ANCHOR: "INVALID_ANCHOR",
  UNSUPPORTED_TEXT_VERSION: "UNSUPPORTED_TEXT_VERSION",
  INVALID_VERSION_INPUT: "INVALID_VERSION_INPUT",
  INVALID_CONFIG: "INVALID_CONFIG",
  INVALID_FRONTMATTER: "INVALID_FRONTMATTER",
  DUPLICATE_ARTICLE_ID: "DUPLICATE_ARTICLE_ID",
  BROKEN_LINK: "BROKEN_LINK",
  MISSING_ASSET: "MISSING_ASSET",
  INVALID_TRANSLATION_GROUP: "INVALID_TRANSLATION_GROUP",
  INVALID_SCOPE: "INVALID_SCOPE",
  UNSAFE_CONTENT: "UNSAFE_CONTENT",
  UNSAFE_TARGET_DIR: "UNSAFE_TARGET_DIR",
  READING_LIMIT_EXCEEDED: "READING_LIMIT_EXCEEDED",
  INVALID_EXCEPTION: "INVALID_EXCEPTION",
  AMBIGUOUS_COMPLEX_FIGURE: "AMBIGUOUS_COMPLEX_FIGURE",
  INVALID_MERMAID: "INVALID_MERMAID",
  INVALID_MATH: "INVALID_MATH",
  MISSING_CHANGE_EVENT: "MISSING_CHANGE_EVENT",
  INVALID_RELATION: "INVALID_RELATION",
  INVALID_BINDING: "INVALID_BINDING",
  BINDING_REVOKED: "BINDING_REVOKED",
  PORT_IN_USE: "PORT_IN_USE",
  UNAUTHORIZED_ORIGIN: "UNAUTHORIZED_ORIGIN",
  NOT_FOUND: "NOT_FOUND",
  REVISION_CONFLICT: "REVISION_CONFLICT",
  OPERATION_CONFLICT: "OPERATION_CONFLICT",
  LOCK_TIMEOUT: "LOCK_TIMEOUT",
  INVALID_NOTE: "INVALID_NOTE",
  PERSISTENCE_ERROR: "PERSISTENCE_ERROR",
  FORBIDDEN: "FORBIDDEN",
  GRANT_INVALIDATED: "GRANT_INVALIDATED",
  OPERATION_PARKED: "OPERATION_PARKED",
  UNCERTAIN_STATE: "UNCERTAIN_STATE",
  APPROVAL_REQUIRED: "APPROVAL_REQUIRED",
  APPROVAL_INVALID: "APPROVAL_INVALID",
  SCOPE_LEAKAGE: "SCOPE_LEAKAGE",
  INVALID_VARIANT: "INVALID_VARIANT",
} as const;

export type GroveErrorCode =
  (typeof GROVE_ERROR_CODES)[keyof typeof GROVE_ERROR_CODES];

export interface GroveErrorOptions {
  readonly field?: string;
  readonly cause?: unknown;
}

export interface GroveErrorJson {
  readonly name: "GroveError";
  readonly code: GroveErrorCode;
  readonly message: string;
  readonly field?: string;
}

/**
 * Contract error emitted by core modules. Callers must pass only safe,
 * actionable messages free of raw article bodies, private notes, or
 * absolute machine paths.
 */
export class GroveError extends Error {
  readonly code: GroveErrorCode;
  readonly field: string | undefined;

  constructor(
    code: GroveErrorCode,
    message: string,
    options?: GroveErrorOptions,
  ) {
    super(
      message,
      options && "cause" in options ? { cause: options.cause } : undefined,
    );
    this.name = "GroveError";
    this.code = code;
    this.field = options?.field;
  }

  toJSON(): GroveErrorJson {
    if (this.field !== undefined) {
      return {
        name: "GroveError",
        code: this.code,
        message: this.message,
        field: this.field,
      };
    }
    return {
      name: "GroveError",
      code: this.code,
      message: this.message,
    };
  }
}

export function isGroveError(value: unknown): value is GroveError {
  return value instanceof GroveError;
}
