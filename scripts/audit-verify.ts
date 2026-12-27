// pnpm audit:verify [club-id ...]: checks each club's audit log hash chain (P0-11).
// Exit 0: every chain intact. 1: a chain is broken. 2: the command could not run.
import { closeDb, listClubIds } from "../src/db/operator.ts";
import { verifyClub } from "../src/lib/audit/verify.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function main(args: string[]): Promise<number> {
  const bad = args.find((a) => !UUID.test(a));
  if (bad !== undefined) {
    console.error(`Not a club ID: ${bad}`);
    return 2;
  }
  let clubIds = args;
  if (clubIds.length === 0) {
    try {
      clubIds = await listClubIds();
    } catch (error) {
      const message = (error as Error).message;
      console.error(/pass club IDs/.test(message) ? `${message}: pnpm audit:verify <club-id> ...` : `Could not list clubs: ${message}`);
      return 2;
    }
  }
  if (clubIds.length === 0) console.log("No clubs to check.");
  const results = [];
  for (const clubId of clubIds) {
    const result = await verifyClub(clubId);
    if (!result && args.length === 0) continue; // deleted since it was listed
    if (!result) {
      console.error(`No club with ID ${clubId}`);
      return 2;
    }
    results.push([clubId, result] as const);
  }
  let broken = false;
  for (const [clubId, result] of results) {
    if (result.ok) {
      console.log(`${clubId}: ${result.count} entries, chain intact`);
    } else {
      broken = true;
      const why = result.problem === "altered" ? "was altered" : "follows a missing entry";
      console.log(`${clubId}: entry ${result.seq} ${why}`);
    }
  }
  return broken ? 1 : 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`Could not check the audit log: ${(error as Error).message}`);
  process.exitCode = 2;
} finally {
  await closeDb().catch(() => {
    process.exitCode = 2;
  });
}
