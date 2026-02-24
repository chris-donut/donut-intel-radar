import { config, competitors, type Competitor } from "../config.js";
import { fetchWithRetry } from "../utils/fetch-retry.js";
import { githubLimiter } from "../utils/rate-limiter.js";
import {
  insertGitHubRepo,
  insertGitHubCommit,
  insertGitHubRelease,
  getLatestRepoStats,
  getPreviousRepoStats,
  getRecentCommits,
  getRecentReleases,
  type GitHubRepoRow,
  type GitHubCommitRow,
  type GitHubReleaseRow,
} from "../storage/db.js";

const headers: Record<string, string> = {
  Accept: "application/vnd.github+json",
  "User-Agent": "donut-intel-radar",
};

function getHeaders(): Record<string, string> {
  if (config.github.token) {
    return { ...headers, Authorization: `Bearer ${config.github.token}` };
  }
  return headers;
}

// --- GitHub API fetchers ---

interface GitHubRepo {
  name: string;
  full_name: string;
  description: string | null;
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  updated_at: string;
  pushed_at: string;
}

async function fetchOrgRepos(org: string): Promise<GitHubRepo[]> {
  await githubLimiter.acquire();
  const url = `${config.github.apiBase}/orgs/${org}/repos?sort=updated&per_page=100`;
  const resp = await fetchWithRetry(url, { headers: getHeaders() });

  if (resp.status === 404) {
    // Org might not exist or has no public repos
    console.warn(`[competitor] Org ${org} not found or no public repos`);
    return [];
  }

  if (!resp.ok) {
    console.error(`[competitor] Failed to fetch repos for ${org}: ${resp.status}`);
    return [];
  }

  return resp.json() as Promise<GitHubRepo[]>;
}

interface GitHubCommit {
  sha: string;
  commit: {
    message: string;
    author: {
      name: string;
      date: string;
    };
  };
}

async function fetchRepoCommits(org: string, repo: string, since?: string): Promise<GitHubCommit[]> {
  await githubLimiter.acquire();
  let url = `${config.github.apiBase}/repos/${org}/${repo}/commits?per_page=30`;
  if (since) url += `&since=${since}`;

  const resp = await fetchWithRetry(url, { headers: getHeaders() });

  if (!resp.ok) {
    console.error(`[competitor] Failed to fetch commits for ${org}/${repo}: ${resp.status}`);
    return [];
  }

  return resp.json() as Promise<GitHubCommit[]>;
}

interface GitHubRelease {
  tag_name: string;
  name: string | null;
  body: string | null;
  published_at: string;
}

async function fetchRepoReleases(org: string, repo: string): Promise<GitHubRelease[]> {
  await githubLimiter.acquire();
  const url = `${config.github.apiBase}/repos/${org}/${repo}/releases?per_page=10`;
  const resp = await fetchWithRetry(url, { headers: getHeaders() });

  if (!resp.ok) {
    console.error(`[competitor] Failed to fetch releases for ${org}/${repo}: ${resp.status}`);
    return [];
  }

  return resp.json() as Promise<GitHubRelease[]>;
}

// --- Scan a single competitor ---

