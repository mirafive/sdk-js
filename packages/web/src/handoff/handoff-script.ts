/**
 * The visitor id handoff as a script, built to `dist/mira-handoff.js` and served beside `mira.js`
 * as `/sdk/mira-handoff@<version>.js`. The script tag of the same release loads it (`sibling.ts`)
 * on a page that names a booking or form tool; it registers under that release's name and does
 * nothing else.
 */
import { siblingSlot } from "../sibling";
import { VERSION } from "../version";
import { createHandoff } from "./handoff";

(globalThis as Record<symbol, unknown>)[siblingSlot("handoff", VERSION)] = createHandoff;
