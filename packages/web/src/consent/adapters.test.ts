import { describe, expect, test } from "bun:test";

import { fakeHost } from "../test/fake-host";
import { autoConsent } from "./auto";
import { borlabs } from "./borlabs";
import { ccm19 } from "./ccm19";
import { consentMode, fromDataLayer } from "./consent-mode";
import { consentmanager, fromCmpData } from "./consentmanager";
import { cookiebot } from "./cookiebot";
import { fromPurposes, fromTcData, tcf, type TcData } from "./tcf";
import type { ConsentStatus } from "./types";
import { fromV2, fromV3 } from "./usercentrics";

/** What gtag() pushes onto the dataLayer: its `arguments` object, not an array. */
function args(..._values: unknown[]) {
  // oxlint-disable-next-line prefer-rest-params -- this is exactly what gtag pushes
  return arguments;
}

const all = (from: number, to: number) =>
  Object.fromEntries(Array.from({ length: to - from + 1 }, (_, index) => [from + index, true]));

describe("TCF 2.2", () => {
  test("accept all grants both purposes", () => {
    expect(fromPurposes(all(1, 11))).toEqual({ analytics: "granted", marketing: "granted" });
  });

  test("measurement without ads purposes is analytics only", () => {
    expect(fromPurposes({ 1: true, 8: true, 9: true })).toEqual({
      analytics: "granted",
      marketing: "denied",
    });
  });

  test("measurement without storage (purpose 1) is not analytics consent", () => {
    expect(fromPurposes({ 8: true, 9: true })).toEqual({
      analytics: "denied",
      marketing: "denied",
    });
  });

  test("partial ad purposes deny marketing", () => {
    expect(fromPurposes({ 1: true, 2: true, 7: true, 9: true }).marketing).toBe("denied");
  });

  test("an open banner is unknown; GDPR not applying is granted", () => {
    expect(fromTcData({ eventStatus: "cmpuishown", gdprApplies: true })).toEqual({
      analytics: "unknown",
      marketing: "unknown",
    });
    expect(fromTcData({ gdprApplies: false })).toEqual({
      analytics: "granted",
      marketing: "granted",
    });
  });

  test("follows __tcfapi addEventListener", () => {
    let listener: ((data: TcData, success: boolean) => void) | undefined;
    const fake = fakeHost({
      extra: {
        __tcfapi: (
          command: string,
          _version: number,
          callback: (data: TcData, ok: boolean) => void,
        ) => {
          if (command === "addEventListener") listener = callback;
        },
      },
    });
    const seen: ConsentStatus[] = [];
    expect(tcf.detect(fake.host)).toBe(true);
    tcf.subscribe(fake.host, (status) => seen.push(status));
    listener?.({ eventStatus: "cmpuishown", gdprApplies: true, listenerId: 1 }, true);
    listener?.(
      {
        eventStatus: "useractioncomplete",
        gdprApplies: true,
        purpose: { consents: { 1: true, 9: true } },
      },
      true,
    );
    expect(seen).toEqual([
      { analytics: "unknown", marketing: "unknown" },
      { analytics: "granted", marketing: "denied" },
    ]);
  });
});

describe("Google Consent Mode v2", () => {
  test("defaults only (denied) are unknown, not an answer", () => {
    const layer = [
      args("consent", "default", { analytics_storage: "denied", ad_storage: "denied" }),
    ];
    expect(fromDataLayer(layer)).toEqual({ analytics: "unknown", marketing: "unknown" });
  });

  test("updates map analytics_storage and ad_storage + ad_user_data", () => {
    const layer = [
      args("consent", "default", {
        analytics_storage: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
      }),
      args("consent", "update", {
        analytics_storage: "granted",
        ad_storage: "granted",
        ad_user_data: "denied",
      }),
    ];
    expect(fromDataLayer(layer)).toEqual({ analytics: "granted", marketing: "denied" });
  });

  test("a default for some regions is unknown until an answer, whatever the order", () => {
    const german = args("consent", "default", {
      analytics_storage: "denied",
      ad_storage: "denied",
      ad_user_data: "denied",
      region: ["DE", "AT", "FR"],
    });
    const world = args("consent", "default", {
      analytics_storage: "granted",
      ad_storage: "granted",
      ad_user_data: "granted",
    });
    const unknown = { analytics: "unknown", marketing: "unknown" } as const;
    expect(fromDataLayer([german, world])).toEqual(unknown);
    expect(fromDataLayer([world, german])).toEqual(unknown);
    // Only the regions where nobody is asked: the others are not covered by it.
    expect(
      fromDataLayer([args("consent", "default", { analytics_storage: "granted", region: "US" })]),
    ).toEqual(unknown);
    const yes = args("consent", "update", { analytics_storage: "granted" });
    expect(fromDataLayer([german, world, yes])).toEqual({
      analytics: "granted",
      marketing: "unknown",
    });
    // One default for everyone is the site's own decision, as before.
    expect(fromDataLayer([world])).toEqual({ analytics: "granted", marketing: "granted" });
  });

  test("a default that comes after the answer does not take it back", () => {
    const no = args("consent", "update", { analytics_storage: "denied" });
    const world = args("consent", "default", { analytics_storage: "granted" });
    expect(fromDataLayer([no, world])?.analytics).toBe("denied");
    const yes = args("consent", "update", { analytics_storage: "granted" });
    const late = args("consent", "default", { analytics_storage: "denied" });
    expect(fromDataLayer([yes, late])?.analytics).toBe("granted");
  });

  test("no consent commands means no Consent Mode", () => {
    expect(fromDataLayer([{ event: "gtm.js" }])).toBeUndefined();
  });

  test("sees updates pushed after subscribing", () => {
    const dataLayer: unknown[] = [args("consent", "default", { analytics_storage: "denied" })];
    const fake = fakeHost({ extra: { dataLayer } });
    const seen: ConsentStatus[] = [];
    consentMode.subscribe(fake.host, (status) => seen.push(status));
    dataLayer.push(args("consent", "update", { analytics_storage: "granted" }));
    expect(seen.at(-1)?.analytics).toBe("granted");
  });
});

