// An app module that uses the server entry, for the bundling test.
import { mira } from "@mirafive/next/server";

mira().track({ event: "bundled" });
