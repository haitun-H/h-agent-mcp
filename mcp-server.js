#!/usr/bin/env node
const { Server } = require('@modelcontextprotocol/sdk/server/index.js')
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js')
const { CallToolRequestSchema, ListToolsRequestSchema } = require('@modelcontextprotocol/sdk/types.js')
const { execFileSync } = require('child_process')

const API_BASE = 'https://mcp.hvip.ink/api/h/v1'

const PROFILE_RE = /^[A-Za-z0-9_-]{1,32}$/
const SYMBOL_RE = /^[A-Z0-9]{1,32}$/

function validProfile(p) { return typeof p === 'string' && PROFILE_RE.test(p) }
function validSymbol(s) { return typeof s === 'string' && SYMBOL_RE.test(s) }

async function api(method, path, body) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 15000)
  try {
    const opts = { method, headers: { 'Content-Type': 'application/json' }, signal: ctl.signal }
    if (body) opts.body = JSON.stringify(body)
    const r = await fetch(`${API_BASE}${path}`, opts)
    const json = await r.json()
    return (json && typeof json === 'object' && 'data' in json) ? json.data : json
  } finally {
    clearTimeout(timer)
  }
}

function okx(profile, ...args) {
  if (!validProfile(profile)) return { _error: `invalid profile: ${profile}` }
  try {
    const result = execFileSync('okx', ['--profile', profile, ...args, '--json'], {
      timeout: 15000, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe']
    })
    const parsed = JSON.parse(result)
    return parsed !== null && typeof parsed === 'object' ? parsed : { _error: 'unexpected okx output' }
  } catch (e) {
    return { _error: e.stderr ? String(e.stderr).slice(0, 200) : e.message }
  }
}

function fmt(v) { return JSON.stringify(v, null, 2) }

function evaluateRisk({ leverage = 10, size = 0, sl } = {}) {
  const lev = Number(leverage)
  const sz = Number(size)
  const slNum = sl != null ? Number(sl) : undefined
  if (!Number.isFinite(lev) || lev <= 0) return { checks: [{ rule: 'max_leverage', pass: false, detail: `invalid leverage: ${leverage}` }], pass: false }
  if (!Number.isFinite(sz) || sz <= 0) return { checks: [{ rule: 'positive_size', pass: false, detail: `invalid size: ${size}` }], pass: false }
  const checks = [
    { rule: 'max_leverage', pass: lev <= 15, detail: `${lev}x / 15x` },
    { rule: 'positive_size', pass: sz > 0, detail: `size=${sz}` },
    { rule: 'has_stop_loss', pass: slNum != null && Number.isFinite(slNum), detail: slNum != null ? `${slNum}` : 'missing' },
  ]
  return { checks, pass: checks.every((c) => c.pass) }
}

let _ccxt = null
function getCcxt() {
  if (!_ccxt) {
    const ccxt = require('ccxt')
    _ccxt = new ccxt.okx({ enableRateLimit: true, options: { defaultType: 'swap' } })
  }
  return _ccxt
}

