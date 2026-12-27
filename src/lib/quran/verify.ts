// Checks on the reference data before it is saved: facts that are known
// independently of any download, and a comparison with a second source.
// Neither check ever "fixes" anything. A difference is reported, and the import stops.

import type { AyahRow, TanzilData } from "./tanzil";

const key = (surah: number, ayah: number) => surah * 1000 + ayah;

// Well-known facts, checked against the data. They do not come from either source.
// Each juz and page below starts at the given ayah.
const KNOWN_JUZ_STARTS: [juz: number, surah: number, ayah: number][] = [
  [2, 2, 142],
  [3, 2, 253],
  [15, 17, 1],
  [29, 67, 1],
  [30, 78, 1],
];
const KNOWN_PAGE_STARTS: [page: number, surah: number, ayah: number][] = [
  [2, 2, 1],
  [50, 3, 1],
  [604, 112, 1],
];

export function checkKnownFacts(data: TanzilData, rows: AyahRow[]): string[] {
  const problems: string[] = [];
  if (data.surahs.length !== 114) problems.push(`${data.surahs.length} surahs instead of 114`);
  if (rows.length !== 6236) problems.push(`${rows.length} ayahs instead of 6236`);
  if (data.surahs[0]?.ayahCount !== 7) problems.push("surah 1 should have 7 ayahs");
  if (data.surahs[1]?.ayahCount !== 286) problems.push("surah 2 should have 286 ayahs");
  if (data.surahs[113]?.ayahCount !== 6) problems.push("surah 114 should have 6 ayahs");

  const firstOf = (field: "page" | "juz", value: number) => rows.find((r) => r[field] === value);
  for (const [juz, surah, ayah] of KNOWN_JUZ_STARTS) {
    const first = firstOf("juz", juz);
    if (first?.surah !== surah || first?.ayah !== ayah) {
      problems.push(`juz ${juz} should start at ${surah}:${ayah}, it starts at ${first?.surah}:${first?.ayah}`);
    }
  }
  for (const [page, surah, ayah] of KNOWN_PAGE_STARTS) {
    const first = firstOf("page", page);
    if (first?.surah !== surah || first?.ayah !== ayah) {
      problems.push(`page ${page} should start at ${surah}:${ayah}, it starts at ${first?.surah}:${first?.ayah}`);
    }
  }
  // Every page and every juz must contain at least one ayah.
  for (let page = 1; page <= 604; page++) if (!firstOf("page", page)) problems.push(`page ${page} has no ayah`);
  for (let juz = 1; juz <= 30; juz++) if (!firstOf("juz", juz)) problems.push(`juz ${juz} has no ayah`);
  return problems;
}

// What the second source says: chapters["2"][0] is [page, juz] of ayah 2:1.
export type SecondSource = { chapters: Record<string, [number, number][]> };

export type Difference = {
  surah: number;
  ayah: number | null; // null = the surah's ayah count differs
  what: "ayah_count" | "page" | "juz" | "missing_in_second_source" | "missing_in_tanzil";
  tanzil: number | null;
  second: number | null;
};

export function compareWithSecondSource(data: TanzilData, rows: AyahRow[], second: SecondSource): Difference[] {
  const differences: Difference[] = [];
  const bySurah = new Map<number, AyahRow[]>();
  for (const row of rows) bySurah.set(row.surah, [...(bySurah.get(row.surah) ?? []), row]);

  for (const surah of data.surahs) {
    const theirs = second.chapters[String(surah.number)] ?? [];
    if (theirs.length !== surah.ayahCount) {
      differences.push({ surah: surah.number, ayah: null, what: "ayah_count", tanzil: surah.ayahCount, second: theirs.length });
    }
    const ours = bySurah.get(surah.number) ?? [];
    for (let i = 0; i < Math.max(ours.length, theirs.length); i++) {
      const mine = ours[i];
      const other = theirs[i];
      if (!other) {
        differences.push({ surah: surah.number, ayah: i + 1, what: "missing_in_second_source", tanzil: mine.page, second: null });
      } else if (!mine) {
        differences.push({ surah: surah.number, ayah: i + 1, what: "missing_in_tanzil", tanzil: null, second: other[0] });
      } else {
        if (mine.page !== other[0]) differences.push({ surah: surah.number, ayah: i + 1, what: "page", tanzil: mine.page, second: other[0] });
        if (mine.juz !== other[1]) differences.push({ surah: surah.number, ayah: i + 1, what: "juz", tanzil: mine.juz, second: other[1] });
      }
    }
  }
  // A surah the second source has but Tanzil does not.
  for (const name of Object.keys(second.chapters)) {
    if (!(Number(name) >= 1 && Number(name) <= data.surahs.length)) {
      differences.push({ surah: Number(name), ayah: null, what: "missing_in_tanzil", tanzil: null, second: second.chapters[name].length });
    }
  }
  return differences.sort((a, b) => key(a.surah, a.ayah ?? 0) - key(b.surah, b.ayah ?? 0));
}

export function describeDifference(d: Difference): string {
  const where = d.ayah === null ? `surah ${d.surah}` : `${d.surah}:${d.ayah}`;
  const what = d.what.replaceAll("_", " ");
  return `${where}: ${what} (Tanzil: ${d.tanzil ?? "none"}, second source: ${d.second ?? "none"})`;
}
