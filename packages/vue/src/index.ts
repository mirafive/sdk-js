import {
  createMira,
  createNoopMira,
  type EventMap,
  type IdentifyOptions,
  type Mira,
  type MiraOptions,
} from "@mirafive/web";
/**
 * `@mirafive/vue`: MIRA FIVE for Vue 3.
 *
 * ```ts
 * import { createMiraPlugin } from "@mirafive/vue";
 *
 * app.use(createMiraPlugin({ key: import.meta.env.VITE_MIRAFIVE_KEY }));
 *
 * // in a component
 * const mira = useMira();
 * mira.track("signup_started", { plan: "pro" });
 * ```
 */
import {
  inject,
  nextTick,
  onMounted,
  readonly,
  ref,
  toValue,
  watch,
  type InjectionKey,
  type MaybeRefOrGetter,
  type Plugin,
  type Ref,
  warn,
} from "vue";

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

const key: InjectionKey<AnyMira> = Symbol("mirafive");
const noop = createNoopMira();
let shared: { client: AnyMira; key: string } | undefined;
const warned = new Set<string>();

// Vue's `warn` is a no-op in its production build, so the app's own build decides.
function warnInDevelopment(message: string): void {
  if (warned.has(message)) return;
  warned.add(message);
  warn(`MIRA FIVE: ${message}`);
}

declare module "vue" {
  interface ComponentCustomProperties {
    /** The MIRA FIVE client, for templates: `$mira.track('cta_clicked')`. */
    $mira: AnyMira;
  }
}

/**
 * The plugin. Pass the options (the client starts in the browser, once per page) or a client you
 * made with `createMira()`. During server rendering, components get a client that does nothing.
 */
export function createMiraPlugin(input: MiraOptions | { client: AnyMira }): Plugin {
  return {
    install(app) {
      let client: AnyMira = noop;
      if ("client" in input) client = input.client;
      else if (typeof window !== "undefined") {
        if (input.key) {
          if (shared && shared.key !== input.key) {
            warnInDevelopment(
              "the public key changed after the client was created; the first key stays",
            );
          }
          shared ??= { client: createMira(input), key: input.key };
          client = shared.client;
        } else
          console.warn(
            "MIRA FIVE: no public key: pass { key } to createMiraPlugin. Nothing is sent.",
          );
      }
      app.provide(key, client);
      app.config.globalProperties.$mira = client;
    },
  };
}

/** The client; without the plugin or on a server, a stand-in whose calls do nothing. */
export function useMira<Events extends EventMap = EventMap>(): Mira<Events>;
export function useMira(): AnyMira {
  return inject(key, noop);
}

/**
 * Tracks one event when the component is mounted, in the browser only. `$non_interaction: true`
 * marks an event the person did not cause (it starts no visit).
 *
 * ```ts
 * useTrackOnMount("pricing_viewed", { plan: "pro" });
 * ```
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
  onMounted(() => mira.track(name, properties));
}

/**
 * Keeps MIRA FIVE in step with your auth state: identifies when the user id appears or changes,
 * resets when it goes away (sign-out), so a shared device starts fresh. `null` says that nobody is
 * signed in, which also counts after a sign-out that loaded a new page; `undefined` that your
 * session is still loading. `options.externalIds` links the person's ids in other systems (Stripe,
 * RevenueCat).
 *
 * ```ts
 * useIdentify(
 *   () => (pending.value ? undefined : (session.value?.user.id ?? null)),
 *   () => ({ plan: session.value?.user.plan }),
 *   () => ({ externalIds: { stripe_customer: session.value?.user.stripeId } }),
 * );
 * ```
 */
export function useIdentify(
  userId: MaybeRefOrGetter<string | null | undefined>,
  traits?: MaybeRefOrGetter<Record<string, unknown> | undefined>,
  options?: MaybeRefOrGetter<IdentifyOptions | undefined>,
): void {
  const mira = useMira();
  watch(
    () => toValue(userId),
    (id, previous) => {
      if (id) mira.identify(id, toValue(traits), toValue(options));
      else if (previous) mira.reset();
      else if (id === null) mira.identify(null);
    },
    { immediate: true },
  );
}

/**
 * Which variant of an A/B test this visitor sees: `undefined` while MIRA FIVE is asked (at most 0.8
 * seconds, and on a server), then `control` or the key of another variant. Use it in the component
 * that shows the difference: it reports by itself that the person sees it.
 *
 * ```ts
 * const variant = useVariant("hero-video");
 * ```
 */
export function useVariant(experiment: string): Readonly<Ref<string | undefined>> {
  const mira = useMira();
  const variant = ref<string>();
  onMounted(async () => {
    variant.value = await mira.variant(experiment);
    await nextTick();
    mira.exposed(experiment);
  });
  return readonly(variant);
}