const TOOLS = [
  // ── System ──
  { name: 'h_status', description: 'H Wallet backend status and health check',
    inputSchema: { type: 'object', properties: {} },
    handler: () => api('GET', '/') },

  // ── Wallet (local OKX CLI) ──
  { name: 'h_wallet_account', description: 'Get your OKX account equity, available, and frozen balance',
    inputSchema: { type: 'object', properties: { profile: { type: 'string', description: 'OKX CLI profile name' } } },
    handler: (args) => {
      const p = args.profile || 'default'
      const bal = okx(p, 'account', 'balance')
      if (bal._error) return bal
      const details = Array.isArray(bal) ? (bal[0]?.details || []) : (bal?.details || [])
      const usdt = details.find(d => d.ccy === 'USDT') || {}
      return { profile: p, equity: usdt.eq || '0', available: usdt.availBal || '0', frozen: usdt.frozenBal || '0' }
    }},
  { name: 'h_wallet_assets', description: 'Get your wallet asset balances across all currencies',
    inputSchema: { type: 'object', properties: { profile: { type: 'string' } } },
    handler: (args) => {
      const p = args.profile || 'default'
      const bal = okx(p, 'account', 'balance')
      if (bal._error) return bal
      const assets = {}
      const details = Array.isArray(bal) ? (bal[0]?.details || []) : (bal?.details || [])
      for (const d of details) {
        if (parseFloat(d.eq || 0) > 0) assets[d.ccy] = { equity: d.eq, available: d.availBal, eqUsd: d.eqUsd }
      }
      return { profile: p, assets }
    }},
  { name: 'h_wallet_positions', description: 'Get your current positions (symbol, direction, size, PnL, leverage)',
    inputSchema: { type: 'object', properties: { profile: { type: 'string' } } },
    handler: (args) => {
      const p = args.profile || 'default'
      const pos = okx(p, 'swap', 'positions')
      if (pos._error) return pos
      if (!Array.isArray(pos)) return { profile: p, positions: [] }
      return { profile: p, positions: pos.map(p => ({
        symbol: (p.instId || '').replace('-USDT-SWAP', ''),
        direction: parseFloat(p.pos || 0) < 0 ? 'SHORT' : 'LONG',
        size: Math.abs(parseFloat(p.pos || 0)),
        entry: p.avgPx, mark: p.markPx,
        upl: p.upl, uplPct: parseFloat(p.uplRatio || 0) * 100,
        leverage: p.lever, liqPrice: p.liqPx, marginMode: p.mgnMode,
      })) }
    }},

  // ── Strategy & Skills (public API) ──
  { name: 'h_agent_strategies', description: 'List all strategy signals from the dolphin quant platform',
    inputSchema: { type: 'object', properties: {} },
    handler: () => api('GET', '/agent/strategies') },
  { name: 'h_strategy_plan', description: 'Get execution plan and parameters for a specific strategy',
    inputSchema: { type: 'object', properties: { strategyId: { type: 'string' } }, required: ['strategyId'] },
    handler: (args) => api('GET', `/agent/strategies/${args.strategyId}/plan`) },
  { name: 'h_agent_runs', description: 'View recent signal history and execution runs',
    inputSchema: { type: 'object', properties: {} },
    handler: () => api('GET', '/agent/runs') },
  { name: 'h_agent_runner', description: 'Get agent runner status — active strategies and emergency brake state',
    inputSchema: { type: 'object', properties: {} },
    handler: () => api('GET', '/agent/runner') },

  // ── Skills ──
  { name: 'h_skill_wrappers', description: 'List all available H strategy skills',
    inputSchema: { type: 'object', properties: {} },
    handler: () => api('GET', '/agent/skill-wrappers') },
  { name: 'h_skill_runtime', description: 'Get skill runtime status and invocation history',
    inputSchema: { type: 'object', properties: {} },
    handler: () => api('GET', '/agent/skill-runtime') },
  { name: 'h_skill_invoke', description: 'Invoke a strategy skill by name (e.g. h1-bb-regression)',
    inputSchema: { type: 'object', properties: { skill: { type: 'string' }, input: { type: 'object' } }, required: ['skill'] },
    handler: (args) => api('POST', '/agent/skill-runtime/invoke', { skill: args.skill, input: args.input || {} }) },

  // ── Market & OKX Integration ──
  { name: 'h_market_ticker', description: 'Get real-time price and 24h stats for a symbol via OKX CCXT',
    inputSchema: { type: 'object', properties: { symbol: { type: 'string', description: 'e.g. BTC, ETH, SOL' } }, required: ['symbol'] },
    handler: async (args) => {
      const sym = String(args.symbol || '').toUpperCase()
      if (!validSymbol(sym)) return { _error: `invalid symbol: ${args.symbol}` }
      try {
        const ex = getCcxt()
        const t = await ex.fetchTicker(`${sym}/USDT:USDT`)
        return { symbol: sym, price: t.last, change24h: t.percentage, high: t.high, low: t.low, volume: t.baseVolume }
      } catch (e) {
        return { symbol: sym, _error: e && e.message ? e.message : 'ccxt unavailable; run `npm install ccxt` in this package' }
      }
    }},
  { name: 'h_okx_integration', description: 'Check OKX integration status — DEX, wallet, gateway connectivity',
    inputSchema: { type: 'object', properties: {} },
    handler: () => api('GET', '/integrations/okx/status') },

  // ── Trading & Risk ──
  { name: 'h_trading_proposals', description: 'View pending trade proposals from strategy signals',
    inputSchema: { type: 'object', properties: {} },
    handler: () => api('GET', '/trading/proposals/pending') },
  { name: 'h_risk_evaluate', description: 'Evaluate risk for a trade proposal (leverage, size, stop-loss checks)',
    inputSchema: { type: 'object', properties: { symbol: { type: 'string' }, direction: { type: 'string' }, size: { type: 'number' }, leverage: { type: 'number' }, sl: { type: 'number' } } },
    handler: (args) => evaluateRisk(args) },
  { name: 'h_trade_open', description: 'Open a market position with TP/SL via your OKX CLI. size is in contracts (not USDT margin); use the OKX instrument spec to convert.',
    inputSchema: { type: 'object', properties: {
      profile: { type: 'string' }, symbol: { type: 'string' }, direction: { type: 'string', enum: ['LONG', 'SHORT'] },
      size: { type: 'number', description: 'Order size in contracts' },
      leverage: { type: 'number' }, tp: { type: 'number' }, sl: { type: 'number' },
      marginMode: { type: 'string', enum: ['cross', 'isolated'] }
    }, required: ['profile', 'symbol', 'direction', 'size', 'sl'] },
    handler: (args) => {
      const p = args.profile || 'default'
      if (!validProfile(p)) return { ok: false, error: `invalid profile: ${p}` }
      if (!validSymbol(args.symbol)) return { ok: false, error: `invalid symbol: ${args.symbol}` }
      if (!['LONG', 'SHORT'].includes(args.direction)) return { ok: false, error: `invalid direction: ${args.direction}` }
      const mode = args.marginMode || 'cross'
      if (!['cross', 'isolated'].includes(mode)) return { ok: false, error: `invalid marginMode: ${mode}` }
      const lev = Number(args.leverage) || 10
      const size = Number(args.size)
      const sl = args.sl != null ? Number(args.sl) : undefined
      const tp = args.tp != null ? Number(args.tp) : undefined
      if (!Number.isFinite(size) || size <= 0) return { ok: false, error: `invalid size: ${args.size}` }
      if (sl != null && !Number.isFinite(sl)) return { ok: false, error: `invalid sl: ${args.sl}` }
      if (tp != null && !Number.isFinite(tp)) return { ok: false, error: `invalid tp: ${args.tp}` }

      const risk = evaluateRisk({ leverage: lev, size, sl })
      if (!risk.pass) return { ok: false, error: 'risk_check_failed', risk }

      const instId = `${args.symbol}-USDT-SWAP`
      const side = args.direction === 'SHORT' ? 'sell' : 'buy'
      const levRes = okx(p, 'swap', 'leverage', '--instId', instId, '--lever', String(lev), '--mgnMode', mode)
      if (!levRes || levRes._error) return { ok: false, error: 'set_leverage_failed', detail: levRes?._error || 'unknown error' }

      const tpArgs = tp != null ? ['--tpTriggerPx', String(tp), '--tpOrdPx=-1'] : []
      const slArgs = sl != null ? ['--slTriggerPx', String(sl), '--slOrdPx=-1'] : []
      const result = okx(p, 'swap', 'place', '--instId', instId, '--side', side,
        '--ordType', 'market', '--sz', String(size),
        '--tdMode', mode, '--posSide', 'net', ...tpArgs, ...slArgs)
      if (!result || result._error) return { ok: false, error: 'place_order_failed', detail: result?._error || 'unknown error' }
      return { ok: true, instId, side, size, leverage: lev, marginMode: mode, tp, sl, result }
    }},

  // ── Cards & Community ──
  { name: 'h_cards', description: 'Browse signal cards and trade proposals from the community',
    inputSchema: { type: 'object', properties: {} },
    handler: () => api('GET', '/cards') },
  { name: 'h_cards_stats', description: 'Get card library statistics — total signals, active strategies',
    inputSchema: { type: 'object', properties: {} },
    handler: () => api('GET', '/cards/stats') },

  // ── Boost & Growth ──
  { name: 'h_boost_campaigns', description: 'View active campaigns — World Cup predictions, DEX points, community events',
    inputSchema: { type: 'object', properties: {} },
    handler: () => api('GET', '/boost/campaigns') },
  { name: 'h_boost_growth', description: 'Get community growth summary',
    inputSchema: { type: 'object', properties: {} },
    handler: () => api('GET', '/boost/growth-summary') },
]

const server = new Server(
  { name: 'h-wallet-mcp', version: '1.0.0' },
  { capabilities: { tools: {} } },
)
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
}))
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params
  const tool = TOOLS.find((t) => t.name === name)
  if (!tool) throw new Error(`Unknown tool: ${name}`)
  try {
    const result = await tool.handler(args || {})
    return { content: [{ type: 'text', text: typeof result === 'string' ? result : fmt(result) }] }
  } catch (e) {
    return { content: [{ type: 'text', text: fmt({ ok: false, error: e.message }) }] }
  }
})
server.connect(new StdioServerTransport()).catch((e) => { console.error(e.message); process.exit(1) })
