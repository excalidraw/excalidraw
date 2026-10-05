import type { TTAError, TTAErrorCode } from "./types";

const NON_RETRYABLE: ReadonlySet<TTAErrorCode> = new Set([
  "BAD_REQUEST",
  "RATE_LIMITED",
  "CONTENT_FILTERED",
]);

export const ttaError = (
  code: TTAErrorCode,
  message: string = code,
): TTAError => ({
  code,
  message,
  retryable: !NON_RETRYABLE.has(code),
});

export const errorFromHttpStatus = (status: number, message: string) =>
  ttaError(
    status === 429
      ? "RATE_LIMITED"
      : status === 422
      ? "INVALID_OUTPUT"
      : status >= 400 && status < 500
      ? "BAD_REQUEST"
      : status >= 500
      ? "PROVIDER"
      : "UNKNOWN",
    message,
  );

/** `fetch` rejects with a TypeError on network failure */
export const errorFromException = (error: unknown) =>
  error instanceof TypeError
    ? ttaError("CONNECTION", error.message)
    : ttaError(
        "UNKNOWN",
        error instanceof Error ? error.message : String(error),
      );

/** i18n key of the user-facing copy for an error */
export const getErrorCopyKey = (
  error: TTAError,
  isOffline: boolean,
  /** the failed request searched the web */
  webSearch = false,
) => {
  if (
    isOffline &&
    (error.code === "CONNECTION" || error.code === "INTERRUPTED")
  ) {
    return "tta.errors.offline";
  }
  switch (error.code) {
    case "RATE_LIMITED":
      return "tta.errors.rateLimited";
    case "INVALID_OUTPUT":
      return "tta.errors.invalidOutput";
    case "TOKEN_LIMIT":
      return webSearch
        ? "tta.errors.tokenLimitWebSearch"
        : "tta.errors.tokenLimit";
    case "CONTENT_FILTERED":
      return "tta.errors.contentFiltered";
    case "PROVIDER":
      return "tta.errors.provider";
    case "BAD_REQUEST":
      return "tta.errors.badRequest";
    case "CONNECTION":
    case "INTERRUPTED":
      return "tta.errors.connection";
    default:
      return "tta.errors.unknown";
  }
};
