import { Database } from "bun:sqlite";
import { config } from "../config.js";

let db: Database | null = null;

export function getDb(): Database {
  if (!db) {
    db = new Database(config.db.path, { create: true });
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA foreign_keys = ON");
    initTables(db);
  }
  return db;
}

function initTables(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS github_repos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      org TEXT NOT NULL,
      repo TEXT NOT NULL,
      stars INTEGER NOT NULL DEFAULT 0,
      forks INTEGER NOT NULL DEFAULT 0,
      open_issues INTEGER NOT NULL DEFAULT 0,
      description TEXT,
      updated_at TEXT,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(org, repo, fetched_at)
    );

    CREATE TABLE IF NOT EXISTS github_commits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      org TEXT NOT NULL,
      repo TEXT NOT NULL,
      sha TEXT NOT NULL,
      message TEXT NOT NULL,
      author TEXT,
      committed_at TEXT NOT NULL,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(sha)
    );

    CREATE TABLE IF NOT EXISTS github_releases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      org TEXT NOT NULL,
      repo TEXT NOT NULL,
      tag TEXT NOT NULL,
      name TEXT,
      body TEXT,
      published_at TEXT NOT NULL,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(org, repo, tag)
    );

    CREATE TABLE IF NOT EXISTS market_tvl (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      protocol TEXT NOT NULL,
      chain TEXT,
      chains TEXT,
      tvl REAL NOT NULL,
      change_1d REAL,
      change_7d REAL,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS market_prices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      coin_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      price_usd REAL NOT NULL,
      market_cap REAL,
      volume_24h REAL,
      price_change_24h REAL,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS dex_volumes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      protocol TEXT NOT NULL,
      chain TEXT,
      volume_24h REAL NOT NULL,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ct_tweets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      handle TEXT NOT NULL,
      name TEXT NOT NULL,
      text TEXT NOT NULL,
      sentiment TEXT,
      topics TEXT,
      likes INTEGER NOT NULL DEFAULT 0,
      retweets INTEGER NOT NULL DEFAULT 0,
      replies INTEGER NOT NULL DEFAULT 0,
      tweet_url TEXT,
      tweeted_at TEXT NOT NULL,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(handle, text, tweeted_at)
    );

    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      filepath TEXT NOT NULL,
      generated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_github_repos_org ON github_repos(org);
    CREATE INDEX IF NOT EXISTS idx_github_commits_org_repo ON github_commits(org, repo);
    CREATE INDEX IF NOT EXISTS idx_market_tvl_fetched ON market_tvl(fetched_at);
    CREATE INDEX IF NOT EXISTS idx_market_prices_fetched ON market_prices(fetched_at);
    CREATE INDEX IF NOT EXISTS idx_ct_tweets_handle ON ct_tweets(handle);
    CREATE INDEX IF NOT EXISTS idx_ct_tweets_fetched ON ct_tweets(fetched_at);
  `);
}

// --- GitHub repo helpers ---

export interface GitHubRepoRow {
  org: string;
  repo: string;
  stars: number;
  forks: number;
  open_issues: number;
  description: string | null;
  updated_at: string | null;
}

export function insertGitHubRepo(row: GitHubRepoRow): void {
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO github_repos (org, repo, stars, forks, open_issues, description, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(row.org, row.repo, row.stars, row.forks, row.open_issues, row.description, row.updated_at);
}

export interface GitHubCommitRow {
  org: string;
  repo: string;
  sha: string;
  message: string;
  author: string | null;
  committed_at: string;
}

export function insertGitHubCommit(row: GitHubCommitRow): void {
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO github_commits (org, repo, sha, message, author, committed_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(row.org, row.repo, row.sha, row.message, row.author, row.committed_at);
}

export interface GitHubReleaseRow {
  org: string;
  repo: string;
  tag: string;
  name: string | null;
  body: string | null;
  published_at: string;
}

export function insertGitHubRelease(row: GitHubReleaseRow): void {
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO github_releases (org, repo, tag, name, body, published_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(row.org, row.repo, row.tag, row.name, row.body, row.published_at);
}

// --- Market data helpers ---

// Generate a batch ID that all inserts from one scan share
export function newBatchId(): string {
  return new Date().toISOString();
}

export interface MarketTvlRow {
  protocol: string;
  chain: string | null;
  chains: string | null;
  tvl: number;
  change_1d: number | null;
  change_7d: number | null;
}

export function insertMarketTvl(row: MarketTvlRow, batchId: string): void {
  getDb()
    .prepare(
      `INSERT INTO market_tvl (protocol, chain, chains, tvl, change_1d, change_7d, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(row.protocol, row.chain, row.chains, row.tvl, row.change_1d, row.change_7d, batchId);
}

export interface MarketPriceRow {
  coin_id: string;
  symbol: string;
  price_usd: number;
  market_cap: number | null;
  volume_24h: number | null;
  price_change_24h: number | null;
}