async function scanCompetitor(competitor: Competitor): Promise<void> {
  console.log(`[competitor] Scanning ${competitor.name} (${competitor.githubOrg})...`);

  const repos = await fetchOrgRepos(competitor.githubOrg);
  if (repos.length === 0) {
    console.log(`[competitor] No repos found for ${competitor.githubOrg}`);
    return;
  }

  console.log(`[competitor] Found ${repos.length} repos for ${competitor.githubOrg}`);

  // Store repo stats
  for (const repo of repos) {
    insertGitHubRepo({
      org: competitor.githubOrg,
      repo: repo.name,
      stars: repo.stargazers_count,
      forks: repo.forks_count,
      open_issues: repo.open_issues_count,
      description: repo.description,
      updated_at: repo.updated_at,
    });
  }

  // Fetch recent commits and releases for active repos (pushed in last 30 days)
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const activeRepos = repos.filter((r) => r.pushed_at >= thirtyDaysAgo);

  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  for (const repo of activeRepos.slice(0, 10)) {
    // Limit to 10 most active repos
    const [commits, releases] = await Promise.all([
      fetchRepoCommits(competitor.githubOrg, repo.name, sevenDaysAgo),
      fetchRepoReleases(competitor.githubOrg, repo.name),
    ]);

    for (const commit of commits) {
      insertGitHubCommit({
        org: competitor.githubOrg,
        repo: repo.name,
        sha: commit.sha,
        message: commit.commit.message.split("\n")[0], // first line only
        author: commit.commit.author.name,
        committed_at: commit.commit.author.date,
      });
    }

    for (const release of releases) {
      insertGitHubRelease({
        org: competitor.githubOrg,
        repo: repo.name,
        tag: release.tag_name,
        name: release.name,
        body: release.body?.slice(0, 2000) ?? null, // truncate long release notes
        published_at: release.published_at,
      });
    }
  }

  console.log(`[competitor] Done scanning ${competitor.name}`);
}

// --- Public API ---

export async function runCompetitorScan(): Promise<CompetitorReport> {
  console.log("[competitor] Starting competitor scan...");

  for (const competitor of competitors) {
    try {
      await scanCompetitor(competitor);
    } catch (error) {
      console.error(`[competitor] Error scanning ${competitor.name}:`, error);
    }
  }

  return generateCompetitorReport();
}

export interface CompetitorRepoSummary {
  org: string;
  repo: string;
  stars: number;
  starsDelta: number;
  forks: number;
  forksDelta: number;
  recentCommits: number;
  latestRelease: string | null;
}

export interface CompetitorSummary {
  name: string;
  org: string;
  totalStars: number;
  totalStarsDelta: number;
  totalRepos: number;
  activeRepos: number;
  recentCommitsCount: number;
  recentReleasesCount: number;
  repos: CompetitorRepoSummary[];
  commits: GitHubCommitRow[];
  releases: GitHubReleaseRow[];
}

export interface CompetitorReport {
  date: string;
  competitors: CompetitorSummary[];
}

function generateCompetitorReport(): CompetitorReport {
  const summaries: CompetitorSummary[] = [];

  for (const competitor of competitors) {
    const currentStats = getLatestRepoStats(competitor.githubOrg);
    const previousStats = getPreviousRepoStats(competitor.githubOrg);
    const commits = getRecentCommits(competitor.githubOrg, 7);
    const releases = getRecentReleases(competitor.githubOrg, 30);

    const previousMap = new Map(previousStats.map((r) => [`${r.org}/${r.repo}`, r]));

    const repos: CompetitorRepoSummary[] = currentStats.map((current) => {
      const prev = previousMap.get(`${current.org}/${current.repo}`);
      const repoCommits = commits.filter((c) => c.repo === current.repo);
      const repoReleases = releases.filter((r) => r.repo === current.repo);

      return {
        org: current.org,
        repo: current.repo,
        stars: current.stars,
        starsDelta: prev ? current.stars - prev.stars : 0,
        forks: current.forks,
        forksDelta: prev ? current.forks - prev.forks : 0,
        recentCommits: repoCommits.length,
        latestRelease: repoReleases.length > 0 ? repoReleases[0].tag : null,
      };
    });

    const totalStars = repos.reduce((sum, r) => sum + r.stars, 0);
    const totalStarsDelta = repos.reduce((sum, r) => sum + r.starsDelta, 0);
    const activeRepos = repos.filter((r) => r.recentCommits > 0).length;

    summaries.push({
      name: competitor.name,
      org: competitor.githubOrg,
      totalStars,
      totalStarsDelta,
      totalRepos: repos.length,
      activeRepos,
      recentCommitsCount: commits.length,
      recentReleasesCount: releases.length,
      repos,
      commits,
      releases,
    });
  }

  return {
    date: new Date().toISOString().split("T")[0],
    competitors: summaries,
  };
}
