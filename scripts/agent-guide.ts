/**
 * Writes every README's last section, "For AI coding assistants", from its package's
 * AGENT_GUIDE.md: the guide is the source, the README carries the same text.
 *
 *   bun scripts/agent-guide.ts     (bun run guide)
 */
import { readWorkspace } from "./workspace";

export const HEADING = "## For AI coding assistants";

/** A guide is its H1, a blank line and the body. */
export function guideBody(guide: string): string {
  const [title, blank, ...rest] = guide.split("\n");
  if (!title?.startsWith("# ") || blank !== "") {
    throw new Error("AGENT_GUIDE.md starts with its H1 and a blank line");
  }
  return rest.join("\n");
}

/** What follows the heading, to the end of the README; undefined when there is no such section. */
export function guideSection(readme: string): string | undefined {
  const start = readme.lastIndexOf(`\n${HEADING}\n\n`);
  return start < 0 ? undefined : readme.slice(start + HEADING.length + 3);
}

/** The README with its last section replaced by the body, or appended when it has none. */
export function withGuideSection(readme: string, body: string): string {
  const start = readme.lastIndexOf(`\n${HEADING}\n\n`);
  const before = (start < 0 ? readme : readme.slice(0, start)).trimEnd();
  return `${before}\n\n${HEADING}\n\n${body}`;
}

if (import.meta.main) {
  for (const { dir, manifest } of await readWorkspace()) {
    const guide = await Bun.file(`${dir}/AGENT_GUIDE.md`).text();
    const readme = await Bun.file(`${dir}/README.md`).text();
    await Bun.write(`${dir}/README.md`, withGuideSection(readme, guideBody(guide)));
    console.log(`${manifest.name}: README.md written from AGENT_GUIDE.md`);
  }
}
