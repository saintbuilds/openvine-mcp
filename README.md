# openvine-mcp

[![Openvine MCP server](https://mcprush.com/badge/openvine-mcp/card.svg)](https://mcprush.com/to/openvine-mcp?ref=badge)

MCP server for [OPENVINE](https://openvine.vercel.app) — a registry of 1,136
verified free public APIs that need no key, checked one by one. This server
lets AI assistants search that catalog, read full API details, and list
categories through the [Model Context Protocol](https://modelcontextprotocol.io)
(spec 2026-07-28).

No auth, read-only, public data. No key or sign-up needed to use it.

## Tools

| Tool | What it does |
| --- | --- |
| `search_apis` | Search by text, filter by `category`, `cors_only`, `min_health` (0–100), `limit` (1–25). Results ordered by health score. |
| `get_api` | Full detail for one API by slug (`open-meteo-forecast`) or exact name: description, health score + breakdown, latency, last check, sample request, rate limit, commercial use, docs URL. |
| `list_categories` | All 51 categories with counts. |

Resource `openvine://stats`: catalog totals (API count, health distribution,
sample/CORS counts, latest check).

## Remote (no install)

Point your MCP client at the Streamable HTTP endpoint:

```
https://openvine-mcp.vercel.app/mcp
```

## Local (stdio)

Requires Node 20+. The package is published on npm
([openvine-mcp](https://www.npmjs.com/package/openvine-mcp)), so this works:

```bash
npx -y openvine-mcp
```

Or run from source:

```bash
git clone https://github.com/saintbuilds/openvine-mcp
cd openvine-mcp
npm install
npm run build
npm start
```

Claude Desktop config (`claude_desktop_config.json`) — remote, works today:

```json
{
  "mcpServers": {
    "openvine": {
      "url": "https://openvine-mcp.vercel.app/mcp"
    }
  }
}
```

Local stdio config (works once the npm package is published):

```json
{
  "mcpServers": {
    "openvine": {
      "command": "npx",
      "args": ["-y", "openvine-mcp"]
    }
  }
}
```

## Develop

```bash
npm install
npm run build        # rebuilds data/catalog.json from the OPENVINE dataset, then tsc
npm test             # stdio smoke test (official MCP client)
npm run test:http    # Streamable HTTP test of the Vercel adapter
npm start            # stdio server
```

The catalog data (`data/catalog.json`) is trimmed from the OPENVINE verified
dataset and regenerated on each weekly full re-check (Mondays).

## License

MIT
