import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { mcp } from "../tools/mcp.js";

const instructions = readFileSync(new URL("../instructions.md", import.meta.url), "utf8");

// managed-deepagents prefixes each MCP tool with its server key unless the config turns it off.
function registeredToolNames() {
  const prefixed = mcp.prefixToolNameWithServerName ?? true;
  return Object.entries(mcp.servers).flatMap(([server, { includeTools = [] }]) =>
    includeTools.map((tool) => (prefixed ? `${server}_${tool}` : tool)),
  );
}

describe("docs MCP tools", () => {
  it("are named in the instructions exactly as the agent registers them", () => {
    const names = registeredToolNames();
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(instructions).toContain(`\`${name}\``);
  });
});
