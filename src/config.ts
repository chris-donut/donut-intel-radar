export const config = {
  github: {
    token: process.env.GITHUB_TOKEN ?? "",
    apiBase: "https://api.github.com",
  },
  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY ?? "",
  },
  coingecko: {
    apiKey: process.env.COINGECKO_API_KEY ?? "",
    apiBase: "https://api.coingecko.com/api/v3",
  },
  defillama: {
    apiBase: "https://api.llama.fi",
  },
  db: {
    path: "data/intel-radar.db",
  },
  reports: {
    outputDir: "reports",
  },
  schedule: {
    dailyBrief: "0 8 * * *", // 8am daily
    weeklyScan: "0 9 * * 1", // 9am every Monday
  },
} as const;

export interface Competitor {
  name: string;
  githubOrg: string;
  description: string;
  repoNames?: string[]; // specific repos to watch; if empty, watch all public repos
}

export const competitors: Competitor[] = [
  {
    name: "GMGN",
    githubOrg: "gmgn-ai",
    description: "Solana trading terminal",
  },
  {
    name: "Photon",
    githubOrg: "photon-sol",
    description: "Solana trading",
  },
  {
    name: "BullX",
    githubOrg: "bullx-io",
    description: "Multi-chain trading",
  },
  {
    name: "Axiom",
    githubOrg: "axiom-xyz",
    description: "DeFi aggregator",
  },
  {
    name: "Defined.fi",
    githubOrg: "defined-fi",
    description: "Token analytics",
  },
];
