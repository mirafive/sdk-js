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

const { MiraProvider, useIdentify, useTrackOnMount } = await import("./index");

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
