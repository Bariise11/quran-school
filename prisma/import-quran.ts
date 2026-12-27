// Imports the verified Quran reference data. Run it with:  npm run quran:import
//
// Needs two files (see data/reference):
//   quran-data.xml        Tanzil's metadata, kept in the repository
//   quran-com-pages.json  the second source; create it with: npm run quran:fetch-second
// It prints which database it used. If the two sources differ it prints every
// difference and saves nothing.
import "dotenv/config";
import { readFileSync, statSync } from "node:fs";
import { prisma } from "../src/lib/prisma";
import { CrossCheckFailed, importQuranReference } from "../src/lib/quran/import";
import { ReferenceDataError } from "../src/lib/quran/tanzil";

const TANZIL_FILE = "data/reference/quran-data.xml";
const SECOND_FILE = "data/reference/quran-com-pages.json";

async function main(): Promise<number> {
  const [{ name: database }] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  console.log(`Target database: ${database}`);

  const result = await importQuranReference({
    tanzilBytes: readFileSync(TANZIL_FILE),
    secondSourceBytes: readFileSync(SECOND_FILE),
    // When the second-source file was downloaded.
    retrievedAt: statSync(SECOND_FILE).mtime,
  });
  console.log(`${result.status === "imported" ? "Imported" : "Already imported, identical"}: ${result.surahs} surahs, ${result.ayahs} ayahs.`);
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    if (error instanceof CrossCheckFailed || error instanceof ReferenceDataError) {
      console.error("STOPPED. Nothing was saved.\n" + error.message);
    } else {
      console.error("Import failed:", error instanceof Error ? error.message : error);
    }
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
