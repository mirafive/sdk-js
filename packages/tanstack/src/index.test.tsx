import { describe, expect, mock, test } from "bun:test";

import * as react from "@mirafive/react";
import { renderToString } from "react-dom/server";

// What the TanStack provider hands to @mirafive/react's.
const received: react.MiraProviderProps[] = [];
void mock.module("@mirafive/react", () => ({
  ...react,
  MiraProvider: (props: react.MiraProviderProps) => {
    received.push(props);
    return null;
  },
}));

// Vite fills `import.meta.env` at build time; under Bun it is the process environment.
process.env.VITE_MIRAFIVE_KEY = "mira_pk_from_env";
const { MiraProvider } = await import("./index");

describe("MiraProvider", () => {
  test("reads VITE_MIRAFIVE_KEY, and props win over it", () => {
    renderToString(<MiraProvider />);
    renderToString(<MiraProvider publicKey="mira_pk_prop" host="https://ingest.example" />);
    expect(received.map(({ publicKey, host }) => [publicKey, host])).toEqual([
      ["mira_pk_from_env", undefined],
      ["mira_pk_prop", "https://ingest.example"],
    ]);
  });
});
