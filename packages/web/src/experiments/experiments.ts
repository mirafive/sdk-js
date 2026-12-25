/**
 * A/B tests: asks MIRA FIVE which variant this visitor sees, remembers it and reports who saw it.
 * MIRA FIVE draws, so every page, tab and server gets the same answer from one rule. With analytics
 * consent the answer stays on the device: the next page shows it at once and only looks behind the
 * scenes whether it still holds. Without consent nothing is stored or read, and MIRA FIVE answers
 * from the visitor of the day, the one it counts them as anyway.
 */
import { field, isRecord } from "../field";
import { KEYS } from "../storage";
import { CONTROL, type CreateExperiments, type ExperimentsEnvironment } from "./control";

interface Shown {
  variant: string;
  /** The visitor takes part, so seeing it is reported. */
  counts: boolean;
}

/**
 * How long a page waits for its consent banner. Someone who said yes on an earlier visit is asked for
 * as themselves then; whoever has not answered yet does not wait longer than the question takes.
 */
const CONSENT_WAIT_MS = 300;
const CONSENT_LOOK_MS = 20;

const isShown = (value: unknown): value is Shown =>
  typeof field(value, "variant") === "string" && typeof field(value, "counts") === "boolean";

/** The entries of `value` that are answers. */
function answers(value: unknown): Record<string, Shown> {
  return isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).filter((entry): entry is [string, Shown] => isShown(entry[1])),
      )
    : {};
}

/** `?mira_variant=hero-video:video` shows a variant to whoever checks it, and counts nobody. */
function forced(href: string, key: string): string | undefined {
  const all = new URL(href).searchParams.getAll("mira_variant");
  return all.find((value) => value.startsWith(`${key}:`))?.slice(key.length + 1) || undefined;
}

export const createExperiments: CreateExperiments = (environment) => {
  const { host, store } = environment;
  const shown = new Map<string, Shown>();
  const reported = new Set<string>();
  let asking: { keys: Set<string>; answer: Promise<Record<string, Shown>> } | undefined;

  const kept = (): Record<string, Shown> => {
    try {
      return answers(JSON.parse(store.get(KEYS.variants) ?? "{}"));
    } catch {
      return {};
    }
  };

  async function banner() {
    for (let waited = 0; waited < CONSENT_WAIT_MS; waited += CONSENT_LOOK_MS) {
      if (environment.query().consent_analytics !== "unknown") return;
      // oxlint-disable-next-line no-await-in-loop -- waiting is the point
      await new Promise((resolve) => setTimeout(resolve, CONSENT_LOOK_MS));
    }
  }

  /** One question for every test the page asks for at the same moment. */
  function ask(key: string): Promise<Record<string, Shown>> {
    if (!asking) {
      const keys = new Set<string>();
      asking = {
        keys,
        answer: Promise.resolve().then(() => {
          asking = undefined;
          return question(environment, [...keys], kept());
        }),
      };
      void asking.answer.then((given) => {
        const next = { ...kept(), ...given };
        if (Object.keys(given).length) store.set(KEYS.variants, JSON.stringify(next));
      });
    }
    asking.keys.add(key);
    return asking.answer;
  }

  return {
    async variant(key) {
      const preview = forced(host.location.href, key);
      if (preview) return preview;
      await banner();
      const held = kept()[key];
      // What this device was shown before holds for this page, whatever the answer now is.
      const next = ask(key);
      const answer = held ?? (await next)[key];
      if (!answer) return CONTROL;
      shown.set(key, answer);
      return answer.variant;
    },
    exposed(key) {
      const seen = shown.get(key);
      if (!seen?.counts || reported.has(key)) return;
      reported.add(key);
      environment.track("$exposure", { experiment: key, variant: seen.variant });
    },
  };
};

/** The body goes as plain text, like a beacon: a page that waits should not wait for a preflight too. */
async function question(
  environment: ExperimentsEnvironment,
  experiments: string[],
  before: Record<string, Shown>,
): Promise<Record<string, Shown>> {
  try {
    const { ingest, key } = environment;
    const { anonymous_id, user_id } = environment.query();
    const held = Object.fromEntries(
      experiments.flatMap((name) => {
        const shown = before[name];
        return shown?.counts ? [[name, shown.variant]] : [];
      }),
    );
    const response = await environment.fetch(`${ingest}/v1/experiments`, {
      method: "POST",
      body: JSON.stringify({ key, experiments, anonymous_id, user_id, held }),
      credentials: "omit",
    });
    if (response.ok) return answers(field(await response.json(), "experiments"));
    environment.warn(`no variant: the ingest answered ${response.status}`);
  } catch (error) {
    environment.warn("no variant: the ingest did not answer", error);
  }
  return {};
}
