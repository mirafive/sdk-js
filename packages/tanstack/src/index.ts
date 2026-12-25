"use client";
/**
 * `@mirafive/tanstack`: MIRA FIVE for TanStack Start and TanStack Router apps.
 *
 * ```tsx
 * // src/routes/__root.tsx
 * import { MiraProvider } from "@mirafive/tanstack";
 *
 * <MiraProvider>
 *   <Outlet />
 * </MiraProvider> // reads VITE_MIRAFIVE_KEY
 * ```
 *
 * Route changes are captured as pageviews on their own. Server functions and request handlers
 * get a server client from `miraMiddleware()` in `@mirafive/tanstack/start`.
 */
import { MiraProvider as ReactProvider, type MiraProviderProps } from "@mirafive/react";
import { createElement, type ReactElement } from "react";

export {
  eventIdFor,
  useIdentify,
  useMira,
  useTrackOnMount,
  useVariant,
  type EventMap,
  type IdentifyOptions,
  type Mira,
  type MiraOptions,
  type MiraProviderProps,
} from "@mirafive/react";

// Vite puts `VITE_` variables on `import.meta.env`; other runtimes may have no `env` there.
const env: Partial<Record<string, string>> | undefined = import.meta.env;

/**
 * The browser client for the whole app. Defaults come from Vite's environment:
 * `VITE_MIRAFIVE_KEY` (the project's public key) and `VITE_MIRAFIVE_HOST` (optional, the ingest
 * origin).
 */
export function MiraProvider({ publicKey, host, ...props }: MiraProviderProps): ReactElement {
  return createElement(ReactProvider, {
    ...props,
    publicKey: publicKey ?? env?.VITE_MIRAFIVE_KEY,
    host: host ?? (env?.VITE_MIRAFIVE_HOST || undefined),
  });
}
