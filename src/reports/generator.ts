import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { config } from "../config.js";
import { runCompetitorScan, type CompetitorReport } from "../trackers/competitor.js";
import { runMarketScan, type MarketReport } from "../trackers/market.js";
import { runCTScan, type CTSummary } from "../trackers/ct.js";
import {
  analyzeCompetitorReport,
  analyzeMarketReport,
  analyzeCTReport,
  synthesizeDailyBrief,
  synthesizeWeeklyMemo,
} from "../analysis/claude-analyst.js";
import { insertReport } from "../storage/db.js";

function ensureOutputDir(): void {
  mkdirSync(config.reports.outputDir, { recursive: true });
}

function todayStr(): string {
  return new Date().toISOString().split("T")[0];
}

function writeReport(filename: string, content: string): string {
  ensureOutputDir();
  const filepath = join(config.reports.outputDir, filename);
  writeFileSync(filepath, content, "utf-8");
  console.log(`[report] Written: ${filepath}`);
  return filepath;
}

// --- Raw data reports (no LLM needed) ---

function formatCompetitorDataReport(report: CompetitorReport): string {
  const lines: string[] = [
    `# Competitor Data Scan - ${report.date}`,
    "",
    `> Generated at ${new Date().toISOString()}`,
    "",
  ];

  for (const comp of report.competitors) {
    lines.push(`## ${comp.name} (${comp.org})`);
    lines.push("");
    lines.push(`- **Total Stars**: ${comp.totalStars} (${comp.totalStarsDelta >= 0 ? "+" : ""}${comp.totalStarsDelta})`);
    lines.push(`- **Repos**: ${comp.totalRepos} total, ${comp.activeRepos} active`);
    lines.push(`- **Commits (7d)**: ${comp.recentCommitsCount}`);
    lines.push(`- **Releases (30d)**: ${comp.recentReleasesCount}`);
    lines.push("");

    if (comp.repos.length > 0) {
      lines.push("### Repositories");
      lines.push("");
      lines.push("| Repo | Stars | Stars Δ | Forks | Commits (7d) | Latest Release |");
      lines.push("|------|-------|---------|-------|--------------|----------------|");
      for (const repo of comp.repos.filter((r) => r.stars > 0 || r.recentCommits > 0)) {
        lines.push(
          `| ${repo.repo} | ${repo.stars} | ${repo.starsDelta >= 0 ? "+" : ""}${repo.starsDelta} | ${repo.forks} | ${repo.recentCommits} | ${repo.latestRelease ?? "-"} |`,
        );
      }
      lines.push("");
    }

    if (comp.commits.length > 0) {
      lines.push("### Recent Commits");
      lines.push("");
      for (const commit of comp.commits.slice(0, 15)) {
        lines.push(`- \`${commit.repo}\` ${commit.message} — *${commit.author}* (${commit.committed_at.split("T")[0]})`);
      }
      lines.push("");
    }

    if (comp.releases.length > 0) {
      lines.push("### Recent Releases");
      lines.push("");
      for (const release of comp.releases.slice(0, 5)) {
        lines.push(`- **${release.repo} ${release.tag}**: ${release.name ?? ""}`);
        if (release.body) {
          lines.push(`  > ${release.body.split("\n")[0]}`);
        }
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}

function formatMarketDataReport(report: MarketReport): string {
  const fmtNum = (n: number | null | undefined): string => {
    if (n == null) return "N/A";
    if (Math.abs(n) >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
    if (Math.abs(n) >= 1e3) return `$${(n / 1e3).toFixed(2)}K`;
    return `$${n.toFixed(2)}`;
  };
  const fmtPct = (n: number | null | undefined): string => {
    if (n == null) return "N/A";
    return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
  };

  const lines: string[] = [
    `# Market Data Scan - ${report.date}`,
    "",
    `> Generated at ${new Date().toISOString()}`,
    "",
  ];

  if (report.fearGreed) {
    lines.push(`## Sentiment`);
    lines.push("");
    lines.push(`**Fear & Greed Index**: ${report.fearGreed.value}/100 (${report.fearGreed.classification})`);
    lines.push("");
  }

  if (report.chainTvls.length > 0) {
    lines.push("## Chain TVL Rankings");
    lines.push("");
    lines.push("| Chain | TVL |");
    lines.push("|-------|-----|");
    for (const chain of report.chainTvls) {
      lines.push(`| ${chain.name} | ${fmtNum(chain.tvl)} |`);
    }
    lines.push("");
  }

  if (report.topTvlProtocols.length > 0) {
    lines.push("## Top Protocols by TVL");
    lines.push("");
    lines.push("| Protocol | Chain | TVL | 1d Δ | 7d Δ |");
    lines.push("|----------|-------|-----|------|------|");
    for (const p of report.topTvlProtocols) {
      lines.push(`| ${p.protocol} | ${p.chain ?? "-"} | ${fmtNum(p.tvl)} | ${fmtPct(p.change_1d)} | ${fmtPct(p.change_7d)} |`);
    }
    lines.push("");
  }

  if (report.solanaEcoTvl.length > 0) {
    lines.push("## Solana Ecosystem TVL");
    lines.push("");
    lines.push("| Protocol | TVL | 1d Δ | 7d Δ |");
    lines.push("|----------|-----|------|------|");
    for (const p of report.solanaEcoTvl) {
      lines.push(`| ${p.protocol} | ${fmtNum(p.tvl)} | ${fmtPct(p.change_1d)} | ${fmtPct(p.change_7d)} |`);
    }
    lines.push("");
  }

  if (report.topCoins.length > 0) {
    lines.push("## Top Coins by Market Cap");
    lines.push("");
    lines.push("| Coin | Price | Market Cap | Volume (24h) | 24h Δ |");
    lines.push("|------|-------|------------|--------------|-------|");
    for (const c of report.topCoins) {
      lines.push(
        `| ${c.symbol.toUpperCase()} | $${c.price_usd.toLocaleString()} | ${fmtNum(c.market_cap)} | ${fmtNum(c.volume_24h)} | ${fmtPct(c.price_change_24h)} |`,
      );
    }
    lines.push("");
  }

  if (report.dexVolumes.length > 0) {
    lines.push("## DEX Volumes (24h)");
    lines.push("");
    lines.push("| DEX | Chain | Volume (24h) |");
    lines.push("|-----|-------|--------------|");
    for (const d of report.dexVolumes) {
      lines.push(`| ${d.protocol} | ${d.chain ?? "-"} | ${fmtNum(d.volume_24h)} |`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function formatCTDataReport(report: CTSummary): string {
  const lines: string[] = [
    `# CT (Crypto Twitter) Scan - ${report.date}`,
    "",
    `> Generated at ${new Date().toISOString()}`,
    "",
  ];

  if (report.kols.length === 0) {
    lines.push("*No CT data collected this period. Nitter feeds may be unavailable.*");
    return lines.join("\n");
  }

  const totalTweets = report.kols.reduce((sum, k) => sum + k.tweets.length, 0);
  const sentimentCounts = { bullish: 0, bearish: 0, neutral: 0 };
  const allTopics = new Map<string, number>();

  for (const kol of report.kols) {
    for (const t of kol.tweets) {
      sentimentCounts[t.sentiment]++;
      for (const topic of t.topics) {
        allTopics.set(topic, (allTopics.get(topic) ?? 0) + 1);
      }
    }
  }

  lines.push("## Overview");
  lines.push("");
  lines.push(`- **KOLs tracked**: ${report.kols.length}`);
  lines.push(`- **Total tweets**: ${totalTweets}`);
  lines.push(`- **Sentiment**: ${sentimentCounts.bullish} bullish / ${sentimentCounts.bearish} bearish / ${sentimentCounts.neutral} neutral`);
  lines.push("");

  if (allTopics.size > 0) {
    lines.push("## Trending Topics");
    lines.push("");
    const sorted = [...allTopics.entries()].sort((a, b) => b[1] - a[1]);
    for (const [topic, count] of sorted) {
      lines.push(`- **${topic}**: ${count} mentions`);
    }
    lines.push("");
  }

  for (const kol of report.kols) {
    if (kol.tweets.length === 0) continue;

    lines.push(`## @${kol.handle} (${kol.name})`);
    lines.push("");

    for (const tweet of kol.tweets.slice(0, 5)) {
      const topicStr = tweet.topics.length > 0 ? ` [${tweet.topics.join(", ")}]` : "";
      lines.push(`- **${tweet.sentiment}**${topicStr}: ${tweet.text.slice(0, 200)}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

// --- Public API ---

export interface GenerateResult {
  dataReports: string[];
  analysisReports: string[];
}

/**
 * Run data collection only (no LLM). Useful for testing or when ANTHROPIC_API_KEY isn't set.
 */
export async function runDataScanOnly(): Promise<GenerateResult> {
  console.log("[report] Running data-only scan...");

  const [competitorReport, marketReport, ctReport] = await Promise.allSettled([
    runCompetitorScan(),
    runMarketScan(),
    runCTScan(),
  ]);

  const dataReports: string[] = [];
  const date = todayStr();

  if (competitorReport.status === "fulfilled") {
    const content = formatCompetitorDataReport(competitorReport.value);
    const filepath = writeReport(`competitor-data-${date}.md`, content);
    insertReport("competitor-data", `Competitor Data ${date}`, filepath);
    dataReports.push(filepath);
  } else {
    console.error("[report] Competitor scan failed:", competitorReport.reason);
  }

  if (marketReport.status === "fulfilled") {
    const content = formatMarketDataReport(marketReport.value);
    const filepath = writeReport(`market-data-${date}.md`, content);
    insertReport("market-data", `Market Data ${date}`, filepath);
    dataReports.push(filepath);
  } else {
    console.error("[report] Market scan failed:", marketReport.reason);
  }

  if (ctReport.status === "fulfilled") {
    const content = formatCTDataReport(ctReport.value);
    const filepath = writeReport(`ct-data-${date}.md`, content);
    insertReport("ct-data", `CT Data ${date}`, filepath);
    dataReports.push(filepath);
  } else {
    console.error("[report] CT scan failed:", ctReport.reason);
  }

  return { dataReports, analysisReports: [] };
}

/**
 * Run full pipeline: data collection + LLM analysis + report generation.
 */
export async function generateDailyBrief(): Promise<GenerateResult> {
  console.log("[report] Generating daily brief...");

  // Step 1: Collect data
  const [competitorReport, marketReport, ctReport] = await Promise.allSettled([
    runCompetitorScan(),
    runMarketScan(),
    runCTScan(),
  ]);

  const dataReports: string[] = [];
  const analysisReports: string[] = [];
  const date = todayStr();

  // Step 2: Write raw data reports
  let competitorData: CompetitorReport | null = null;
  let marketData: MarketReport | null = null;
  let ctData: CTSummary | null = null;

  if (competitorReport.status === "fulfilled") {
    competitorData = competitorReport.value;
    const content = formatCompetitorDataReport(competitorData);
    const filepath = writeReport(`competitor-data-${date}.md`, content);
    insertReport("competitor-data", `Competitor Data ${date}`, filepath);
    dataReports.push(filepath);
  } else {
    console.error("[report] Competitor scan failed:", competitorReport.reason);
  }

  if (marketReport.status === "fulfilled") {
    marketData = marketReport.value;
    const content = formatMarketDataReport(marketData);
    const filepath = writeReport(`market-data-${date}.md`, content);
    insertReport("market-data", `Market Data ${date}`, filepath);
    dataReports.push(filepath);
  } else {
    console.error("[report] Market scan failed:", marketReport.reason);
  }

  if (ctReport.status === "fulfilled") {
    ctData = ctReport.value;
    const content = formatCTDataReport(ctData);
    const filepath = writeReport(`ct-data-${date}.md`, content);
    insertReport("ct-data", `CT Data ${date}`, filepath);
    dataReports.push(filepath);
  } else {
    console.error("[report] CT scan failed:", ctReport.reason);
  }

  // Step 3: LLM analysis (skip if no API key)
  if (!config.anthropic.apiKey) {
    console.warn("[report] No ANTHROPIC_API_KEY set, skipping LLM analysis");
    return { dataReports, analysisReports };
  }

  try {
    const [competitorAnalysis, marketAnalysis, ctAnalysis] = await Promise.all([
      competitorData
        ? analyzeCompetitorReport(competitorData)
        : Promise.resolve("*No competitor data available*"),
      marketData
        ? analyzeMarketReport(marketData)
        : Promise.resolve("*No market data available*"),
      ctData && ctData.kols.length > 0
        ? analyzeCTReport(ctData)
        : Promise.resolve("*No CT data available*"),
    ]);

    // Write individual analysis reports
    const compAnalysisPath = writeReport(`competitor-analysis-${date}.md`, [
      `# Competitor Analysis - ${date}`,
      "",
      `> Generated at ${new Date().toISOString()}`,
      "",
      competitorAnalysis,
    ].join("\n"));
    insertReport("competitor-analysis", `Competitor Analysis ${date}`, compAnalysisPath);
    analysisReports.push(compAnalysisPath);

    const marketAnalysisPath = writeReport(`market-analysis-${date}.md`, [
      `# Market Analysis - ${date}`,
      "",
      `> Generated at ${new Date().toISOString()}`,
      "",
      marketAnalysis,
    ].join("\n"));
    insertReport("market-analysis", `Market Analysis ${date}`, marketAnalysisPath);
    analysisReports.push(marketAnalysisPath);

    if (ctAnalysis && !ctAnalysis.includes("No CT data")) {
      const ctAnalysisPath = writeReport(`ct-analysis-${date}.md`, [
        `# CT Analysis - ${date}`,
        "",
        `> Generated at ${new Date().toISOString()}`,
        "",
        ctAnalysis,
      ].join("\n"));
      insertReport("ct-analysis", `CT Analysis ${date}`, ctAnalysisPath);
      analysisReports.push(ctAnalysisPath);
    }

    // Synthesize daily brief
    const brief = await synthesizeDailyBrief(competitorAnalysis, marketAnalysis, ctAnalysis);
    const briefPath = writeReport(`daily-brief-${date}.md`, [
      `# Donut Intel Radar - Daily Brief`,
      `## ${date}`,
      "",
      `> Generated at ${new Date().toISOString()}`,
      "",
      brief,
    ].join("\n"));
    insertReport("daily-brief", `Daily Brief ${date}`, briefPath);
    analysisReports.push(briefPath);
  } catch (error) {
    console.error("[report] LLM analysis failed:", error);
  }

  return { dataReports, analysisReports };
}

/**
 * Generate weekly strategy memo (typically Monday mornings).
 */
export async function generateWeeklyMemo(): Promise<GenerateResult> {
  console.log("[report] Generating weekly strategy memo...");

  // Same data collection as daily
  const result = await generateDailyBrief();

  if (!config.anthropic.apiKey) {
    return result;
  }

  // Additionally generate the weekly memo using same data
  try {
    const date = todayStr();

    // Re-run analysis for the weekly context
    const [competitorReport, marketReport, ctReport] = await Promise.allSettled([
      runCompetitorScan(),
      runMarketScan(),
      runCTScan(),
    ]);

    const competitorAnalysis = competitorReport.status === "fulfilled"
      ? await analyzeCompetitorReport(competitorReport.value)
      : "*No competitor data*";

    const marketAnalysis = marketReport.status === "fulfilled"
      ? await analyzeMarketReport(marketReport.value)
      : "*No market data*";

    const ctAnalysis = ctReport.status === "fulfilled" && ctReport.value.kols.length > 0
      ? await analyzeCTReport(ctReport.value)
      : undefined;

    const memo = await synthesizeWeeklyMemo(competitorAnalysis, marketAnalysis, ctAnalysis);
    const memoPath = writeReport(`weekly-memo-${date}.md`, [
      `# Donut Intel Radar - Weekly Strategy Memo`,
      `## Week of ${date}`,
      "",
      `> Generated at ${new Date().toISOString()}`,
      "",
      memo,
    ].join("\n"));
    insertReport("weekly-memo", `Weekly Memo ${date}`, memoPath);
    result.analysisReports.push(memoPath);
  } catch (error) {
    console.error("[report] Weekly memo generation failed:", error);
  }

  return result;
}
