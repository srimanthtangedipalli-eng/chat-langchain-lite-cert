import { describe, expect, it } from "vitest";

import { mcp } from "../tools/mcp.js";

const MCP_SDK_DEFAULT_TIMEOUT_MS = 60_000;

describe("mcp", () => {
  it("bounds docs tool calls well below the MCP SDK's default timeout", () => {
    const timeout = mcp.servers.langchainDocs?.defaultToolTimeout;
    expect(timeout).toBeGreaterThan(0);
    expect(timeout).toBeLessThan(MCP_SDK_DEFAULT_TIMEOUT_MS);
  });
});