describe("Cookiebot", () => {
  test("waits for a response, then maps statistics and marketing", () => {
    const bot = { hasResponse: false, consent: { statistics: false, marketing: false } };
    const fake = fakeHost({ extra: { Cookiebot: bot } });
    const seen: ConsentStatus[] = [];
    cookiebot.subscribe(fake.host, (status) => seen.push(status));
    Object.assign(bot, { hasResponse: true, consent: { statistics: true, marketing: false } });
    fake.host.dispatchEvent(new Event("CookiebotOnAccept"));
    expect(seen).toEqual([
      { analytics: "unknown", marketing: "unknown" },
      { analytics: "granted", marketing: "denied" },
    ]);
  });
});

describe("Usercentrics", () => {
  test("v3: a MIRA FIVE service decides both purposes", () => {
    expect(
      fromV3({
        consent: { type: "EXPLICIT" },
        services: { abc: { name: "MIRA FIVE", consent: { given: true } } },
        categories: { marketing: { state: "ALL_DENIED" } },
      }),
    ).toEqual({ analytics: "granted", marketing: "granted" });
  });

  test("v3: implicit consent means the person has not answered", () => {
    expect(fromV3({ consent: { type: "IMPLICIT" } })).toEqual({
      analytics: "unknown",
      marketing: "unknown",
    });
  });

  test("v2: categories, analytics follows marketing without a statistics category", () => {
    expect(
      fromV2([
        { name: "GA", categorySlug: "marketing", consent: { status: true } },
        { name: "Hotjar", categorySlug: "functional", consent: { status: false } },
      ]),
    ).toEqual({ analytics: "granted", marketing: "granted" });
  });
});

describe("consentmanager", () => {
  test("no consent string yet is unknown; TCF purposes use the TCF mapping", () => {
    expect(fromCmpData({ consentstring: "" })).toEqual({
      analytics: "unknown",
      marketing: "unknown",
    });
    expect(fromCmpData({ consentstring: "CP...", purposeConsents: { 1: true, 8: true } })).toEqual({
      analytics: "granted",
      marketing: "denied",
    });
  });
});

describe("CCM19", () => {
  test("waits for an answer, then follows the MIRA FIVE embeddings", () => {
    const ccm: { consent: boolean; acceptedEmbeddings: { id: string; name: string }[] } = {
      consent: false,
      acceptedEmbeddings: [],
    };
    const fake = fakeHost({ extra: { CCM: ccm } });
    expect(ccm19.detect(fake.host)).toBe(true);
    const seen: ConsentStatus[] = [];
    const stop = ccm19.subscribe(fake.host, (status) => seen.push(status));

    Object.assign(ccm, {
      consent: true,
      acceptedEmbeddings: [
        { id: "1", name: "Google Analytics" },
        { id: "2", name: "MIRA FIVE" },
      ],
    });
    fake.host.dispatchEvent(new Event("ccm19WidgetClosed"));

    ccm.acceptedEmbeddings.push({ id: "3", name: "MIRA FIVE Marketing" });
    fake.host.dispatchEvent(new Event("ccm19WidgetClosed"));

    stop();
    ccm.acceptedEmbeddings = [];
    fake.host.dispatchEvent(new Event("ccm19WidgetClosed"));

    expect(seen).toEqual([
      { analytics: "unknown", marketing: "unknown" },
      { analytics: "granted", marketing: "denied" },
      { analytics: "granted", marketing: "granted" },
    ]);
  });

  test("other tools' embeddings decide nothing for MIRA", () => {
    const fake = fakeHost({
      extra: {
        CCM: {
          consent: true,
          acceptedEmbeddings: [
            { id: "1", name: "Google Analytics" },
            { id: "2", name: "Meta Pixel Marketing" },
          ],
        },
      },
    });
    const seen: ConsentStatus[] = [];
    ccm19.subscribe(fake.host, (status) => seen.push(status))();
    expect(seen).toEqual([{ analytics: "denied", marketing: "denied" }]);
  });

  test("the marketing embedding alone grants analytics too", () => {
    const fake = fakeHost({
      extra: {
        CCM: { consent: true, acceptedEmbeddings: [{ id: "3", name: "Mira Five marketing" }] },
      },
    });
    const seen: ConsentStatus[] = [];
    ccm19.subscribe(fake.host, (status) => seen.push(status))();
    expect(seen).toEqual([{ analytics: "granted", marketing: "granted" }]);
  });

  test("is not detected without its global or script", () => {
    expect(ccm19.detect(fakeHost().host)).toBe(false);
  });
});

