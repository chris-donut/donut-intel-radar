import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";
import type { CompetitorReport } from "../trackers/competitor.js";
import type { MarketReport } from "../trackers/market.js";
import type { CTSummary } from "../trackers/ct.js";

let client: Anthropic | null = null;

function getClient(): Anthropic {
  if (!client) {
    if (!config.anthropic.apiKey) {
      throw new Error("ANTHROPIC_API_KEY is required for analysis");
    }
    client = new Anthropic({ apiKey: config.anthropic.apiKey });
  }
  return client;
}

async function callClaude(systemPrompt: string, userPrompt: string): Promise<string> {
  const resp = await getClient().messages.create({
    model: "claude-sonnet-4-5-20250929",
    max_tokens: 4096,
    system: systemPrompt,
    messages: [{ role: "user", content: userPrompt }],
  });

  const textBlock = resp.content.find((block) => block.type === "text");
  return textBlock?.text ?? "";
}

// --- Competitor Analysis ---

export async function analyzeCompetitorReport(report: CompetitorReport): Promise<string> {
  const system = `You are a competitive intelligence analyst for a crypto/DeFi company called Donut.
Your job is to analyze GitHub activity from competitors and identify strategic insights.
Write in concise, actionable language. Focus on what matters for product strategy.
Output in Markdown format.`;

  const competitorSummaries = report.competitors
    .map((c) => {
      const repoList = c.repos
        .filter((r) => r.recentCommits > 0 || r.stars > 10)
        .map(
          (r) =>
            `  - ${r.repo}: ${r.stars} stars (${r.starsDelta >= 0 ? "+" : ""}${r.starsDelta}), ${r.recentCommits} commits this week`,
        )
        .join("\n");

      const recentCommitList = c.commits
        .slice(0, 10)
        .map((commit) => `  - [${commit.repo}] ${commit.message} (${commit.author})`)
        .join("\n");

      const releaseList = c.releases
        .slice(0, 5)
        .map((r) => `  - ${r.repo} ${r.tag}: ${r.name ?? ""}`)
        .join("\n");

      return `### ${c.name} (${c.org})
Total stars: ${c.totalStars} (${c.totalStarsDelta >= 0 ? "+" : ""}${c.totalStarsDelta})
Active repos: ${c.activeRepos}/${c.totalRepos}
Commits (7d): ${c.recentCommitsCount}
Releases (30d): ${c.recentReleasesCount}

**Notable repos:**
${repoList || "  (no notable activity)"}

**Recent commits:**
${recentCommitList || "  (none)"}

**Recent releases:**
${releaseList || "  (none)"}`;
    })
    .join("\n\n");

  const user = `Here is the latest GitHub activity scan for our competitors (date: ${report.date}):

${competitorSummaries}

Please provide:
1. **Key Highlights**: What stands out? Any competitor making big moves?
2. **Development Activity**: Who's shipping fastest? What areas are they investing in?
3. **New Repos/Projects**: Any new repositories that signal new product directions?
4. **Strategic Implications**: What should Donut watch closely or respond to?
5. **Trending**: Any patterns across competitors (e.g., everyone building X)?`;

  return callClaude(system, user);
}

// --- Market Analysis ---

export async function analyzeMarketReport(report: MarketReport): Promise<string> {
  const system = `You are a crypto market analyst for a DeFi company called Donut that focuses on the Solana ecosystem.
Analyze market data and provide actionable insights. Be data-driven and specific.
Output in Markdown format.`;

  const fearGreedStr = report.fearGreed
    ? `Fear & Greed Index: ${report.fearGreed.value}/100 (${report.fearGreed.classification})`
    : "Fear & Greed Index: unavailable";

  const chainTvlStr = report.chainTvls
    .map((c) => `  - ${c.name}: $${formatNumber(c.tvl)}`)
    .join("\n");

  const topTvlStr = report.topTvlProtocols
    .slice(0, 15)
    .map(
      (p) =>
        `  - ${p.protocol} (${p.chain}): $${formatNumber(p.tvl)} | 1d: ${fmtPercent(p.change_1d)} | 7d: ${fmtPercent(p.change_7d)}`,
    )
    .join("\n");

  const solanaTvlStr = report.solanaEcoTvl
    .slice(0, 15)
    .map(
      (p) =>
        `  - ${p.protocol}: $${formatNumber(p.tvl)} | 1d: ${fmtPercent(p.change_1d)} | 7d: ${fmtPercent(p.change_7d)}`,
    )
    .join("\n");

  const priceStr = report.topCoins
    .slice(0, 20)
    .map(
      (c) =>
        `  - ${c.symbol.toUpperCase()}: $${c.price_usd.toLocaleString()} | MCap: $${formatNumber(c.market_cap)} | 24h: ${fmtPercent(c.price_change_24h)}`,
    )
    .join("\n");

  const dexStr = report.dexVolumes
    .slice(0, 15)
    .map((d) => `  - ${d.protocol} (${d.chain}): $${formatNumber(d.volume_24h)}`)
    .join("\n");

  const user = `Market data snapshot (${report.date}):

**Sentiment:**
${fearGreedStr}

**Chain TVL Rankings:**
${chainTvlStr}

**Top Protocols by TVL:**
${topTvlStr}

**Solana Ecosystem TVL:**
${solanaTvlStr || "  (no data)"}

**Top Coins:**
${priceStr}

**DEX Volumes (24h):**
${dexStr}

Please provide:
1. **Market Sentiment**: Overall market mood and key drivers
2. **Solana Ecosystem**: How is Solana performing vs other chains? Notable protocol movements?
3. **DEX Landscape**: Volume trends, who's gaining/losing share?
4. **Capital Flows**: Where is money moving? Any notable TVL shifts?
5. **Opportunities & Risks**: What should Donut pay attention to this week?`;

  return callClaude(system, user);
}

