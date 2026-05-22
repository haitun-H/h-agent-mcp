# H Wallet MCP Server

AI-powered Web3 trading via Claude Code. 22 tools bridging natural language to OKX DEX, CEX, and on-chain wallet operations.

## Install

```bash
npm install -g @h-wallet/mcp-server
```

Or clone and link:

```bash
git clone https://github.com/haitun-H/h-agent-mcp.git
cd h-agent-mcp && npm install && npm link
```

## Requirements

- Node.js 18+
- Claude Code or any MCP-compatible AI agent
- (optional) OKX CLI for trading: `npm install -g @okx_ai/okx-trade-cli`
- (optional) Python 3 + ccxt for real-time prices: `pip install ccxt`

## Configure Claude Code

Add to `~/.claude/mcp.json`:

```json
{
  "mcpServers": {
    "h-wallet": {
      "command": "node",
      "args": ["/path/to/h-agent-mcp/mcp-server.js"]
    }
  }
}
```

For npm global install:

```json
{
  "mcpServers": {
    "h-wallet": {
      "command": "h-wallet-mcp"
    }
  }
}
```

## Tools

### Wallet (your own OKX account via local CLI)

| Tool | Description |
|------|-------------|
| `h_wallet_account` | Account equity, available, frozen balance |
| `h_wallet_assets` | All asset balances across currencies |
| `h_wallet_positions` | Current positions with PnL, leverage, liquidation price |

### Trading (your own OKX CLI)

| Tool | Description |
|------|-------------|
| `h_trade_open` | Open position with market order + TP/SL |
| `h_risk_evaluate` | Pre-trade risk checks (leverage, margin, stop-loss) |

### Strategy Signals (from dolphin quant platform)

| Tool | Description |
|------|-------------|
| `h_agent_strategies` | All strategy signals — H1 BB, H2 Trend, H3 Pivot, VBT Scanner |
| `h_strategy_plan` | Detailed execution plan for a strategy |
| `h_agent_runs` | Recent signal history |
| `h_agent_runner` | Strategy runner status + emergency brake |

### Market Data

| Tool | Description |
|------|-------------|
| `h_market_ticker` | Real-time price via CCXT (OKX swap) |
| `h_okx_integration` | OKX DEX/Wallet/Gateway connectivity check |

### Community

| Tool | Description |
|------|-------------|
| `h_cards` | Signal cards and trade proposals |
| `h_cards_stats` | Card library statistics |
| `h_boost_campaigns` | Active campaigns (World Cup, DEX points) |
| `h_boost_growth` | Community growth summary |

### Skills & AI

| Tool | Description |
|------|-------------|
| `h_skill_wrappers` | Available strategy skills |
| `h_skill_runtime` | Skill runtime status |
| `h_skill_invoke` | Invoke a strategy skill |
| `h_ai_conversation` | Agent conversation history (your own) |

### System

| Tool | Description |
|------|-------------|
| `h_status` | Backend health check |
| `h_trading_proposals` | Pending trade proposals |

## OKX CLI Setup (for wallet + trading)

```bash
npm install -g @okx_ai/okx-trade-cli
okx config init  # Follow prompts to add your API key
```

Your OKX API credentials stay on your machine. H Wallet MCP never sends them over the network.

## License

MIT
