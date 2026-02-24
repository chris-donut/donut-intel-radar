/**
 * CT (Crypto Twitter) Monitor
 *
 * Tracks KOL tweets from public RSS feeds (Nitter instances).
 * Falls back gracefully when feeds are unavailable.
 * Uses Claude for sentiment analysis (bullish/bearish/neutral).
 */

import { fetchWithRetry } from "../utils/fetch-retry.js";
import { insertCTTweet, getRecentTweets, type CTTweetRow } from "../storage/db.js";
import { RateLimiter } from "../utils/rate-limiter.js";

const nitterLimiter = new RateLimiter(10, 60_000);

export interface CTSummary {
  date: string;
  kols: KolActivity[];
}

export interface KolActivity {
  handle: string;
  name: string;
  tweets: TweetSummary[];
}

export interface TweetSummary {
  text: string;
  sentiment: "bullish" | "bearish" | "neutral";
  topics: string[];
  engagement: { likes: number; retweets: number; replies: number };
  timestamp: string;
}

// Seed list of KOLs to track
export const KOL_SEED_LIST: { handle: string; name: string }[] = [
  { handle: "aaboronkov", name: "Anatoly Yakovenko" },
  { handle: "rajgokal", name: "Raj Gokal" },
  { handle: "0xMert_", name: "Mert" },
  { handle: "weremeow", name: "Ansem" },
  { handle: "blknoiz06", name: "Blknoiz06" },
  { handle: "DegenerateNews", name: "Degen News" },
  { handle: "solaboratory", name: "Solana Laboratory" },
  { handle: "JupiterExchange", name: "Jupiter" },
  { handle: "MarginFi", name: "MarginFi" },
  { handle: "DriftProtocol", name: "Drift Protocol" },
  { handle: "tensor_hq", name: "Tensor" },
  { handle: "heaboratory", name: "Helius" },
  { handle: "orca_so", name: "Orca" },
  { handle: "phantom", name: "Phantom" },
  { handle: "solflare_wallet", name: "Solflare" },
  { handle: "cryptohayes", name: "Arthur Hayes" },
  { handle: "inversebrah", name: "InverseBrah" },
  { handle: "DegenSpartan", name: "Degen Spartan" },
  { handle: "Route2FI", name: "Route 2 FI" },
  { handle: "hsaboratory", name: "Haseeb Qureshi" },
];

// Topics to detect in tweets
const TOPIC_PATTERNS: { topic: string; patterns: RegExp[] }[] = [
  { topic: "AI agents", patterns: [/\bai\s+agent/i, /\bagent\s+ai/i, /\bai\b.*\btool/i, /\bagentic/i, /\bautonomous\s+agent/i] },
  { topic: "Solana DeFi", patterns: [/\bsolana\b.*\bdefi/i, /\bsol\b.*\bdefi/i, /\bjup\b/i, /\bjito\b/i, /\bmarinade/i, /\braydium/i] },
  { topic: "Trading infra", patterns: [/\border\s*book/i, /\bperp/i, /\bamm\b/i, /\bliquidity/i, /\btrading\b.*\binfra/i, /\bdex\b/i] },
  { topic: "Crypto UX", patterns: [/\bwallet/i, /\bonboarding/i, /\bux\b/i, /\buser\s+experience/i, /\baccount\s+abstraction/i] },
  { topic: "Memecoins", patterns: [/\bmemecoin/i, /\bmeme\s+coin/i, /\bpump\.fun/i, /\bbonk\b/i, /\bwif\b/i] },
  { topic: "L1/L2", patterns: [/\blayer\s*[12]/i, /\bl[12]\b/i, /\brollup/i, /\bbase\b.*\bchain/i, /\bethereum/i] },
  { topic: "Regulation", patterns: [/\bsec\b/i, /\bregulat/i, /\bcompliance/i, /\betf\b/i] },
  { topic: "NFTs", patterns: [/\bnft/i, /\bdrip\b/i, /\bcompressed\s+nft/i] },
];

// Nitter instances to try (public, may go up/down)
const NITTER_INSTANCES = [
  "https://nitter.privacydev.net",
  "https://nitter.poast.org",
  "https://nitter.cz",
];

interface RSSItem {
  title: string;
  description: string;
  pubDate: string;
  link: string;
}

/**
 * Parse RSS XML to extract items. Simple regex-based parser
 * since we don't want to add an XML dependency.
 */
function parseRSSItems(xml: string): RSSItem[] {
  const items: RSSItem[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/g;
  let match;

  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const title = extractTag(block, "title");
    const description = extractTag(block, "description");
    const pubDate = extractTag(block, "pubDate");
    const link = extractTag(block, "link");

    if (title || description) {
      items.push({
        title: decodeHtmlEntities(title),
        description: decodeHtmlEntities(stripHtml(description)),
        pubDate,
        link,
      });
    }
  }

  return items;
}