export function insertMarketPrice(row: MarketPriceRow, batchId: string): void {
  getDb()
    .prepare(
      `INSERT INTO market_prices (coin_id, symbol, price_usd, market_cap, volume_24h, price_change_24h, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(row.coin_id, row.symbol, row.price_usd, row.market_cap, row.volume_24h, row.price_change_24h, batchId);
}

export interface DexVolumeRow {
  protocol: string;
  chain: string | null;
  volume_24h: number;
}

export function insertDexVolume(row: DexVolumeRow, batchId: string): void {
  getDb()
    .prepare(
      `INSERT INTO dex_volumes (protocol, chain, volume_24h, fetched_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(row.protocol, row.chain, row.volume_24h, batchId);
}

export function insertReport(type: string, title: string, filepath: string): void {
  getDb()
    .prepare(`INSERT INTO reports (type, title, filepath) VALUES (?, ?, ?)`)
    .run(type, title, filepath);
}

// --- Query helpers ---

export function getLatestRepoStats(org: string): GitHubRepoRow[] {
  return getDb()
    .prepare(
      `SELECT org, repo, stars, forks, open_issues, description, updated_at
       FROM github_repos
       WHERE org = ? AND fetched_at = (SELECT MAX(fetched_at) FROM github_repos WHERE org = ?)`,
    )
    .all(org, org) as GitHubRepoRow[];
}

export function getPreviousRepoStats(org: string): GitHubRepoRow[] {
  return getDb()
    .prepare(
      `SELECT org, repo, stars, forks, open_issues, description, updated_at
       FROM github_repos
       WHERE org = ? AND fetched_at = (
         SELECT MAX(fetched_at) FROM github_repos
         WHERE org = ? AND fetched_at < (SELECT MAX(fetched_at) FROM github_repos WHERE org = ?)
       )`,
    )
    .all(org, org, org) as GitHubRepoRow[];
}

export function getRecentCommits(org: string, sinceDays: number = 7): GitHubCommitRow[] {
  return getDb()
    .prepare(
      `SELECT org, repo, sha, message, author, committed_at
       FROM github_commits
       WHERE org = ? AND committed_at >= datetime('now', ?)
       ORDER BY committed_at DESC`,
    )
    .all(org, `-${sinceDays} days`) as GitHubCommitRow[];
}

export function getRecentReleases(org: string, sinceDays: number = 30): GitHubReleaseRow[] {
  return getDb()
    .prepare(
      `SELECT org, repo, tag, name, body, published_at
       FROM github_releases
       WHERE org = ? AND published_at >= datetime('now', ?)
       ORDER BY published_at DESC`,
    )
    .all(org, `-${sinceDays} days`) as GitHubReleaseRow[];
}

export function getLatestTvl(): MarketTvlRow[] {
  return getDb()
    .prepare(
      `SELECT protocol, chain, chains, tvl, change_1d, change_7d
       FROM market_tvl
       WHERE fetched_at = (SELECT MAX(fetched_at) FROM market_tvl)
       ORDER BY tvl DESC`,
    )
    .all() as MarketTvlRow[];
}

export function getLatestSolanaTvl(): MarketTvlRow[] {
  return getDb()
    .prepare(
      `SELECT protocol, chain, chains, tvl, change_1d, change_7d
       FROM market_tvl
       WHERE fetched_at = (SELECT MAX(fetched_at) FROM market_tvl)
         AND chains LIKE '%Solana%' AND tvl > 0
       ORDER BY tvl DESC`,
    )
    .all() as MarketTvlRow[];
}

export function getLatestPrices(): MarketPriceRow[] {
  return getDb()
    .prepare(
      `SELECT coin_id, symbol, price_usd, market_cap, volume_24h, price_change_24h
       FROM market_prices
       WHERE fetched_at = (SELECT MAX(fetched_at) FROM market_prices)
       ORDER BY market_cap DESC`,
    )
    .all() as MarketPriceRow[];
}

export function getLatestDexVolumes(): DexVolumeRow[] {
  return getDb()
    .prepare(
      `SELECT protocol, chain, volume_24h
       FROM dex_volumes
       WHERE fetched_at = (SELECT MAX(fetched_at) FROM dex_volumes)
       ORDER BY volume_24h DESC`,
    )
    .all() as DexVolumeRow[];
}

// --- CT tweet helpers ---

export interface CTTweetRow {
  handle: string;
  name: string;
  text: string;
  sentiment: string | null;
  topics: string | null;
  likes: number;
  retweets: number;
  replies: number;
  tweet_url: string | null;
  tweeted_at: string;
}

export function insertCTTweet(row: CTTweetRow): void {
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO ct_tweets (handle, name, text, sentiment, topics, likes, retweets, replies, tweet_url, tweeted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(row.handle, row.name, row.text, row.sentiment, row.topics, row.likes, row.retweets, row.replies, row.tweet_url, row.tweeted_at);
}

export function getRecentTweets(sinceDays: number = 1): CTTweetRow[] {
  return getDb()
    .prepare(
      `SELECT handle, name, text, sentiment, topics, likes, retweets, replies, tweet_url, tweeted_at
       FROM ct_tweets
       WHERE fetched_at >= datetime('now', ?)
       ORDER BY tweeted_at DESC`,
    )
    .all(`-${sinceDays} days`) as CTTweetRow[];
}

export function getRecentTweetsByHandle(handle: string, sinceDays: number = 7): CTTweetRow[] {
  return getDb()
    .prepare(
      `SELECT handle, name, text, sentiment, topics, likes, retweets, replies, tweet_url, tweeted_at
       FROM ct_tweets
       WHERE handle = ? AND fetched_at >= datetime('now', ?)
       ORDER BY tweeted_at DESC`,
    )
    .all(handle, `-${sinceDays} days`) as CTTweetRow[];
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}
