# OPENVINE MCP — installation

Search 1,272 verified free public APIs that need no key, from your AI assistant. Read-only, no auth, no API key, no account.

## Remote (recommended, nothing to install)

Add this Streamable HTTP server to the MCP settings (`cline_mcp_settings.json`):

```json
{
  "mcpServers": {
    "openvine": {
      "url": "https://openvine-mcp.vercel.app/mcp",
      "disabled": false,
      "autoApprove": ["search_apis", "get_api", "list_categories"]
    }
  }
}
```

## Local (stdio, requires Node 20+)

```json
{
  "mcpServers": {
    "openvine": {
      "command": "npx",
      "args": ["-y", "openvine-mcp"],
      "disabled": false,
      "autoApprove": ["search_apis", "get_api", "list_categories"]
    }
  }
}
```

No environment variables or API keys are required. Tools: `search_apis`, `get_api`, `list_categories`, plus the `openvine://stats` resource. Catalog: https://openvine.vercel.app
