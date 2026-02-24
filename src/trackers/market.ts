import { config } from "../config.js";
import { fetchWithRetry } from "../utils/fetch-retry.js";
import { coingeckoLimiter, defillamaLimiter } from "../utils/rate-limiter.js";
import {
  newBatchId,
  insertMarketTvl,
  insertMarketPrice,
  insertDexVolume,
  getLatestTvl,
  getLatestSolanaTvl,
  getLatestPrices,
  getLatestDexVolumes,
  type MarketTvlRow,
  type MarketPriceRow,
  type DexVolumeRow,
} from "../storage/db.js";

// --- DeFiLlama ---

interface DefiLlamaProtocol {
  name: string;
  chain: string;
  tvl: number;
  change_1d: number | null;
  change_7d: number | null;
  chains: string[];
  category: string;
}

async function fetchDefiLlamaProtocols(): Promise<DefiLlamaProtocol[]> {
  await defillamaLimiter.acquire();
  const url = `${config.defillama.apiBase}/protocols`;
  const resp = await fetchWithRetry(url);

  if (!resp.ok) {
    console.error(`[market] DeFiLlama protocols fetch failed: ${resp.status}`);
    return [];
  }

  return resp.json() as Promise<DefiLlamaProtocol[]>;
}

interface DefiLlamaChainTvl {
  name: string;
  tvl: number;
}

async function fetchChainTvls(): Promise<DefiLlamaChainTvl[]> {
  await defillamaLimiter.acquire();
  const url = `${config.defillama.apiBase}/v2/chains`;
  const resp = await fetchWithRetry(url);

  if (!resp.ok) {
    console.error(`[market] DeFiLlama chains fetch failed: ${resp.status}`);
    return [];
  }

  return resp.json() as Promise<DefiLlamaChainTvl[]>;
}

interface DefiLlamaDexVolume {
  name: string;
  total24h: number | null;
  change_1d: number | null;
  chains: string[];
}

interface DefiLlamaDexResponse {
  protocols: DefiLlamaDexVolume[];
}

async function fetchDexVolumes(): Promise<DefiLlamaDexVolume[]> {
  await defillamaLimiter.acquire();
  const url = `${config.defillama.apiBase}/overview/dexs?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true`;
  const resp = await fetchWithRetry(url);

  if (!resp.ok) {
    console.error(`[market] DeFiLlama DEX volumes fetch failed: ${resp.status}`);
    return [];
  }

  const data = (await resp.json()) as DefiLlamaDexResponse;
  return data.protocols ?? [];
}

// --- CoinGecko ---

interface CoinGeckoMarketData {
  id: string;
  symbol: string;
  current_price: number;
  market_cap: number;
  total_volume: number;
  price_change_percentage_24h: number;
}

async function fetchCoinGeckoMarkets(page: number = 1): Promise<CoinGeckoMarketData[]> {
  await coingeckoLimiter.acquire();
  const params = new URLSearchParams({
    vs_currency: "usd",
    order: "market_cap_desc",
    per_page: "100",
    page: String(page),
    sparkline: "false",
  });
  if (config.coingecko.apiKey) {
    params.set("x_cg_demo_api_key", config.coingecko.apiKey);
  }

  const url = `${config.coingecko.apiBase}/coins/markets?${params}`;
  const resp = await fetchWithRetry(url);

  if (!resp.ok) {
    console.error(`[market] CoinGecko markets fetch failed: ${resp.status}`);
    return [];
  }

  return resp.json() as Promise<CoinGeckoMarketData[]>;
}

interface FearGreedData {
  value: string;
  value_classification: string;
  timestamp: string;
}

interface FearGreedResponse {
  data: FearGreedData[];
}

async function fetchFearGreedIndex(): Promise<FearGreedData | null> {
  try {
    const resp = await fetchWithRetry("https://api.alternative.me/fng/?limit=1");
    if (!resp.ok) return null;
    const data = (await resp.json()) as FearGreedResponse;
    return data.data?.[0] ?? null;
  } catch {
    console.error("[market] Fear & Greed Index fetch failed");
    return null;
  }
}

// --- Scan orchestration ---

