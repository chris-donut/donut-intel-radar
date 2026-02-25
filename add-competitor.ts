#!/usr/bin/env bun
/**
 * Add a competitor to intel-radar by GitHub URL.
 * Usage: bun run add-competitor.ts https://github.com/org/repo
 *        bun run add-competitor.ts https://github.com/org
 *        bun run add-competitor.ts org/repo
 *
 * Can also be called via HTTP:
 *   curl -X POST http://localhost:3457/add -d '{"url":"https://github.com/org"}'
 */
import { readFileSync, writeFileSync } from "fs";
import { join } from "path";

const CONFIG_PATH = join(import.meta.dir, "src/config.ts");
const GITHUB_TOKEN = process.env.GITHUB_TOKEN ?? "";

interface GHRepo {
  name: string;
  stargazers_count: number;
  description: string;
  language: string;
  pushed_at: string;
}

interface GHOrg {
  login: string;
  name: string;
  description: string;
  public_repos: number;
}

async function ghFetch(path: string): Promise<any> {
  const headers: Record<string, string> = { "User-Agent": "donut-intel-radar" };
  if (GITHUB_TOKEN) headers["Authorization"] = `token ${GITHUB_TOKEN}`;
  const res = await fetch(`https://api.github.com${path}`, { headers });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  return res.json();
}

function parseGitHubUrl(input: string): { org: string; repo?: string } {
  // Handle: https://github.com/org/repo, https://github.com/org, org/repo, org
  const cleaned = input.replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "");
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length >= 2) return { org: parts[0], repo: parts[1] };
  if (parts.length === 1) return { org: parts[0] };
  throw new Error(`Cannot parse GitHub URL: ${input}`);
}

async function addCompetitor(input: string): Promise<string> {
  const { org, repo } = parseGitHubUrl(input);

  // Read current config
  const configContent = readFileSync(CONFIG_PATH, "utf-8");

  // Check if already tracked
  if (configContent.includes(`"${org}"`)) {
    return `⚠️ ${org} is already tracked in intel-radar`;
  }

  // Fetch org/user info
  let orgInfo: GHOrg;
  try {
    orgInfo = await ghFetch(`/orgs/${org}`);
  } catch {
    // Might be a user, not an org
    const userInfo = await ghFetch(`/users/${org}`);
    orgInfo = {
      login: userInfo.login,
      name: userInfo.name || userInfo.login,
      description: userInfo.bio || "",
      public_repos: userInfo.public_repos,
    };
  }

  // Fetch top repos by stars
  let repos: GHRepo[];
  try {
    repos = await ghFetch(`/orgs/${org}/repos?sort=stars&per_page=10`);
  } catch {
    repos = await ghFetch(`/users/${org}/repos?sort=stars&per_page=10`);
  }

  const topRepos = repos
    .sort((a, b) => b.stargazers_count - a.stargazers_count)
    .slice(0, 5);

  const totalStars = topRepos.reduce((sum, r) => sum + r.stargazers_count, 0);
  const description = orgInfo.description || orgInfo.name || org;
  const repoNames = repo
    ? [repo]
    : topRepos.filter(r => r.stargazers_count > 0).map(r => r.name);

  // Build new competitor entry
  const entry = repo
    ? `  {
    name: "${orgInfo.name || org}",
    githubOrg: "${org}",
    description: "${description.replace(/"/g, '\\"')} (${totalStars.toLocaleString()} stars)",
    repoNames: [${repoNames.map(r => `"${r}"`).join(", ")}],
  },`
    : `  {
    name: "${orgInfo.name || org}",
    githubOrg: "${org}",
    description: "${description.replace(/"/g, '\\"')} (${totalStars.toLocaleString()} stars)",
${repoNames.length > 0 ? `    repoNames: [${repoNames.map(r => `"${r}"`).join(", ")}],\n` : ""}  },`;

  // Insert before the closing ];
  const updatedConfig = configContent.replace(
    /\n\];$/m,
    `\n${entry}\n];`
  );

  writeFileSync(CONFIG_PATH, updatedConfig);

  const repoList = repoNames.length > 0 ? repoNames.join(", ") : "all public repos";
  return `✅ Added ${orgInfo.name || org} (${org}) to intel-radar\n` +
    `   ${totalStars.toLocaleString()} total stars across ${orgInfo.public_repos} repos\n` +
    `   Tracking: ${repoList}\n` +
    `   Description: ${description}`;
}

const isServeMode = process.argv.includes("--serve");

// CLI mode
if (!isServeMode && process.argv.length > 2) {
  const url = process.argv[2];
  try {
    const result = await addCompetitor(url);
    console.log(result);
  } catch (e: any) {
    console.error(`❌ Error: ${e.message}`);
    process.exit(1);
  }
}

// HTTP server mode (for OpenClaw webhook)
if (isServeMode) {
  const server = Bun.serve({
    port: 3457,
    async fetch(req) {
      if (req.method === "POST") {
        const body = await req.json();
        const url = body.url || body.github_url;
        if (!url) return new Response(JSON.stringify({ error: "Missing url" }), { status: 400 });
        try {
          const result = await addCompetitor(url);
          return new Response(JSON.stringify({ ok: true, result }));
        } catch (e: any) {
          return new Response(JSON.stringify({ error: e.message }), { status: 500 });
        }
      }
      // GET - list current competitors
      const config = readFileSync(CONFIG_PATH, "utf-8");
      const matches = [...config.matchAll(/name: "([^"]+)"/g)].map(m => m[1]);
      return new Response(JSON.stringify({ competitors: matches, count: matches.length }));
    },
  });
  console.log(`Competitor API running on http://localhost:${server.port}`);
}

export { addCompetitor };
