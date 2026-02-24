import cron from "node-cron";
import { config } from "./config.js";
import { generateDailyBrief, generateWeeklyMemo, runDataScanOnly } from "./reports/generator.js";
import { closeDb } from "./storage/db.js";

const args = process.argv.slice(2);
const runOnce = args.includes("--once");
const dataOnly = args.includes("--data-only");

async function runDaily(): Promise<void> {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`[main] Daily scan started at ${new Date().toISOString()}`);
  console.log(`${"=".repeat(60)}\n`);

  try {
    const result = dataOnly
      ? await runDataScanOnly()
      : await generateDailyBrief();

    console.log(`\n[main] Daily scan complete.`);
    console.log(`  Data reports: ${result.dataReports.length}`);
    console.log(`  Analysis reports: ${result.analysisReports.length}`);
    for (const path of [...result.dataReports, ...result.analysisReports]) {
      console.log(`  -> ${path}`);
    }
  } catch (error) {
    console.error("[main] Daily scan failed:", error);
  }
}

async function runWeekly(): Promise<void> {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`[main] Weekly memo started at ${new Date().toISOString()}`);
  console.log(`${"=".repeat(60)}\n`);

  try {
    const result = await generateWeeklyMemo();

    console.log(`\n[main] Weekly memo complete.`);
    console.log(`  Data reports: ${result.dataReports.length}`);
    console.log(`  Analysis reports: ${result.analysisReports.length}`);
    for (const path of [...result.dataReports, ...result.analysisReports]) {
      console.log(`  -> ${path}`);
    }
  } catch (error) {
    console.error("[main] Weekly memo failed:", error);
  }
}

async function main(): Promise<void> {
  console.log("Donut Intel Radar 🍩");
  console.log(`Mode: ${runOnce ? "one-shot" : "scheduled"}`);
  console.log(`Data only: ${dataOnly}`);
  console.log(`GitHub token: ${config.github.token ? "set" : "not set"}`);
  console.log(`Anthropic key: ${config.anthropic.apiKey ? "set" : "not set"}`);
  console.log(`CoinGecko key: ${config.coingecko.apiKey ? "set" : "not set"}`);
  console.log("");

  if (runOnce) {
    await runDaily();
    closeDb();
    return;
  }

  // Schedule daily brief
  cron.schedule(config.schedule.dailyBrief, () => {
    runDaily().catch((err) => console.error("[cron] Daily job error:", err));
  });
  console.log(`[cron] Daily brief scheduled: ${config.schedule.dailyBrief}`);

  // Schedule weekly memo
  cron.schedule(config.schedule.weeklyScan, () => {
    runWeekly().catch((err) => console.error("[cron] Weekly job error:", err));
  });
  console.log(`[cron] Weekly memo scheduled: ${config.schedule.weeklyScan}`);

  console.log("\n[main] Scheduler running. Press Ctrl+C to exit.");

  // Graceful shutdown
  process.on("SIGINT", () => {
    console.log("\n[main] Shutting down...");
    closeDb();
    process.exit(0);
  });

  process.on("SIGTERM", () => {
    console.log("\n[main] Shutting down...");
    closeDb();
    process.exit(0);
  });
}

main().catch((error) => {
  console.error("[main] Fatal error:", error);
  closeDb();
  process.exit(1);
});
