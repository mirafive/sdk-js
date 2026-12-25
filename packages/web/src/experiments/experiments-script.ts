/**
 * A/B tests as a script, built to `dist/mira-experiments.js` and served beside `mira.js` as
 * `/sdk/mira-experiments@<version>.js`. The script tag of the same release loads it (`sibling.ts`)
 * the first time a page asks for a variant; it registers under that release's name and does nothing
 * else.
 */
import { siblingSlot } from "../sibling";
import { VERSION } from "../version";
import { createExperiments } from "./experiments";

(globalThis as Record<symbol, unknown>)[siblingSlot("experiments", VERSION)] = createExperiments;
