// Reads Tanzil's metadata file (quran-data.xml) and works out, for every ayah,
// which mushaf page (1-604) and which juz (1-30) it is on.
//
// The file contains NO Quran text. It lists where each surah, page and juz
// STARTS. An ayah belongs to the last page (and juz) that started at or before it.

export type SurahInfo = { number: number; ayahCount: number; nameLatin: string; nameEnglish: string };
export type StartPoint = { index: number; surah: number; ayah: number };
export type TanzilData = { surahs: SurahInfo[]; pageStarts: StartPoint[]; juzStarts: StartPoint[] };
export type AyahRow = { surah: number; ayah: number; page: number; juz: number };

// Thrown when the data is not what we expect. `problems` lists every reason.
export class ReferenceDataError extends Error {
  constructor(public readonly problems: string[]) {
    super(`The Quran reference data was refused:\n- ${problems.join("\n- ")}`);
    this.name = "ReferenceDataError";
  }
}

function attributes(tag: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of tag.matchAll(/([\w-]+)="([^"]*)"/g)) result[match[1]] = match[2];
  return result;
}

function tags(xml: string, name: string): Record<string, string>[] {
  return [...xml.matchAll(new RegExp(`<${name}\\s([^>]*?)/?>`, "g"))].map((m) => attributes(m[1]));
}

const whole = (value: string | undefined): number => (/^\d+$/.test(value ?? "") ? Number(value) : NaN);

export function parseTanzil(xml: string): TanzilData {
  const problems: string[] = [];

  const surahs: SurahInfo[] = tags(xml, "sura").map((t) => ({
    number: whole(t.index),
    ayahCount: whole(t.ayas),
    nameLatin: t.tname ?? "",
    nameEnglish: t.ename ?? "",
  }));
  const toStart = (t: Record<string, string>): StartPoint => ({
    index: whole(t.index),
    surah: whole(t.sura),
    ayah: whole(t.aya),
  });
  const pageStarts = tags(xml, "page").map(toStart);
  const juzStarts = tags(xml, "juz").map(toStart);

  if (surahs.length !== 114) problems.push(`expected 114 surahs, found ${surahs.length}`);
  if (pageStarts.length !== 604) problems.push(`expected 604 pages, found ${pageStarts.length}`);
  if (juzStarts.length !== 30) problems.push(`expected 30 juz, found ${juzStarts.length}`);

  surahs.forEach((s, i) => {
    if (s.number !== i + 1) problems.push(`surah number ${s.number} at position ${i + 1}`);
    if (!(s.ayahCount >= 1 && s.ayahCount <= 286)) problems.push(`surah ${i + 1}: bad ayah count ${s.ayahCount}`);
    if (!s.nameLatin || !s.nameEnglish) problems.push(`surah ${i + 1}: a name is missing`);
  });

  const countOf = (n: number) => surahs[n - 1]?.ayahCount ?? 0;
  for (const [label, starts] of [["page", pageStarts], ["juz", juzStarts]] as const) {
    starts.forEach((p, i) => {
      if (p.index !== i + 1) problems.push(`${label} number ${p.index} at position ${i + 1}`);
      if (!(p.surah >= 1 && p.surah <= 114 && p.ayah >= 1 && p.ayah <= countOf(p.surah))) {
        problems.push(`${label} ${i + 1} starts at ${p.surah}:${p.ayah}, which is not an ayah`);
      } else if (i > 0) {
        const before = starts[i - 1];
        if (p.surah * 1000 + p.ayah <= before.surah * 1000 + before.ayah) {
          problems.push(`${label} ${i + 1} does not start after ${label} ${i}`);
        }
      }
    });
    if (starts[0] && (starts[0].surah !== 1 || starts[0].ayah !== 1)) {
      problems.push(`${label} 1 must start at 1:1, it starts at ${starts[0].surah}:${starts[0].ayah}`);
    }
  }

  if (problems.length > 0) throw new ReferenceDataError(problems);
  return { surahs, pageStarts, juzStarts };
}

// One row for each of the 6,236 ayahs, in order.
export function buildAyahRows(data: TanzilData): AyahRow[] {
  const rows: AyahRow[] = [];
  let page = 0;
  let juz = 0;
  for (const surah of data.surahs) {
    for (let ayah = 1; ayah <= surah.ayahCount; ayah++) {
      const here = surah.number * 1000 + ayah;
      while (page < 604 && data.pageStarts[page].surah * 1000 + data.pageStarts[page].ayah <= here) page++;
      while (juz < 30 && data.juzStarts[juz].surah * 1000 + data.juzStarts[juz].ayah <= here) juz++;
      rows.push({ surah: surah.number, ayah, page, juz });
    }
  }
  return rows;
}
