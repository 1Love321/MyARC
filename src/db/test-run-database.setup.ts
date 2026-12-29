// Unit tests run in a migrated database of their own, dropped when the run ends, so repeated
// runs don't leave clubs behind in the development database (#219).
import { createScratchDatabase } from "./scratch-database.ts";

export default async function setup(): Promise<() => Promise<void>> {
  const scratch = await createScratchDatabase().catch((error: unknown) => {
    if ((error as { code?: string }).code === "42501") {
      throw new Error("Unit tests need a database login that may create databases (CREATEDB): each run uses a database of its own.", { cause: error });
    }
    throw error;
  });
  process.env.DATABASE_URL = scratch.url;
  return () => scratch.drop();
}