// --- CT Analysis ---

export async function analyzeCTReport(report: CTSummary): Promise<string> {
  if (report.kols.length === 0) {
    return "*No CT (Crypto Twitter) data available for this period.*";
  }

  const system = `You are a crypto social media analyst for a DeFi company called Donut that focuses on the Solana ecosystem.
Analyze KOL (Key Opinion Leader) tweets and identify emerging narratives, sentiment shifts, and actionable signals.
Write in concise, data-driven language.
Output in Markdown format.`;

  const kolSummaries = report.kols
    .filter((k) => k.tweets.length > 0)
    .map((k) => {
      const sentimentCounts = { bullish: 0, bearish: 0, neutral: 0 };
      const allTopics: string[] = [];

      for (const t of k.tweets) {
        sentimentCounts[t.sentiment]++;
        allTopics.push(...t.topics);
      }

      const topicCounts = new Map<string, number>();
      for (const t of allTopics) {
        topicCounts.set(t, (topicCounts.get(t) ?? 0) + 1);
      }
      const topTopics = [...topicCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([t]) => t);

      const tweetList = k.tweets
        .slice(0, 5)
        .map((t) => `  - [${t.sentiment}] ${t.text.slice(0, 200)}`)
        .join("\n");

      return `### @${k.handle} (${k.name})
Tweets: ${k.tweets.length} | Bullish: ${sentimentCounts.bullish} | Bearish: ${sentimentCounts.bearish} | Neutral: ${sentimentCounts.neutral}
Topics: ${topTopics.join(", ") || "general"}

**Recent tweets:**
${tweetList}`;
    })
    .join("\n\n");

  const user = `CT (Crypto Twitter) scan for ${report.date}:

${kolSummaries}

Please provide:
1. **Narrative Radar**: What topics are KOLs talking about most? Any emerging narratives?
2. **Sentiment Pulse**: Overall KOL sentiment — bullish, bearish, or mixed? Any notable shifts?
3. **Hot Takes**: Any contrarian or high-signal tweets worth flagging?
4. **Solana Ecosystem Chatter**: What are people saying about Solana specifically?
5. **Actionable Signals**: What should Donut pay attention to based on CT sentiment?`;

  return callClaude(system, user);
}

// --- Daily Brief Synthesis ---

export async function synthesizeDailyBrief(
  competitorAnalysis: string,
  marketAnalysis: string,
  ctAnalysis?: string,
): Promise<string> {
  const system = `You are the intelligence briefing writer for Donut, a Solana DeFi company.
Create a concise daily brief that leadership can read in 5 minutes.
Use clear headers, bullet points, and bold key numbers.
Output in Markdown format with a clear structure.`;

  const ctSection = ctAnalysis && !ctAnalysis.includes("No CT")
    ? `\n\n## CT (Crypto Twitter) Intelligence\n${ctAnalysis}`
    : "";

  const user = `Synthesize the following into a single daily intelligence brief:

## Competitor Intelligence
${competitorAnalysis}

## Market Intelligence
${marketAnalysis}${ctSection}

Create a Daily Brief with these sections:
1. **TL;DR** (3 bullet points max)
2. **Competitor Moves** (key highlights only)
3. **Market Pulse** (sentiment + key metrics)
4. **Solana Ecosystem Update**${ctSection ? "\n5. **CT Buzz** (what KOLs are talking about)" : ""}
${ctSection ? "6" : "5"}. **Action Items** (what Donut should do today/this week)

Keep it tight and actionable. No fluff.`;

  return callClaude(system, user);
}

// --- Weekly Strategy Memo ---

export async function synthesizeWeeklyMemo(
  competitorAnalysis: string,
  marketAnalysis: string,
  ctAnalysis?: string,
): Promise<string> {
  const system = `You are the chief strategy analyst for Donut, a Solana DeFi company.
Write a comprehensive weekly strategy memo for the executive team.
Be thorough but structured. Support claims with data.
Output in Markdown format.`;

  const ctSection = ctAnalysis && !ctAnalysis.includes("No CT")
    ? `\n\n## CT (Crypto Twitter) Intelligence\n${ctAnalysis}`
    : "";

  const user = `Create a Weekly Strategy Memo from this intelligence:

## Competitor Intelligence
${competitorAnalysis}

## Market Intelligence
${marketAnalysis}${ctSection}

Structure the memo as:
1. **Executive Summary** (5 bullet points)
2. **Competitive Landscape** (detailed analysis with data)
3. **Market Conditions** (trends, sentiment, flows)
4. **Solana Ecosystem Deep Dive**
5. **DEX & Trading Infrastructure Trends**${ctSection ? "\n6. **CT Narrative Analysis** (KOL sentiment and emerging themes)" : ""}
${ctSection ? "7" : "6"}. **Strategic Recommendations** (prioritized list)
${ctSection ? "8" : "7"}. **Risk Watch** (what could go wrong)
${ctSection ? "9" : "8"}. **Opportunities** (where to invest attention)

Make it thorough enough for a 15-minute read.`;

  return callClaude(system, user);
}

// --- Helpers ---

function formatNumber(n: number | null | undefined): string {
  if (n == null) return "N/A";
  if (Math.abs(n) >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (Math.abs(n) >= 1e3) return `${(n / 1e3).toFixed(2)}K`;
  return n.toFixed(2);
}

function fmtPercent(n: number | null | undefined): string {
  if (n == null) return "N/A";
  const sign = n >= 0 ? "+" : "";
  return `${sign}${n.toFixed(2)}%`;
}
