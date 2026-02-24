# Donut Intel Radar

## 项目目标
竞品监控 + 市场情报自动化系统。每天自动抓取、分析、生成 brief。

## 技术栈
- Runtime: Bun (TypeScript)
- HTTP: fetch (内置)
- LLM: Anthropic Claude API (`@anthropic-ai/sdk`)
- Storage: SQLite (via `bun:sqlite`)
- Scheduler: node-cron
- Output: Markdown reports

## 核心功能模块

### 1. Competitor Tracker (`src/trackers/competitor.ts`)
监控竞品 GitHub 仓库的活动：
- **目标竞品**:
  - GMGN (gmgn-ai) - Solana trading terminal
  - Photon (photon-sol) - Solana trading
  - BullX (bullx-io) - Multi-chain trading
  - Axiom (axiom-xyz) - DeFi aggregator
  - Defined.fi - Token analytics
- **抓取内容**:
  - GitHub: 最近 commits, releases, stars 变化, new repos
  - Twitter/X: @mentions, engagement metrics (用 Socialdata API 或 scraping)
  - Product updates: changelog pages, blog posts
- **输出**: 每日竞品动态 diff

### 2. Market Scanner (`src/trackers/market.ts`)
Crypto 市场宏观信号：
- **数据源**:
  - DeFiLlama API: TVL 变化, protocol rankings, chain flows
  - Dune Analytics: 热门 queries (public API)
  - CoinGecko API: 市场情绪指标
  - Fear & Greed Index
- **分析维度**:
  - Solana 生态 TVL 趋势
  - DEX volume 排名变化
  - 新 protocol launches
  - 大额资金流向
- **输出**: 市场周报 with 趋势判断

### 3. CT (Crypto Twitter) Monitor (`src/trackers/ct.ts`)
KOL 观点追踪：
- **关注列表**: Top 50 crypto KOLs (手动维护 seed list)
- **话题追踪**: AI agents, Solana DeFi, trading infra, crypto UX
- **情绪分析**: Claude 对 KOL 推文做 bullish/bearish/neutral 标注
- **输出**: 每日 CT 摘要

### 4. Report Generator (`src/reports/generator.ts`)
用 Claude 将上述数据合成为：
- **Daily Brief**: 1-page 重点摘要 (5min read)
- **Weekly Strategy Memo**: 深度分析 + 建议 (15min read)
- 输出到 `reports/` 目录，Markdown 格式

## 项目结构

```
donut-intel-radar/
├── src/
│   ├── index.ts              # Entry point + scheduler
│   ├── config.ts             # API keys, target lists
│   ├── trackers/
│   │   ├── competitor.ts     # GitHub + social tracking
│   │   ├── market.ts         # DeFiLlama + CoinGecko
│   │   └── ct.ts             # Crypto Twitter KOL tracking
│   ├── analysis/
│   │   └── claude-analyst.ts # LLM analysis layer
│   ├── reports/
│   │   └── generator.ts      # Report compilation
│   ├── storage/
│   │   └── db.ts             # SQLite persistence
│   └── utils/
│       ├── fetch-retry.ts    # Retry logic for APIs
│       └── rate-limiter.ts   # API rate limiting
├── reports/                  # Generated reports output
├── data/                     # SQLite DB + cache
├── package.json
├── tsconfig.json
└── CLAUDE.md
```

## API Keys 需要
- `ANTHROPIC_API_KEY` - Claude API for analysis
- `GITHUB_TOKEN` - GitHub API (public repos, higher rate limit)
- `COINGECKO_API_KEY` - CoinGecko (free tier OK)
- 不需要付费 API，优先用免费/公开数据源

## 实现优先级
1. **先做 GitHub competitor tracker** - 数据最可靠，API 最稳定
2. **再做 Market Scanner** - DeFiLlama + CoinGecko 公开 API
3. **再做 Report Generator** - 依赖前两个模块
4. **最后做 CT Monitor** - Twitter API 限制多，可后续迭代

## 约束
- 所有 API 调用必须有 retry + rate limiting
- 数据存 SQLite，支持历史对比
- Reports 是 Markdown，可直接在 GitHub 查看
- 不依赖任何付费 SaaS (除了 Anthropic)
- Error handling 要健壮，cron job 不能因为单个 API 失败而挂掉
