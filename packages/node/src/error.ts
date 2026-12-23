/**
 * What went wrong, for `onError`:
 * - `config`: a missing or wrong key, the client cannot send
 * - `invalid_input`: an event was not queued, or one of its details was dropped; `message` says which field
 * - `rejected`: the ingest refused single events of a batch (see `eventIds`)
 * - `unavailable`: the ingest could not be reached; the events are kept and sent again (`Mira.pending`)
 * - `dropped`: events are finally lost: the ingest refused their batch (`status`), or they were still
 *   waiting at `shutdown()`
 * - `queue_full`: the ingest was unreachable for long; the oldest events were dropped, money last
 * - `shut_down`: an event arrived after `shutdown()`
 *
 * `checkConnection` and `deletePerson` throw, with `config` (the key is missing, wrong or public:
 * do not retry), `invalid_input` (the user id is not usable: do not retry), `rate_limited` and
 * `unavailable` (the ingest or the network failed: retry later, see `MiraError.retryable`).
 */
export type MiraErrorCode =
  | "config"
  | "invalid_input"
  | "rejected"
  | "dropped"
  | "queue_full"
  | "shut_down"
  | "rate_limited"
  | "unavailable";

export class MiraError extends Error {
  override readonly name = "MiraError";
  readonly code: MiraErrorCode;
  /** The HTTP status of the answer, when there was one. */
  readonly status: number | undefined;
  /** The `event_id`s that were not delivered, or not yet (`unavailable`). */
  readonly eventIds: string[];

  constructor(
    code: MiraErrorCode,
    message: string,
    options: { status?: number; eventIds?: string[]; cause?: unknown } = {},
  ) {
    super(`MIRA FIVE: ${message}`, { cause: options.cause });
    this.code = code;
    this.status = options.status;
    this.eventIds = options.eventIds ?? [];
  }

  /**
   * Whether it may still succeed: a busy or unreachable ingest, not a wrong key or id. A call that
   * threw it can be made again later; events reported with it are sent again by the client.
   */
  get retryable(): boolean {
    return this.code === "rate_limited" || this.code === "unavailable";
  }
}
