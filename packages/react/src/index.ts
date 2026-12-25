"use client";
import {
  createMira,
  createNoopMira,
  type EventMap,
  type IdentifyOptions,
  type Mira,
  type MiraOptions,
} from "@mirafive/web";
/**
 * `@mirafive/react`: MIRA FIVE for React. One provider and a few hooks; everything else is
 * `@mirafive/web`, which follows the consent banner and captures pageviews on its own.
 *
 * ```tsx
 * <MiraProvider publicKey="mira_pk_…">
 *   <App />
 * </MiraProvider>
 *
 * const mira = useMira();
 * mira.track("signup_started", { plan: "pro" });
 * ```
 */
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";

export type {
  AutocaptureOptions,
  ConsentChoice,
  EventMap,
  IdentifyOptions,
  Mira,
  MiraOptions,
  SurveyInput,
  TrackOptions,
} from "@mirafive/web";
export { eventIdFor } from "@mirafive/web";

// oxlint-disable-next-line typescript/no-explicit-any -- a client of any event map
type AnyMira = Mira<any>;

const Context = createContext<AnyMira | undefined>(undefined);
const noop = createNoopMira();
const warned = new Set<string>();

/** Configuration mistakes are worth one line each in the console, never a crash. */
export function warnOnce(message: string): void {
  if (warned.has(message)) return;
  warned.add(message);
  console.warn(`MIRA FIVE: ${message}`);
}

let shared: { client: AnyMira; key?: string } | undefined;

// createMira() without options only sets up closures: no listeners, storage or network until
// init, and calls made before init are kept and replayed. So render may create it; init waits
// for an effect.
const sharedClient = (): AnyMira => (shared ??= { client: createMira() }).client;

function startShared(options: MiraOptions): AnyMira {
  const entry = shared ?? { client: createMira() };
  shared = entry;
  if (entry.key === undefined) {
    entry.key = options.key;
    entry.client.init(options);
  } else if (entry.key !== options.key) {
    warnOnce("the public key changed after the client was created; the first key stays");
  }
  return entry.client;
}

/**
 * The page's one client, started on first use in the browser. StrictMode, remounts and several
 * providers all get the same instance, so nothing is counted twice. Call it from an effect or an
 * event handler, not during render: it starts the client.
 */
export function sharedMira<Events extends EventMap = EventMap>(options: MiraOptions): Mira<Events>;
export function sharedMira(options: MiraOptions): AnyMira {
  return startShared(options);
}

/** `key` is reserved by React, so the provider takes the public key as `publicKey`. */
export interface MiraProviderProps extends Omit<Partial<MiraOptions>, "key"> {
  /** The project's public key (`mira_pk_…`). */
  publicKey?: string;
  /** A client you made with `createMira()`. Without it, one is made from the other props. */
  client?: AnyMira;
  children?: ReactNode;
}

/**
 * Makes the client available to `useMira()`. Rendering has no side effects: the client starts
 * in an effect, and calls made before that (by children's effects too) are kept and replayed.
 * On a server it does nothing.
 */
export function MiraProvider({
  client,
  publicKey,
  children,
  ...options
}: MiraProviderProps): ReactElement {
  const value = client ?? (publicKey && typeof window !== "undefined" ? sharedClient() : noop);
  // The options of the first render start the client; like the key, later changes do not apply.
  const first = useRef(options);
  useEffect(() => {
    if (client) return;
    if (publicKey) startShared({ ...first.current, key: publicKey });
    else warnOnce("no public key: pass publicKey (mira_pk_…) to <MiraProvider>. Nothing is sent.");
  }, [client, publicKey]);
  return createElement(Context.Provider, { value }, children);
}

/**
 * The client. On a server, or without a provider, a stand-in whose calls do nothing, so
 * components never need a guard.
 */
export function useMira<Events extends EventMap = EventMap>(): Mira<Events>;
export function useMira(): AnyMira {
  const client = useContext(Context);
  if (!client && typeof window !== "undefined") {
    warnOnce("useMira() is used outside <MiraProvider>; its calls do nothing");
  }
  return client ?? noop;
}

/**
 * Tracks one event when the component mounts, with the properties of its first render. Sent
 * once per mount, also under StrictMode. `$non_interaction: true` marks an event the person did
 * not cause (it starts no visit).
 */
export function useTrackOnMount<
  Events extends EventMap = EventMap,
  Name extends keyof Events & string = keyof Events & string,
>(name: Name, properties?: Events[Name]): void;
export function useTrackOnMount<
  Events extends EventMap = EventMap,
  Name extends keyof Events & string = keyof Events & string,
>(name: Name, properties: Events[Name] & { $non_interaction?: boolean }): void;
export function useTrackOnMount(name: string, properties?: Record<string, unknown>): void {
  const mira = useMira();
  const pending = useRef<{ name: string; properties?: Record<string, unknown> } | undefined>({
    name,
    properties,
  });
  useEffect(() => {
    if (!pending.current) return;
    mira.track(pending.current.name, pending.current.properties);
    pending.current = undefined;
  }, [mira]);
}

/**
 * Keeps MIRA FIVE in step with your auth state: identifies when a user signs in (or the id
 * changes) and resets when they sign out, so the next person on a shared device starts fresh.
 * `null` says that nobody is signed in, which also counts after a sign-out that loaded a new page;
 * `undefined` that your session is still loading. `options.externalIds` links the person's ids in
 * other systems (Stripe, RevenueCat).
 *
 * ```tsx
 * const { data: session, status } = useSession();
 * const userId = status === "loading" ? undefined : (session?.user.id ?? null);
 * useIdentify(userId, { plan: session?.user.plan }, {
 *   externalIds: { stripe_customer: session?.user.stripeId },
 * });
 * ```
 */
export function useIdentify(
  userId: string | null | undefined,
  traits?: Record<string, unknown>,
  options?: IdentifyOptions,
): void {
  const mira = useMira();
  const last = useRef<string | null | undefined>(undefined);
  const latest = useRef({ traits, options });
  // Effects run in order: the identify below always sees this render's traits and options.
  useEffect(() => {
    latest.current = { traits, options };
  });
  useEffect(() => {
    const before = last.current;
    if (userId === before) return;
    last.current = userId;
    if (userId) mira.identify(userId, latest.current.traits, latest.current.options);
    else if (before) mira.reset();
    else if (userId === null) mira.identify(null);
  }, [mira, userId]);
}

/**
 * Which variant of an A/B test this visitor sees: `undefined` while MIRA FIVE is asked (at most 0.8
 * seconds, and on a server), then `control` or the key of another variant. Use it in the component
 * that shows the difference: it reports by itself that the person sees it.
 *
 * ```tsx
 * const variant = useVariant("hero-video");
 * if (variant === undefined) return <HeroSpace />; // keeps the place, so nothing jumps
 * return variant === "video" ? <HeroVideo /> : <HeroPicture />;
 * ```
 */
export function useVariant(experiment: string): string | undefined {
  const mira = useMira();
  const [shown, setShown] = useState<{ experiment: string; variant: string }>();
  useEffect(() => {
    let here = true;
    void mira.variant(experiment).then((variant) => {
      if (here) setShown({ experiment, variant });
    });
    return () => {
      here = false;
    };
  }, [mira, experiment]);
  const variant = shown?.experiment === experiment ? shown.variant : undefined;
  useEffect(() => {
    if (variant !== undefined) mira.exposed(experiment);
  }, [mira, experiment, variant]);
  return variant;
}
