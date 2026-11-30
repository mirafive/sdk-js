import { expect, test } from "bun:test";

import { guideBody, guideSection, withGuideSection } from "./agent-guide";

const guide =
  "# @mirafive/x: guide for coding agents\n\nOne paragraph.\n\n**Rules**\n\n- A rule.\n";

test("the README's last section is replaced by the guide's body and nothing else changes", () => {
  const readme = "# x\n\n## Install\n\nText.\n\n## For AI coding assistants\n\nold body\n";
  const written = withGuideSection(readme, guideBody(guide));
  expect(written).toBe(
    "# x\n\n## Install\n\nText.\n\n## For AI coding assistants\n\nOne paragraph.\n\n**Rules**\n\n- A rule.\n",
  );
  expect(guideSection(written)).toBe(guideBody(guide));
  expect(withGuideSection(written, guideBody(guide))).toBe(written);
  expect(withGuideSection("# x\n\nText.\n", guideBody(guide))).toContain(
    "Text.\n\n## For AI coding assistants\n\nOne paragraph.",
  );
});
