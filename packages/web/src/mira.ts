/**
 * The SDK with every part at hand: what the npm entry and the tests build on. The script tag
 * (`snippet.ts`) and pixel mode (`shopify/pixel.ts`) build on `createCore` with fewer parts.
 */
import { watchNavigation } from "./autocapture";
import { watchEngagement, watchInteractions } from "./behavior";
import { defaultAdapters } from "./consent/auto";
import type { Host } from "./consent/types";
import { createCore, type EventMap, type Mira, type MiraOptions } from "./core";
import { createNoopMira } from "./noop";
import type { ExperimentsFactory } from "./experiments/control";
import type { HandoffFactory } from "./handoff/control";
import type { ReplayFactory } from "./replay/control";
import { shopifyMode } from "./shopify/mode";
import type { SignalsFactory } from "./signals/control";

export type {
  AutocaptureOptions,
  EventMap,
  IdentifyOptions,
  LocationInput,
  Mira,
  MiraOptions,
  SurveyInput,
  TrackOptions,
} from "./core";

/** Every automatic event, for an entry that has them at hand. */
export const CAPTURE = {
  engagement: watchEngagement,
  interactions: watchInteractions,
  navigation: watchNavigation,
};

/** The page's window, or nothing outside a browser (server rendering, workers). */
const isPage = (value: unknown): value is Host =>
  typeof value === "object" && value !== null && Reflect.get(value, "document") !== undefined;

/**
 * Creates an SDK instance. Pass options to start it at once, or call `init` later; calls made
 * before `init` are kept and replayed. `host` is the window, injectable for tests. Outside a
 * browser (server rendering) it is a client that does nothing.
 */
export function createMira<Events extends EventMap = EventMap>(
  options?: MiraOptions,
  host: unknown = globalThis,
  /** The time an event gets. */
  now?: () => Date,
  /** How the recorder file loads; none, and the instance never records. */
  replay?: ReplayFactory,
  /** How the signals detector loads; none, and the instance detects none. */
  signals?: SignalsFactory,
  /** How the handoff file loads; none, and the instance hands no id to booking and form tools. */
  handoff?: HandoffFactory,
  /** How the experiments file loads; none, and every visitor sees `control`. */
  experiments?: ExperimentsFactory,
): Mira<Events> {
  if (!isPage(host)) return createNoopMira<Events>();
  return createCore<Events>(options, host, {
    now,
    replay,
    signals,
    handoff,
    experiments,
    adapters: defaultAdapters,
    shopify: () => shopifyMode,
    capture: CAPTURE,
  });
}
