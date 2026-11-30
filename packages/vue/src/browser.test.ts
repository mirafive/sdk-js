import { afterAll, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";

import * as web from "@mirafive/web";
import { createRenderer, defineComponent, h } from "vue";

const calls: string[] = [];
void mock.module("@mirafive/web", () => ({
  ...web,
  createMira: (options?: web.MiraOptions) => ({
    ...web.createNoopMira(),
    anonymousId: options?.key,
    track: (name: string, properties?: Record<string, unknown>) =>
      void calls.push(`track:${name}:${JSON.stringify(properties)}`),
    identify: (id: string, _traits?: unknown, settings?: web.IdentifyOptions) =>
      void calls.push(`identify:${id}:${JSON.stringify(settings?.externalIds)}`),
  }),
}));

const { createMiraPlugin, useIdentify, useMira, useTrackOnMount } = await import("./index");

interface Node {
  children: Node[];
  parent?: Node;
  text?: string;
}

/** Vue's own renderer over plain objects: real mounting and lifecycle hooks, no DOM. */
const { createApp } = createRenderer<Node, Node>({
  createElement: () => ({ children: [] }),
  createText: (text) => ({ children: [], text }),
  createComment: (text) => ({ children: [], text }),
  setText: (node, text) => void (node.text = text),
  setElementText: (node, text) => void (node.text = text),
  insert: (child, parent) => {
    child.parent = parent;
    parent.children.push(child);
  },
  remove: (child) => {
    child.parent?.children.splice(child.parent.children.indexOf(child), 1);
  },
  parentNode: (node) => node.parent ?? null,
  nextSibling: () => null,
  patchProp: () => {},
});

beforeAll(() => void Reflect.set(globalThis, "window", globalThis));
afterAll(() => void Reflect.deleteProperty(globalThis, "window"));

type Events = { pricing_viewed: { plan: string } };

/** The key of the client a freshly mounted app with this key gets. */
function keyOf(key: string) {
  let seen: string | undefined;
  const Page = defineComponent(() => {
    seen = useMira().anonymousId;
    return () => null;
  });
  createApp(Page).use(createMiraPlugin({ key })).mount({ children: [] });
  return seen;
}

describe("@mirafive/vue in the browser", () => {
  test("useTrackOnMount sends once on mount, useIdentify passes external ids", () => {
    const Page = defineComponent(() => {
      useTrackOnMount<Events>("pricing_viewed", { plan: "pro", $non_interaction: true });
      useIdentify("user_1", { plan: "pro" }, () => ({ externalIds: { stripe_customer: "cus_1" } }));
      return () => h("p", "ok");
    });
    const app = createApp(Page).use(createMiraPlugin({ key: "mira_pk_test" }));
    const root: Node = { children: [] };
    expect(calls).toEqual([]);
    app.mount(root);
    expect(calls).toEqual([
      `identify:user_1:{"stripe_customer":"cus_1"}`,
      `track:pricing_viewed:{"plan":"pro","$non_interaction":true}`,
    ]);
    app.unmount();
  });

  test("a second app with another key keeps the first client and warns once", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    expect(keyOf("mira_pk_other")).toBe("mira_pk_test");
    keyOf("mira_pk_third");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toBe(
      "[Vue warn]: MIRA FIVE: the public key changed after the client was created; the first key stays",
    );
    warn.mockRestore();
  });
});
