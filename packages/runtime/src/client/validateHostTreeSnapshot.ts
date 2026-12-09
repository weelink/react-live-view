import { Result } from 'effect';
import type { HostTreeSnapshot } from '../protocol/HostTreeSchema.js';
import { decodeHostTreeSnapshot } from '../protocol/HostTreeSchema.js';

/** Result of validating a browser bootstrap Host Tree snapshot. */
export type HostTreeSnapshotValidation =
  | {
      readonly ok: true;
      readonly value: HostTreeSnapshot;
    }
  | {
      readonly ok: false;
      readonly error: Error;
    };

/**
 * Validates an unknown value as a Host Tree snapshot.
 *
 * The Effect Schema implementation remains internal to the runtime package.
 *
 * @param input The untrusted bootstrap value.
 * @returns The validated snapshot or a validation error.
 */
export const validateHostTreeSnapshot = (input: unknown): HostTreeSnapshotValidation => {
  const decoded = decodeHostTreeSnapshot(input);

  if (Result.isFailure(decoded)) {
    return {
      ok: false,
      error: decoded.failure,
    };
  }

  return {
    ok: true,
    value: decoded.success,
  };
};
