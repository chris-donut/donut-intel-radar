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
  // === Direct Trading Terminal Competitors (closed-source, minimal GitHub) ===
  {
    name: "GMGN",
    githubOrg: "GMGNAI",
    description: "Solana meme coin trading terminal",
  },
  {
    name: "Defined.fi",
    githubOrg: "definedfi",
    description: "Token analytics & DEX data",
    repoNames: ["sdk"],
  },
  // === AI Trading / Financial Agent Competitors ===
  {
    name: "NoFx AI",
    githubOrg: "NoFxAiOS",
    description: "Open Source AI Trading OS - multi-AI, multi-exchange (10.6k stars)",
    repoNames: ["nofx", "nofx-skills", "FinBench"],
  },
  {
    name: "Dexter (virattt)",
    githubOrg: "virattt",
    description: "AI financial research agent (16.4k stars) + AI Hedge Fund (45.9k stars)",
    repoNames: ["dexter", "ai-hedge-fund", "ai-financial-agent", "financial-agent-ui"],
  },
  // === Solana DeFi Protocols (open-source, active GitHub) ===
  {
    name: "Jupiter",
    githubOrg: "jup-ag",
    description: "Solana DEX aggregator - 167 repos",
    repoNames: ["jupiter-quote-api-node", "jupiter-swap-api-client", "token-list", "metis-binary"],
  },
  {
    name: "Raydium",
    githubOrg: "raydium-io",
    description: "Solana AMM - largest by volume",
    repoNames: ["raydium-sdk-V2", "raydium-clmm", "raydium-amm"],
  },
  {
    name: "Drift",
    githubOrg: "drift-labs",
    description: "Solana perpetuals DEX - open source",
    repoNames: ["protocol-v2", "keeper-bots-v2", "driftpy"],
  },
  {
    name: "Helius",
    githubOrg: "helius-labs",
    description: "Solana RPC & data infrastructure",
    repoNames: ["helius-sdk", "helius-rust-sdk", "atlas-txn-sender", "xray"],
  },
  {
    name: "Meteora",
    githubOrg: "MeteoraAg",
    description: "Dynamic liquidity AMM - pump.fun migrations",
    repoNames: ["dlmm-sdk", "damm-v2", "dynamic-bonding-curve"],
  },
  {
    name: "Jito",
    githubOrg: "jito-foundation",
    description: "MEV & validator infrastructure",
    repoNames: ["jito-solana", "geyser-grpc-plugin", "jito-relayer"],
  },
  {
    name: "Orca",
    githubOrg: "orca-so",
    description: "Concentrated liquidity DEX",
    repoNames: ["whirlpools", "whirlpool-tx-replayer"],
  },
  {
    name: "Pump.fun",
    githubOrg: "pump-fun",
    description: "Token launch platform",
    repoNames: ["pump-public-docs"],
  },
  {
    name: "Birdeye",
    githubOrg: "birdeye-so",
    description: "Token analytics & charts",
  },
];
