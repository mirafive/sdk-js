import { afterAll, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";

import * as web from "@mirafive/web";
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

// What the provider does with the browser SDK, in order. The real client keeps calls made before
// `init` and replays them; this one records them as they come.
const calls: string[] = [];
let made = 0;
void mock.module("@mirafive/web", () => ({
  ...web,
  createMira: (options?: web.MiraOptions) => {
    made += 1;
    // Like the real one: options start it at once.
    if (options) calls.push(`init:${options.key}`);
    return {
      ...web.createNoopMira(),
      init: (settings: web.MiraOptions) => void calls.push(`init:${settings.key}`),
      track: (name: string, properties?: Record<string, unknown>) =>
        void calls.push(`track:${name}:${JSON.stringify(properties)}`),
      identify: (id: string, _traits?: unknown, settings?: web.IdentifyOptions) =>
        void calls.push(`identify:${id}:${JSON.stringify(settings?.externalIds)}`),
    };
  },
}));

const { MiraProvider, useIdentify, useTrackOnMount, useVariant } = await import("./index");

const isElement = (value: object): value is Element => "nodeType" in value;
const nothing = () => {};
// React asks whether the focused element is an iframe; here none is.
function NoFrame() {}

/** Just enough of a DOM for React to mount a tree that renders no elements. */
function container(): Element {
  const document = {
    nodeType: 9,
    addEventListener: nothing,
    removeEventListener: nothing,
    defaultView: globalThis,
  };
  const element = {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    ownerDocument: document,
    addEventListener: nothing,
    removeEventListener: nothing,
    textContent: "",
  };
  if (!isElement(element)) throw new Error("not an element");
  return element;
}

const globals = { window: globalThis, HTMLIFrameElement: NoFrame, IS_REACT_ACT_ENVIRONMENT: true };
beforeAll(() => {
  for (const [name, value] of Object.entries(globals)) Reflect.set(globalThis, name, value);
});
afterAll(() => {
  for (const name of Object.keys(globals)) Reflect.deleteProperty(globalThis, name);
});

type Events = { pricing_viewed: { plan: string } };

function Page() {
  useTrackOnMount<Events>("pricing_viewed", { plan: "pro", $non_interaction: true });
  useIdentify("user_1", { plan: "pro" }, { externalIds: { stripe_customer: "cus_1" } });
  return null;
}

function Session({ user }: { user: string | null | undefined }) {
  useIdentify(user, { plan: "pro" });
  return null;
}

describe("useIdentify", () => {
  test("tells a signed-out page from one whose session still loads", async () => {
    const said: string[] = [];
    const client = {
      ...web.createNoopMira(),
      identify: (id: string | null) => void said.push(`identify:${id}`),
      reset: () => void said.push("reset"),
    };
    const root = createRoot(container());
    const show = (user: string | null | undefined) =>
      act(async () =>
        root.render(
          <StrictMode>
            <MiraProvider client={client}>
              <Session user={user} />
            </MiraProvider>
          </StrictMode>,
        ),
      );
    // The session loads: nobody knows yet, so nothing is said.
    await show(undefined);
    expect(said).toEqual([]);
    // The page is for nobody, after a logout that loaded it: whoever was stored is signed out.
    await show(null);
    await show(null);
    expect(said).toEqual(["identify:null"]);
    await show("alice");
    await show("alice");
    expect(said.splice(0)).toEqual(["identify:null", "identify:alice"]);
    // A logout on this page, whichever way the app says it.
    await show(null);
    await show("bob");
    await show(undefined);
    expect(said).toEqual(["reset", "identify:bob", "reset"]);
    await act(async () => root.unmount());
  });
});

describe("useVariant", () => {
  test("is undefined first, then the variant, and reports it once it is on the page", async () => {
    const seen: (string | undefined)[] = [];
    const said: string[] = [];
    const client = {
      ...web.createNoopMira(),
      variant: async (experiment: string) => (experiment === "hero" ? "video" : "control"),
      exposed: (experiment: string) => void said.push(`${experiment}:${seen.at(-1)}`),
    };
    function Hero({ experiment }: { experiment: string }) {
      seen.push(useVariant(experiment));
      return null;
    }
    const root = createRoot(container());
    const show = (experiment: string) =>
      act(async () =>
        root.render(
          <MiraProvider client={client}>
            <Hero experiment={experiment} />
          </MiraProvider>,
        ),
      );
    await show("hero");
    expect(seen).toEqual([undefined, "video"]);
    expect(said).toEqual(["hero:video"]);
    // Another test in the same place never shows the first one's answer.
    seen.length = 0;
    await show("price");
    expect(seen).toEqual([undefined, "control"]);
    expect(said).toEqual(["hero:video", "price:control"]);
    await act(async () => root.unmount());
  });
});

describe("MiraProvider in the browser", () => {
  test("rendering starts nothing", () => {
    renderToString(
      <MiraProvider publicKey="mira_pk_test">
        <Page />
      </MiraProvider>,
    );
    expect(calls).toEqual([]);
  });

  test("under StrictMode the client starts once, after its children's first effects", async () => {
    const root = createRoot(container());
    await act(async () =>
      root.render(
        <StrictMode>
          <MiraProvider publicKey="mira_pk_test" debug>
            <Page />
          </MiraProvider>
        </StrictMode>,
      ),
    );
    expect(made).toBe(1);
    expect(calls).toEqual([
      `track:pricing_viewed:{"plan":"pro","$non_interaction":true}`,
      `identify:user_1:{"stripe_customer":"cus_1"}`,
      "init:mira_pk_test",
    ]);

    const warn = spyOn(console, "warn").mockImplementation(() => {});
    await act(async () =>
      root.render(
        <StrictMode>
          <MiraProvider publicKey="mira_pk_other">
            <Page />
          </MiraProvider>
        </StrictMode>,
      ),
    );
    expect(calls.filter((call) => call.startsWith("init:"))).toEqual(["init:mira_pk_test"]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("public key changed");
    warn.mockRestore();
    await act(async () => root.unmount());
  });

  test("without a key it warns once and hands out the stand-in", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const root = createRoot(container());
    await act(async () =>
      root.render(
        <StrictMode>
          <MiraProvider>
            <Page />
          </MiraProvider>
        </StrictMode>,
      ),
    );
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([
      "MIRA FIVE: no public key: pass publicKey (mira_pk_…) to <MiraProvider>. Nothing is sent.",
    ]);
    expect(made).toBe(1);
    warn.mockRestore();
    await act(async () => root.unmount());
  });
});