async function scanTvl(batchId: string): Promise<void> {
  console.log("[market] Fetching TVL data...");
  const protocols = await fetchDefiLlamaProtocols();

  // Store top protocols and all Solana protocols
  const solanaProtocols = protocols.filter((p) => p.chains?.includes("Solana"));
  const topProtocols = protocols.slice(0, 50);
  const combined = new Map<string, DefiLlamaProtocol>();

  for (const p of [...topProtocols, ...solanaProtocols]) {
    combined.set(p.name, p);
  }

  for (const protocol of combined.values()) {
    const chain = protocol.chain || protocol.chains?.[0] || "Multi";
    const chainsStr = protocol.chains?.join(",") ?? chain;
    insertMarketTvl({
      protocol: protocol.name,
      chain,
      chains: chainsStr,
      tvl: protocol.tvl ?? 0,
      change_1d: protocol.change_1d ?? null,
      change_7d: protocol.change_7d ?? null,
    }, batchId);
  }

  console.log(`[market] Stored TVL for ${combined.size} protocols`);
}

async function scanPrices(batchId: string): Promise<void> {
  console.log("[market] Fetching price data...");
  const markets = await fetchCoinGeckoMarkets(1);

  for (const coin of markets) {
    insertMarketPrice({
      coin_id: coin.id,
      symbol: coin.symbol,
      price_usd: coin.current_price,
      market_cap: coin.market_cap,
      volume_24h: coin.total_volume,
      price_change_24h: coin.price_change_percentage_24h,
    }, batchId);
  }

  console.log(`[market] Stored prices for ${markets.length} coins`);
}

async function scanDexVolumes(batchId: string): Promise<void> {
  console.log("[market] Fetching DEX volumes...");
  const dexes = await fetchDexVolumes();

  // Focus on top DEXes and Solana DEXes
  const solanaDexes = dexes.filter((d) => d.chains?.includes("Solana"));
  const topDexes = dexes
    .filter((d) => d.total24h != null)
    .sort((a, b) => (b.total24h ?? 0) - (a.total24h ?? 0))
    .slice(0, 30);

  const combined = new Map<string, DefiLlamaDexVolume>();
  for (const d of [...topDexes, ...solanaDexes]) {
    combined.set(d.name, d);
  }

  for (const dex of combined.values()) {
    if (dex.total24h == null) continue;
    const chain = dex.chains?.includes("Solana") ? "Solana" : dex.chains?.[0] ?? "Multi";
    insertDexVolume({
      protocol: dex.name,
      chain,
      volume_24h: dex.total24h,
    }, batchId);
  }

  console.log(`[market] Stored volumes for ${combined.size} DEXes`);
}

// --- Public API ---

export interface MarketReport {
  date: string;
  fearGreed: { value: number; classification: string } | null;
  solanaEcoTvl: MarketTvlRow[];
  topTvlProtocols: MarketTvlRow[];
  topCoins: MarketPriceRow[];
  dexVolumes: DexVolumeRow[];
  chainTvls: { name: string; tvl: number }[];
}

export async function runMarketScan(): Promise<MarketReport> {
  console.log("[market] Starting market scan...");
  const batchId = newBatchId();

  // Run scans concurrently where possible
  const [fearGreed, chainTvls] = await Promise.all([
    fetchFearGreedIndex(),
    fetchChainTvls(),
  ]);

  // These write to DB so run them; errors in one shouldn't stop others
  const scanResults = await Promise.allSettled([scanTvl(batchId), scanPrices(batchId), scanDexVolumes(batchId)]);

  for (const result of scanResults) {
    if (result.status === "rejected") {
      console.error("[market] Scan subtask failed:", result.reason);
    }
  }

  return generateMarketReport(fearGreed, chainTvls);
}

function generateMarketReport(
  fearGreed: FearGreedData | null,
  chainTvls: DefiLlamaChainTvl[],
): MarketReport {
  const allTvl = getLatestTvl();
  const solanaEcoTvl = getLatestSolanaTvl().slice(0, 20);
  const topTvlProtocols = allTvl.filter((t) => t.tvl > 0).slice(0, 20);
  const topCoins = getLatestPrices().slice(0, 30);
  const dexVolumes = getLatestDexVolumes().slice(0, 20);

  const solanaChain = chainTvls.find((c) => c.name === "Solana");
  const topChains = chainTvls
    .sort((a, b) => b.tvl - a.tvl)
    .slice(0, 15)
    .map((c) => ({ name: c.name, tvl: c.tvl }));

  // Ensure Solana is included
  if (solanaChain && !topChains.find((c) => c.name === "Solana")) {
    topChains.push({ name: solanaChain.name, tvl: solanaChain.tvl });
  }

  return {
    date: new Date().toISOString().split("T")[0],
    fearGreed: fearGreed
      ? { value: parseInt(fearGreed.value), classification: fearGreed.value_classification }
      : null,
    solanaEcoTvl,
    topTvlProtocols,
    topCoins,
    dexVolumes,
    chainTvls: topChains,
  };
}
