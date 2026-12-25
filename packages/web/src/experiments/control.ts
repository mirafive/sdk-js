/**
 * A/B tests, the part in the base script: only a loader and a deadline. The first `variant()` loads
 * the experiments file, which asks MIRA FIVE and remembers the answer (`experiments.ts`). A page
 * waits for this answer before it shows itself, so one that is late is `control`, and counts nobody.
 */
import type { Host } from "../consent/types";
import type { Store } from "../storage";

/** What a visitor sees without the test, and whenever MIRA FIVE cannot say. */
export const CONTROL = "control";
/** The longest a page waits for its variant, the file included. */
export const VARIANT_WAIT_MS = 800;

/** What the experiments file needs from the page's SDK instance. */
export interface ExperimentsEnvironment {
  host: Host;
  /** Ingest origin, without a trailing slash. */
  ingest: string;
  key: string;
  fetch: typeof fetch;
  store: Store;
  /** The consent and, only with it, the ids of now. */
  query(): {
    consent_analytics: string;
    anonymous_id: string | undefined;
    user_id: string | undefined;
  };
  track(name: string, properties: Record<string, string | number>): void;
  warn(message: string, error?: unknown): void;
}

export interface Experiments {
  /** The variant this visitor sees. Never rejects. */
  variant(key: string): Promise<string>;
  /** The visitor sees it now. Counts once per page load, and only somebody who takes part. */
  exposed(key: string): void;
}

export type CreateExperiments = (environment: ExperimentsEnvironment) => Experiments;
/** `started`: resolved by `init`, so a page may ask before it. */
export type ExperimentsFactory = (started: Promise<ExperimentsEnvironment>) => Experiments;

/** The control for a page, with the loader of its experiments file. */
export const experimentsControl =
  (load: () => Promise<CreateExperiments>): ExperimentsFactory =>
  (started) => {
    let full: Promise<Experiments> | undefined;
    const told = new Map<string, Promise<string>>();
    const late = new Set<string>();
    return {
      variant(key) {
        const known = told.get(key);
        if (known) return known;
        full ??= Promise.all([load(), started]).then(([create, environment]) =>
          create(environment),
        );
        const experiments = full;
        const answer = new Promise<string>((resolve) => {
          const timer = setTimeout(() => {
            late.add(key);
            resolve(CONTROL);
          }, VARIANT_WAIT_MS);
          void experiments
            .then((ready) => ready.variant(key))
            .catch(() => CONTROL)
            .then((variant) => {
              clearTimeout(timer);
              resolve(variant);
            });
        });
        told.set(key, answer);
        return answer;
      },
      exposed(key) {
        // After the answer: a page may report before it has one. A late answer was never shown.
        void told.get(key)?.then(() => {
          if (!late.has(key)) void full?.then((ready) => ready.exposed(key)).catch(() => {});
        });
      },
    };
  };
