/**
 * A plain fake window for tests: just enough DOM for the SDK, and a storage that records every
 * read and write, so a test can prove that T0 never touches the device.
 */
import type { Host } from "../consent/types";

export interface SentRequest {
  url: string;
  body: {
    key?: string;
    sent_at?: string;
    stream?: string;
    seq?: number;
    events: Record<string, any>[];
  };
  keepalive?: boolean;
}

export class RecordingStorage implements Storage {
  readonly data = new Map<string, string>();
  /** Reads and writes. A deletion is neither: it is always allowed, and a "no" makes one. */
  accesses = 0;
  removals = 0;
  get length() {
    this.accesses += 1;
    return this.data.size;
  }
  clear() {
    this.accesses += 1;
    this.data.clear();
  }
  getItem(key: string) {
    this.accesses += 1;
    return this.data.get(key) ?? null;
  }
  key(index: number) {
    this.accesses += 1;
    return [...this.data.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.removals += 1;
    this.data.delete(key);
  }
  setItem(key: string, value: string) {
    this.accesses += 1;
    this.data.set(key, value);
  }
}

/** A script element the page appended: one of the SDK's sibling files. */
export type FakeScript = EventTarget & {
  src: string;
  crossOrigin?: string;
  integrity?: string;
  nonce?: string;
};

export interface FakeHost {
  host: Host;
  /** Every script the SDK appended, in order. */
  scripts: FakeScript[];
  /** Answers an appended script; without it a script never loads, as on a network that blocks it. */
  serve?: (script: FakeScript) => void | Promise<void>;
  storage: RecordingStorage;
  /** How often anything read or wrote `localStorage`, `sessionStorage` or `document.cookie`. */
  storageReads: () => number;
  requests: SentRequest[];
  beacons: SentRequest[];
  /** How often the SDK asked for high-entropy client hints. */
  hintCalls: () => number;
  /** When true, `sendBeacon` refuses like a browser with a full beacon quota. */
  refuseBeacons: boolean;
  /** Status codes or whole answers the fake ingest answers with, in order; then 202. */
  responses: (number | "network" | Response)[];
  /** The body of the fake ingest's answer to a request (default: every event accepted). */
  answer?: (request: SentRequest) => unknown;
  navigate(url: string): void;
  /** The tab goes to the background or comes back. */
  visibility(state: "visible" | "hidden"): void;
  /** Dispatches an event on the document as if it had bubbled up from `target`. */
  dispatch(type: string, target: unknown, init?: Record<string, unknown>): void;
  events(): Record<string, any>[];
  /** What arrived by request and beacon, in order, each event id once: as the ingest counts it. */
  received(): Record<string, any>[];
}

/**
 * A minimal element for delegated listeners: links match `closest("a[href]…")`, other elements
 * ask their parent. `reads` lists every property the SDK touched, so a test can prove that form
 * fields are never read.
 */
export function fakeElement(
  attributes: Record<string, string>,
  parent?: { closest(selector: string): unknown },
) {
  const reads: string[] = [];
  const element = new Proxy(
    {
      getAttribute: (name: string) => attributes[name] ?? null,
      hasAttribute: (name: string) => name in attributes,
      closest: (selector: string): unknown =>
        selector.includes("[href]") && "href" in attributes
          ? element
          : (parent?.closest(selector) ?? null),
    },
    {
      get(target, property, receiver) {
        reads.push(String(property));
        return Reflect.get(target, property, receiver);
      },
    },
  );
  return { element, reads };
}

/** Like `Object.assign`, but keeps getters as getters (so storage reads stay countable). */
const extend = <T extends object, U extends object>(target: T, source: U): T & U =>
  Object.defineProperties(target, Object.getOwnPropertyDescriptors(source)) as T & U;

export function fakeHost(
  options: {
    url?: string;
    referrer?: string;
    /** The storage of an earlier page or another tab of the same site. */
    storage?: RecordingStorage;
    extra?: Record<string, unknown>;
  } = {},
): FakeHost {
  const storage = options.storage ?? new RecordingStorage();
  let reads = 0;
  const requests: SentRequest[] = [];
  const beacons: SentRequest[] = [];
  const arrived: SentRequest[] = [];
  const responses: (number | "network" | Response)[] = [];
  let hintCalls = 0;
  const scripts: FakeScript[] = [];
  const location = { href: options.url ?? "https://shop.example/landing?utm_source=news" };

  const document = extend(new EventTarget(), {
    title: "Landing",
    referrer: options.referrer ?? "https://www.google.com/",
    visibilityState: "visible",
    readyState: "complete",
    documentElement: { scrollHeight: 2880 },
    prerendering: false,
    querySelector: () => null,
    createElement: () => new EventTarget() as FakeScript,
    head: {
      append(script: FakeScript) {
        scripts.push(script);
        void fake.serve?.(script);
      },
    },
    get cookie() {
      reads += 1;
      return "";
    },
  });

  const history = {
    pushState(_state: unknown, _title: string, url?: string) {
      if (url) location.href = new URL(url, location.href).href;
    },
    replaceState(_state: unknown, _title: string, url?: string) {
      if (url) location.href = new URL(url, location.href).href;
    },
  };

  const fetch = async (url: string, init: RequestInit = {}) => {
    // Recording's requests carry no JSON (a chunk is gzip, a withdrawal has no body).
    const body = typeof init.body === "string" ? JSON.parse(init.body) : { events: [] };
    const request: SentRequest = { url, body, keepalive: init.keepalive };
    requests.push(request);
    arrived.push(request);
    const next = responses.shift() ?? 202;
    if (next === "network") throw new TypeError("Failed to fetch");
    if (next instanceof Response) return next;
    const answer = fake.answer?.(request) ?? {
      accepted: body.events.length || 1,
      duplicates: 0,
      rejected: [],
    };
    return new Response(JSON.stringify(answer), { status: next });
  };

  const host = extend(new EventTarget(), {
    location,
    document,
    history,
    screen: { width: 1440, height: 900 },
    devicePixelRatio: 2,
    scrollY: 0,
    innerWidth: 1280,
    innerHeight: 720,
    navigator: {
      language: "de-DE",
      languages: ["de-DE", "de", "en"],
      userAgentData: {
        getHighEntropyValues: async () => {
          hintCalls += 1;
          return { model: "Pixel 9", platformVersion: "15.0.0" };
        },
      },
      sendBeacon: (url: string, body: string | Blob) => {
        if (fake.refuseBeacons) return false;
        const beacon = { url, body: typeof body === "string" ? JSON.parse(body) : { events: [] } };
        beacons.push(beacon);
        arrived.push(beacon);
        return true;
      },
    },
    fetch,
    localStorage: storage,
    sessionStorage: storage,
    ...options.extra,
  }) as unknown as Host;

  const fake: FakeHost = {
    host,
    scripts,
    storage,
    storageReads: () => reads + storage.accesses,
    requests,
    beacons,
    responses,
    navigate(url) {
      host.history.pushState(null, "", url);
    },
    visibility(state) {
      Object.assign(document, { visibilityState: state });
      document.dispatchEvent(new Event("visibilitychange"));
    },
    dispatch(type, target, init = {}) {
      const event = new Event(type, { bubbles: true });
      Object.defineProperty(event, "target", { value: target });
      for (const [name, value] of Object.entries(init)) {
        Object.defineProperty(event, name, { value });
      }
      host.document.dispatchEvent(event);
    },
    refuseBeacons: false,
    hintCalls: () => hintCalls,
    events: () => requests.flatMap((request) => request.body.events),
    received: () => [
      ...new Map(
        arrived.flatMap((request) => request.body.events).map((event) => [event.event_id, event]),
      ).values(),
    ],
  };
  return fake;
}

export const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