function extractTag(block: string, tag: string): string {
  // Handle CDATA sections
  const cdataMatch = block.match(new RegExp(`<${tag}>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*<\\/${tag}>`));
  if (cdataMatch) return cdataMatch[1].trim();

  const match = block.match(new RegExp(`<${tag}>(.*?)<\\/${tag}>`, "s"));
  return match ? match[1].trim() : "";
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

/**
 * Detect topics from tweet text based on keyword patterns.
 */
function detectTopics(text: string): string[] {
  const topics: string[] = [];
  for (const { topic, patterns } of TOPIC_PATTERNS) {
    if (patterns.some((p) => p.test(text))) {
      topics.push(topic);
    }
  }
  return topics;
}

/**
 * Simple rule-based sentiment classification.
 * This runs locally without LLM calls. The LLM-based analysis happens
 * in claude-analyst.ts on the aggregated data.
 */
function classifySentiment(text: string): "bullish" | "bearish" | "neutral" {
  const lower = text.toLowerCase();

  const bullishSignals = [
    /\bbullish\b/, /\bpump/i, /\blong\b/, /\bbuying\b/, /\bbought\b/,
    /\bbreakout\b/, /\b(all.time.high|ath)\b/i, /\bmooning\b/, /\buponly\b/,
    /\b(moon|🚀|💎|🔥)\b/, /\brally\b/, /\bsend\s+it\b/,
  ];
  const bearishSignals = [
    /\bbearish\b/, /\bdump/i, /\bshort\b/, /\bselling\b/, /\bsold\b/,
    /\bcrash\b/, /\brug\b/, /\bscam\b/, /\bbubble\b/,
    /\bfear\b/, /\bcapitulat/i, /\brecession\b/,
  ];

  const bullCount = bullishSignals.filter((r) => r.test(lower)).length;
  const bearCount = bearishSignals.filter((r) => r.test(lower)).length;

  if (bullCount > bearCount) return "bullish";
  if (bearCount > bullCount) return "bearish";
  return "neutral";
}

/**
 * Try fetching a KOL's RSS feed from available Nitter instances.
 */
async function fetchKolFeed(handle: string): Promise<RSSItem[]> {
  for (const instance of NITTER_INSTANCES) {
    try {
      await nitterLimiter.acquire();
      const url = `${instance}/${handle}/rss`;
      const resp = await fetchWithRetry(url, {
        maxRetries: 1,
        timeoutMs: 15_000,
        headers: { "User-Agent": "donut-intel-radar/0.1" },
      });

      if (!resp.ok) continue;

      const xml = await resp.text();
      const items = parseRSSItems(xml);
      if (items.length > 0) {
        return items;
      }
    } catch {
      // Try next instance
      continue;
    }
  }

  return [];
}

/**
 * Process raw RSS items into tweet summaries and store them.
 */
function processItems(handle: string, name: string, items: RSSItem[]): TweetSummary[] {
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const summaries: TweetSummary[] = [];

  for (const item of items) {
    const text = item.description || item.title;
    if (!text || text.length < 10) continue;

    // Filter to recent tweets only
    const tweetDate = item.pubDate ? new Date(item.pubDate) : new Date();
    if (tweetDate < oneDayAgo) continue;

    const sentiment = classifySentiment(text);
    const topics = detectTopics(text);
    const timestamp = tweetDate.toISOString();

    // Store in DB
    insertCTTweet({
      handle,
      name,
      text: text.slice(0, 1000),
      sentiment,
      topics: topics.length > 0 ? topics.join(",") : null,
      likes: 0,
      retweets: 0,
      replies: 0,
      tweet_url: item.link || null,
      tweeted_at: timestamp,
    });

    summaries.push({
      text: text.slice(0, 500),
      sentiment,
      topics,
      engagement: { likes: 0, retweets: 0, replies: 0 },
      timestamp,
    });
  }

  return summaries;
}

/**
 * Run CT scan: fetch KOL feeds, classify, store, and return summary.
 */
export async function runCTScan(): Promise<CTSummary> {
  console.log("[ct] Starting CT (Crypto Twitter) scan...");
  console.log(`[ct] Tracking ${KOL_SEED_LIST.length} KOLs via RSS feeds`);

  const kols: KolActivity[] = [];
  let totalTweets = 0;
  let successCount = 0;

  for (const kol of KOL_SEED_LIST) {
    try {
      const items = await fetchKolFeed(kol.handle);

      if (items.length > 0) {
        successCount++;
        const tweets = processItems(kol.handle, kol.name, items);
        totalTweets += tweets.length;

        if (tweets.length > 0) {
          kols.push({
            handle: kol.handle,
            name: kol.name,
            tweets,
          });
        }
      }
    } catch (error) {
      console.error(`[ct] Error fetching @${kol.handle}:`, error);
    }
  }

  // Also include any recent tweets from DB that we may have missed in this scan
  const dbTweets = getRecentTweets(1);
  const existingHandles = new Set(kols.map((k) => k.handle));

  for (const tweet of dbTweets) {
    if (!existingHandles.has(tweet.handle)) {
      const existing = kols.find((k) => k.handle === tweet.handle);
      if (!existing) {
        kols.push({
          handle: tweet.handle,
          name: tweet.name,
          tweets: [{
            text: tweet.text,
            sentiment: (tweet.sentiment as "bullish" | "bearish" | "neutral") ?? "neutral",
            topics: tweet.topics ? tweet.topics.split(",") : [],
            engagement: { likes: tweet.likes, retweets: tweet.retweets, replies: tweet.replies },
            timestamp: tweet.tweeted_at,
          }],
        });
      }
    }
  }

  console.log(`[ct] Scan complete: ${successCount}/${KOL_SEED_LIST.length} feeds accessible, ${totalTweets} recent tweets`);

  if (successCount === 0) {
    console.warn("[ct] No Nitter instances responded. CT data will be empty.");
    console.warn("[ct] Consider adding Twitter API key or Socialdata API for reliable access.");
  }

  return {
    date: new Date().toISOString().split("T")[0],
    kols,
  };
}
