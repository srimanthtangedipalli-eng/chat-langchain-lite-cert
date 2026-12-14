import { defineMcp } from "managed-deepagents";

export const mcp = defineMcp({
  servers: {
    langchainDocs: {
      transport: "http",
      url: "https://docs.langchain.com/mcp",
      // The server also offers submit_feedback, which writes to the docs team. Keep it read-only.
      includeTools: ["search_docs_by_lang_chain", "query_docs_filesystem_docs_by_lang_chain"],
      // Healthy searches finish in 1-2 s; without this, the MCP SDK waits 60 s on a stalled one.
      defaultToolTimeout: 15_000,
    },
  },
});
