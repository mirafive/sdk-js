import { afterAll, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";

import * as web from "@mirafive/web";
import { createRenderer, defineComponent, h, nextTick, ref } from "vue";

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

const { createMiraPlugin, useIdentify, useMira, useTrackOnMount, useVariant } =
  await import("./index");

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

test("useVariant is undefined first, then the variant, and reports it once it is on the page", async () => {
  const said: string[] = [];
  const client = {
    ...web.createNoopMira(),
    variant: async () => "video",
    exposed: (experiment: string) => void said.push(experiment),
  };
  const seen: (string | undefined)[] = [];
  const Page = defineComponent(() => {
    const variant = useVariant("hero");
    return () => {
      seen.push(variant.value);
      return h("p", variant.value);
    };
  });
  createApp(Page).use(createMiraPlugin({ client })).mount({ children: [] });
  expect(said).toEqual([]);
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(seen).toEqual([undefined, "video"]);
  expect(said).toEqual(["hero"]);
});

test("useIdentify tells a signed-out page from one whose session still loads", async () => {
  const said: string[] = [];
  const client = {
    ...web.createNoopMira(),
    identify: (id: string | null) => void said.push(`identify:${id}`),
    reset: () => void said.push("reset"),
  };
  const user = ref<string | null>();
  const Page = defineComponent(() => {
    useIdentify(user);
    return () => null;
  });
  const app = createApp(Page).use(createMiraPlugin({ client }));
  app.mount({ children: [] });
  // The session loads: nobody knows yet, so nothing is said.
  expect(said).toEqual([]);
  const say = async (next: string | null | undefined) => {
    user.value = next;
    await nextTick();
  };
  // The page is for nobody, after a logout that loaded it: whoever was stored is signed out.
  await say(null);
  expect(said).toEqual(["identify:null"]);
  await say("alice");
  // A logout on this page, whichever way the app says it.
  await say(null);
  await say("bob");
  await say(undefined);
  expect(said).toEqual(["identify:null", "identify:alice", "reset", "identify:bob", "reset"]);
  app.unmount();
});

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