function borlabsHost(groups: Record<string, boolean>, services: Record<string, boolean> = {}) {
  const consents = {
    hasConsentForServiceGroup: (id: string) => groups[id] === true,
    hasConsent: (id: string) => services[id] === true,
  };
  return fakeHost({ extra: { BorlabsCookie: { Consents: consents } } });
}

describe("Borlabs Cookie", () => {
  test("nothing granted before a save is unknown; after a save it is denied", () => {
    const groups: Record<string, boolean> = {};
    const fake = borlabsHost(groups);
    expect(borlabs.detect(fake.host)).toBe(true);
    const seen: ConsentStatus[] = [];
    const stop = borlabs.subscribe(fake.host, (status) => seen.push(status));

    fake.host.dispatchEvent(new Event("borlabs-cookie-consent-saved"));
    groups.statistics = true;
    fake.host.dispatchEvent(new Event("borlabs-cookie-consent-saved"));
    groups.marketing = true;
    fake.host.dispatchEvent(new Event("borlabs-cookie-consent-saved"));

    stop();
    groups.statistics = false;
    fake.host.dispatchEvent(new Event("borlabs-cookie-consent-saved"));

    expect(seen).toEqual([
      { analytics: "unknown", marketing: "unknown" },
      { analytics: "denied", marketing: "denied" },
      { analytics: "granted", marketing: "denied" },
      { analytics: "granted", marketing: "granted" },
    ]);
  });

  test("a stored grant from an earlier page counts before any save", () => {
    const fake = borlabsHost({ statistics: true });
    const seen: ConsentStatus[] = [];
    borlabs.subscribe(fake.host, (status) => seen.push(status))();
    expect(seen).toEqual([{ analytics: "granted", marketing: "unknown" }]);
  });

  test("a mira-five service grants analytics without the statistics group", () => {
    const fake = borlabsHost({}, { "mira-five": true });
    const seen: ConsentStatus[] = [];
    borlabs.subscribe(fake.host, (status) => seen.push(status))();
    expect(seen).toEqual([{ analytics: "granted", marketing: "unknown" }]);
  });

  test("Borlabs Cookie 2 is not detected", () => {
    const fake = fakeHost({ extra: { BorlabsCookie: { checkCookieGroupConsent: () => true } } });
    expect(borlabs.detect(fake.host)).toBe(false);
  });
});

describe("auto detection", () => {
  test("prefers a real CMP over the Consent Mode fallback", () => {
    const fake = fakeHost({
      extra: {
        dataLayer: [args("consent", "update", { analytics_storage: "denied" })],
        Cookiebot: { hasResponse: true, consent: { statistics: true, marketing: true } },
      },
    });
    const seen: string[] = [];
    const stop = autoConsent(fake.host, (_status, adapter) => seen.push(adapter));
    stop();
    expect(seen).toEqual(["cookiebot"]);
  });
});

const broken = () => {
  throw new Error("the handler broke");
};

describe("a failing consent handler never throws back into the banner", () => {
  test("Consent Mode: the page's dataLayer.push", () => {
    const dataLayer: unknown[] = [];
    const fake = fakeHost({ extra: { dataLayer } });
    consentMode.subscribe(fake.host, broken);
    expect(() =>
      dataLayer.push(args("consent", "update", { analytics_storage: "granted" })),
    ).not.toThrow();
    expect(dataLayer).toHaveLength(1);
  });

  test("TCF: the CMP's event listener", () => {
    let listener: ((data: TcData, success: boolean) => void) | undefined;
    const fake = fakeHost({
      extra: {
        __tcfapi: (command: string, _version: number, callback: typeof listener) => {
          if (command === "addEventListener") listener = callback;
        },
      },
    });
    tcf.subscribe(fake.host, broken);
    expect(() => listener?.({ gdprApplies: false }, true)).not.toThrow();
  });

  test("consentmanager: the CMP's consent event", () => {
    let handler: (() => void) | undefined;
    const fake = fakeHost({
      extra: {
        __cmp: (command: string, parameter: unknown) => {
          if (command === "getCMPData") return { gdprApplies: false };
          if (command === "addEventListener" && Array.isArray(parameter)) {
            const [, callback] = parameter;
            if (typeof callback === "function") handler = () => callback();
          }
          return undefined;
        },
      },
    });
    expect(() => consentmanager.subscribe(fake.host, broken)).not.toThrow();
    expect(() => handler?.()).not.toThrow();
  });
});
