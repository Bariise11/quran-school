// Downloads the page and juz of every ayah from a SECOND, independent source
// (the Quran Foundation's public API, api.quran.com) so the Tanzil data can be
// cross-checked. Run it with:  npm run quran:fetch-second
//
// It stores NUMBERS ONLY (page and juz per ayah). No Quran text is requested or
// saved. The result is written to data/reference/quran-com-pages.json.
import { writeFileSync } from "node:fs";

const BASE = "https://api.quran.com/api/v4/verses/by_chapter";
const OUT = "data/reference/quran-com-pages.json";

type Verse = { verse_key: string; page_number: number; juz_number: number };
type PageOfResults = { verses: Verse[]; pagination: { next_page: number | null } };

async function getJson(url: string): Promise<PageOfResults> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return (await response.json()) as PageOfResults;
    } catch (error) {
      if (attempt === 4) throw new Error(`Could not fetch ${url}: ${String(error)}`);
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
  throw new Error("unreachable");
}

async function main(): Promise<void> {
  // chapters["2"][0] is [page, juz] of ayah 2:1, and so on, in ayah order.
  const chapters: Record<string, [number, number][]> = {};
  for (let surah = 1; surah <= 114; surah++) {
    const rows: [number, number][] = [];
    let next: number | null = 1;
    while (next !== null) {
      const body: PageOfResults = await getJson(`${BASE}/${surah}?per_page=50&page=${next}&fields=verse_key`);
      for (const verse of body.verses) {
        const [s, a] = verse.verse_key.split(":").map(Number);
        if (s !== surah || a !== rows.length + 1) {
          throw new Error(`Unexpected order: got ${verse.verse_key} after ${rows.length} ayahs of surah ${surah}`);
        }
        rows.push([verse.page_number, verse.juz_number]);
      }
      next = body.pagination.next_page;
    }
    chapters[String(surah)] = rows;
  }
  const result = {
    source: "Quran Foundation API v4 (api.quran.com), /verses/by_chapter",
    note: "Numbers only. chapters[surah][ayah-1] = [page, juz].",
    fetchedAt: new Date().toISOString(),
    chapters,
  };
  writeFileSync(OUT, JSON.stringify(result) + "\n", "utf8");
  const total = Object.values(chapters).reduce((sum, rows) => sum + rows.length, 0);
  console.log(`Saved ${total} ayahs in ${Object.keys(chapters).length} chapters to ${OUT}`);
}

main().catch((error) => {
  console.error(String(error));
  process.exit(1);
});
