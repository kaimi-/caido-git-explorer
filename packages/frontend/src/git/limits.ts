/**
 * Frontend resource limits and the error raised when one is hit. Treated as
 * untrusted-input defenses (spec §9): object sizes and decompression output are
 * bounded so a malicious repository cannot exhaust memory.
 */
export class ResourceLimitError extends Error {
  readonly code = "RESOURCE_LIMIT";
  constructor(message: string) {
    super(message);
    this.name = "ResourceLimitError";
  }
}

/** Error for an undecodable / corrupt compressed stream. */
export class DecodeError extends Error {
  readonly code = "DECODE";
  constructor(message: string) {
    super(message);
    this.name = "DecodeError";
  }
}

/** Largest inflated object we will hold (bytes). */
export const MAX_OBJECT_BYTES = 100 * 1024 * 1024;
