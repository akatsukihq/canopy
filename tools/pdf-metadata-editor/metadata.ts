export type MetadataFields = {
  readonly title: string;
  readonly author: string;
  readonly subject: string;
  readonly keywords: string;
  readonly creator: string;
  readonly producer: string;
  readonly creationDate: string;
  readonly modificationDate: string;
};

export type PdfMetadataSettings = MetadataFields & {
  readonly stripAll: boolean;
};

export const EMPTY_METADATA: MetadataFields = {
  title: "",
  author: "",
  subject: "",
  keywords: "",
  creator: "",
  producer: "",
  creationDate: "",
  modificationDate: "",
};

export const METADATA_KEYS: readonly (keyof MetadataFields)[] = [
  "title",
  "author",
  "subject",
  "keywords",
  "creator",
  "producer",
  "creationDate",
  "modificationDate",
];

const ISO_DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatPdfDateToInput(date: Date | undefined): string {
  if (!date || Number.isNaN(date.getTime())) return "";
  const year = date.getUTCFullYear();
  if (year < 1900 || year > 9999) return "";
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function parseDateSetting(value: unknown): Date | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const match = ISO_DATE_ONLY.exec(trimmed);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    if (
      !Number.isNaN(date.getTime()) &&
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    ) {
      return date;
    }
    return undefined;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

export function parseKeywordsList(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  return raw
    .split(/[,;\n]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export function formatKeywordsList(raw: string | undefined): string {
  if (!raw) return "";
  return parseKeywordsList(raw).join(", ");
}

export function normalizeMetadataFields(raw: Partial<Record<keyof MetadataFields, unknown>>): MetadataFields {
  return {
    title: typeof raw.title === "string" ? raw.title.trim() : "",
    author: typeof raw.author === "string" ? raw.author.trim() : "",
    subject: typeof raw.subject === "string" ? raw.subject.trim() : "",
    keywords: typeof raw.keywords === "string" ? raw.keywords.trim() : "",
    creator: typeof raw.creator === "string" ? raw.creator.trim() : "",
    producer: typeof raw.producer === "string" ? raw.producer.trim() : "",
    creationDate: typeof raw.creationDate === "string" ? raw.creationDate.trim() : "",
    modificationDate: typeof raw.modificationDate === "string" ? raw.modificationDate.trim() : "",
  };
}

export function summarizeMetadataDiff(
  before: MetadataFields,
  after: MetadataFields,
  stripAll: boolean,
): { readonly updated: number; readonly cleared: number; readonly populatedBefore: number } {
  let populatedBefore = 0;
  let updated = 0;
  let cleared = 0;

  for (const key of METADATA_KEYS) {
    const prev = before[key].trim();
    const next = stripAll ? "" : after[key].trim();
    if (prev.length > 0) populatedBefore += 1;
    if (prev !== next) {
      if (next.length === 0 && prev.length > 0) {
        cleared += 1;
      } else {
        updated += 1;
      }
    }
  }
  return { updated, cleared, populatedBefore };
}
