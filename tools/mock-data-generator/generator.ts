/**
 * Deterministic seeded multi-table mock data generator engine.
 * Uses FNV-1a seed hashing + Mulberry32 PRNG for fast, 100% reproducible generation
 * capable of producing 50,000+ rows in milliseconds.
 */
import {
  clampNullPercent,
  clampRowCount,
  computeColumnStats,
  parseFkTarget,
  topologicalSortTables,
  type CellValue,
  type ColumnSpec,
  type GeneratedDataset,
  type GeneratedRow,
  type GeneratedTable,
  type MockSchema,
  type TableSpec,
} from "./schema.ts";

export type Prng = () => number;

export interface GenerateDatasetOptions {
  readonly targetTableNames?: readonly string[];
  readonly skipStats?: boolean;
  readonly maxRowsPerTable?: number;
  readonly maxStringLength?: number;
}

const DEFAULT_MAX_REGEX_LENGTH = 256;
const MAX_REGEX_DEPTH = 32;
const MAX_SENTENCE_WORDS = 50;
const MAX_PARAGRAPH_SENTENCES = 10;

/** FNV-1a 32-bit string hash for deterministic seed derivation. */
export function hashSeed(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Fast, high-quality deterministic Mulberry32 PRNG returning floats in [0, 1). */
export function createPrng(seed: string | number): Prng {
  let state = typeof seed === "number" ? seed >>> 0 : hashSeed(seed);
  if (state === 0) state = 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: Prng, min: number, max: number): number {
  if (max <= min) return min;
  return min + Math.floor(rng() * (max - min + 1));
}

function pick<T>(rng: Prng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

// ---------------------------------------------------------------------------
// Curated realistic datasets
// ---------------------------------------------------------------------------

const FIRST_NAMES = [
  "Aarav",
  "Amina",
  "Ananya",
  "Aria",
  "Benjamin",
  "Camila",
  "Chloe",
  "Claire",
  "Daniel",
  "Devon",
  "Elena",
  "Elias",
  "Emma",
  "Ethan",
  "Farah",
  "Gabriel",
  "Grace",
  "Hana",
  "Hannah",
  "Haruto",
  "Ibrahim",
  "Isabella",
  "Jacob",
  "Jada",
  "James",
  "Jonas",
  "Julian",
  "Kaito",
  "Kavya",
  "Kenji",
  "Layla",
  "Leo",
  "Liam",
  "Linnea",
  "Lucas",
  "Mateo",
  "Maya",
  "Mei",
  "Mia",
  "Mina",
  "Nadia",
  "Nathan",
  "Noah",
  "Nora",
  "Oliver",
  "Olivia",
  "Omar",
  "Priya",
  "Quinn",
  "Rafael",
  "Rohan",
  "Rowan",
  "Sana",
  "Samuel",
  "Sara",
  "Sebastian",
  "Sienna",
  "Sofia",
  "Soren",
  "Tessa",
  "Theo",
  "Vikram",
  "Yuki",
  "Zara",
] as const;

const LAST_NAMES = [
  "Abadi",
  "Alvarez",
  "Andersson",
  "Bauer",
  "Bennett",
  "Bhat",
  "Brooks",
  "Campbell",
  "Castillo",
  "Chandra",
  "Chen",
  "Cho",
  "Clark",
  "Collins",
  "Costa",
  "Cruz",
  "Das",
  "Delgado",
  "Desai",
  "Diaz",
  "Dubois",
  "Edwards",
  "Evans",
  "Fischer",
  "Flores",
  "Foster",
  "Garcia",
  "Gomez",
  "Grant",
  "Gray",
  "Gupta",
  "Haddad",
  "Hall",
  "Hansen",
  "Hayes",
  "Henderson",
  "Hernandez",
  "Howard",
  "Huang",
  "Hughes",
  "Ito",
  "Jansen",
  "Jenkins",
  "Jensen",
  "Kapoor",
  "Keller",
  "Kim",
  "Kobayashi",
  "Kowalski",
  "Kumar",
  "Laurent",
  "Lee",
  "Lewis",
  "Li",
  "Lin",
  "Lindqvist",
  "Lopez",
  "Martin",
  "Martinez",
  "Mehta",
  "Mendoza",
  "Meyer",
  "Miller",
  "Mitchell",
  "Morales",
  "Moreau",
  "Morgan",
  "Morris",
  "Murphy",
  "Nair",
  "Nakamura",
  "Nelson",
  "Nguyen",
  "Novak",
  "Okafor",
  "Ortiz",
  "Park",
  "Patel",
  "Pereira",
  "Perez",
  "Peterson",
  "Phillips",
  "Powell",
  "Price",
  "Ramirez",
  "Rao",
  "Reed",
  "Reyes",
  "Richardson",
  "Rivera",
  "Roberts",
  "Robinson",
  "Ross",
  "Rossi",
  "Saito",
  "Sanchez",
  "Sanders",
  "Sato",
  "Schmidt",
  "Schneider",
  "Shah",
  "Sharma",
  "Silva",
  "Singh",
  "Smith",
  "Sorensen",
  "Stewart",
  "Sullivan",
  "Suzuki",
  "Takahashi",
  "Tan",
  "Taylor",
  "Thomas",
  "Thompson",
  "Torres",
  "Turner",
  "Vargas",
  "Verma",
  "Wagner",
  "Walker",
  "Wang",
  "Ward",
  "Watson",
  "Weber",
  "White",
  "Williams",
  "Wilson",
  "Wong",
  "Wright",
  "Wu",
  "Yamamoto",
  "Yang",
  "Young",
  "Zhang",
  "Zhou",
  "Zimmermann",
] as const;

const EMAIL_DOMAINS = [
  "gmail.com",
  "outlook.com",
  "proton.me",
  "icloud.com",
  "fastmail.com",
  "acme.io",
  "northstar.dev",
  "veridian.co",
  "helio.app",
  "kestrel.cloud",
  "meridian.systems",
  "solstice.tech",
  "cobalt.works",
  "harbor.ai",
] as const;

const COMPANY_PREFIXES = [
  "Northstar",
  "Veridian",
  "Kestrel",
  "Meridian",
  "Helio",
  "Cobalt",
  "Aether",
  "Solstice",
  "Harbor",
  "Lumen",
  "Redwood",
  "Stratos",
  "Beacon",
  "Vanguard",
  "Summit",
  "Cascade",
  "Cinder",
  "Quarry",
  "Boreal",
  "Keystone",
  "Osprey",
  "Vector",
  "Trellis",
  "Canopy",
  "Atlas",
  "Vertex",
  "Horizon",
  "Granite",
  "Pulse",
  "Lattice",
  "Timber",
  "Signal",
  "Anchor",
  "Drift",
  "Foundry",
  "Prism",
] as const;

const COMPANY_SUFFIXES = [
  "Systems",
  "Labs",
  "Cloud",
  "Analytics",
  "Technologies",
  "Logistics",
  "Health",
  "Financial",
  "Dynamics",
  "Robotics",
  "Networks",
  "Studios",
  "Digital",
  "Ventures",
  "Commerce",
  "Security",
  "Data",
  "Solutions",
  "Group",
  "Interactive",
  "Bio",
  "Energy",
] as const;

const JOB_TITLES = [
  "Staff Software Engineer",
  "Senior Backend Engineer",
  "Frontend Architect",
  "Product Manager",
  "Principal Designer",
  "Engineering Manager",
  "Data Scientist",
  "DevOps Engineer",
  "Site Reliability Engineer",
  "Security Analyst",
  "Machine Learning Engineer",
  "QA Automation Lead",
  "Solutions Architect",
  "Customer Success Manager",
  "Account Executive",
  "VP of Engineering",
  "Head of Product",
  "Operations Director",
  "Financial Controller",
  "Technical Writer",
  "Database Administrator",
  "Platform Engineer",
  "Growth Marketing Lead",
  "Support Specialist",
  "Revenue Operations Analyst",
] as const;

const CITIES = [
  "San Francisco",
  "New York",
  "Austin",
  "Seattle",
  "Chicago",
  "Boston",
  "Denver",
  "Toronto",
  "Vancouver",
  "London",
  "Manchester",
  "Berlin",
  "Munich",
  "Amsterdam",
  "Paris",
  "Dublin",
  "Zurich",
  "Stockholm",
  "Madrid",
  "Lisbon",
  "Milan",
  "Warsaw",
  "Singapore",
  "Tokyo",
  "Osaka",
  "Seoul",
  "Bengaluru",
  "Mumbai",
  "Hyderabad",
  "Sydney",
  "Melbourne",
  "Auckland",
  "Dubai",
  "Sao Paulo",
  "Mexico City",
  "Nairobi",
] as const;

const COUNTRIES = [
  "United States",
  "Canada",
  "United Kingdom",
  "Germany",
  "Netherlands",
  "France",
  "Ireland",
  "Switzerland",
  "Sweden",
  "Spain",
  "Portugal",
  "Italy",
  "Poland",
  "Singapore",
  "Japan",
  "South Korea",
  "India",
  "Australia",
  "New Zealand",
  "United Arab Emirates",
  "Brazil",
  "Mexico",
  "Norway",
  "Denmark",
  "Finland",
] as const;

const STREET_NAMES = [
  "Market",
  "Mission",
  "Cedar",
  "Maple",
  "Oak",
  "Pine",
  "Highland",
  "Harbor",
  "Lakeview",
  "Meadow",
  "Sunset",
  "Parkside",
  "River",
  "Chestnut",
  "Walnut",
  "Franklin",
  "Harrison",
  "Fremont",
  "Beacon",
  "Prospect",
  "Sycamore",
  "Alder",
  "Birch",
  "Willow",
  "Clarendon",
  "Kensington",
  "Victoria",
  "Broadway",
  "Union",
] as const;

const STREET_TYPES = ["St", "Ave", "Blvd", "Rd", "Ln", "Dr", "Way", "Ct", "Pl"] as const;

const SLUG_ADJECTIVES = [
  "amber",
  "brisk",
  "clear",
  "cobalt",
  "crisp",
  "delta",
  "eager",
  "fast",
  "golden",
  "harbor",
  "indigo",
  "lucid",
  "modern",
  "nimble",
  "polar",
  "prime",
  "quiet",
  "rapid",
  "silver",
  "solar",
  "steady",
  "swift",
  "tidal",
  "vivid",
] as const;

const SLUG_NOUNS = [
  "api",
  "atlas",
  "bridge",
  "canvas",
  "cluster",
  "compass",
  "core",
  "engine",
  "fabric",
  "gateway",
  "grid",
  "index",
  "ledger",
  "mesh",
  "node",
  "orbit",
  "pipeline",
  "portal",
  "pulse",
  "queue",
  "relay",
  "router",
  "studio",
  "vault",
] as const;

const URL_PATHS = [
  "docs",
  "api",
  "projects",
  "reports",
  "workspace",
  "billing",
  "releases",
  "guides",
  "status",
  "insights",
  "catalog",
  "settings",
  "webhooks",
  "teams",
] as const;

const SENTENCE_WORDS = [
  "analytics",
  "architecture",
  "automated",
  "benchmark",
  "cache",
  "cluster",
  "column",
  "compiler",
  "consistent",
  "customer",
  "dashboard",
  "database",
  "delivery",
  "deployment",
  "deterministic",
  "distributed",
  "endpoint",
  "event",
  "export",
  "fixture",
  "gateway",
  "health",
  "index",
  "ingestion",
  "instance",
  "integrity",
  "latency",
  "ledger",
  "metric",
  "migration",
  "module",
  "monitor",
  "network",
  "order",
  "payload",
  "pipeline",
  "platform",
  "policy",
  "preview",
  "primary",
  "query",
  "queue",
  "record",
  "region",
  "relation",
  "release",
  "replica",
  "request",
  "response",
  "retention",
  "routing",
  "runtime",
  "schema",
  "search",
  "service",
  "session",
  "snapshot",
  "storage",
  "stream",
  "summary",
  "sync",
  "table",
  "telemetry",
  "tenant",
  "throughput",
  "timeline",
  "token",
  "trace",
  "transaction",
  "validation",
  "webhook",
  "worker",
  "workflow",
] as const;

const CROCKFORD_BASE32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const HEX_CHARS = "0123456789abcdef";

// ---------------------------------------------------------------------------
// Regex AST Parser & Deterministic Generator
// ---------------------------------------------------------------------------

type RegexNode =
  | { readonly kind: "literal"; readonly text: string }
  | { readonly kind: "charset"; readonly chars: string }
  | { readonly kind: "concat"; readonly items: readonly RegexNode[] }
  | { readonly kind: "alt"; readonly branches: readonly RegexNode[] }
  | { readonly kind: "repeat"; readonly node: RegexNode; readonly min: number; readonly max: number };

const DIGITS = "0123456789";
const WORD_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_";
const PRINTABLE_SAFE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.";
const NON_DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-";

function expandCharClass(pattern: string, startIndex: number): { chars: string; nextIndex: number } {
  let i = startIndex + 1; // skip '['
  let negated = false;
  if (i < pattern.length && pattern[i] === "^") {
    negated = true;
    i++;
  }
  const chars: string[] = [];
  while (i < pattern.length && pattern[i] !== "]") {
    let ch = pattern[i];
    if (ch === "\\" && i + 1 < pattern.length) {
      const next = pattern[i + 1];
      i += 2;
      if (next === "d") {
        chars.push(...DIGITS);
        continue;
      }
      if (next === "w") {
        chars.push(...WORD_CHARS);
        continue;
      }
      if (next === "s") {
        chars.push(" ");
        continue;
      }
      ch = next;
    } else {
      i++;
    }

    if (i + 1 < pattern.length && pattern[i] === "-" && pattern[i + 1] !== "]") {
      let endCh = pattern[i + 1];
      i += 2;
      if (endCh === "\\" && i < pattern.length) {
        endCh = pattern[i];
        i++;
      }
      const fromCode = ch.charCodeAt(0);
      const toCode = endCh.charCodeAt(0);
      const lo = Math.min(fromCode, toCode);
      const hi = Math.max(fromCode, toCode);
      for (let c = lo; c <= hi && chars.length < 256; c++) {
        chars.push(String.fromCharCode(c));
      }
    } else {
      chars.push(ch);
    }
  }
  if (i < pattern.length && pattern[i] === "]") i++;

  let resolved = chars.join("");
  if (negated) {
    const excluded = new Set(chars);
    resolved = [...PRINTABLE_SAFE].filter((c) => !excluded.has(c)).join("");
  }
  return { chars: resolved || "a", nextIndex: i };
}

function parseRegexAst(rawPattern: string): RegexNode {
  // Strip optional leading/trailing anchors or JS slashes
  let pattern = rawPattern.trim();
  if (pattern.length >= 2 && pattern.startsWith("/") && pattern.endsWith("/")) {
    pattern = pattern.slice(1, -1);
  }
  if (pattern.startsWith("^")) pattern = pattern.slice(1);
  if (pattern.endsWith("$") && !pattern.endsWith("\\$")) pattern = pattern.slice(0, -1);
  if (!pattern) return { kind: "literal", text: "" };

  let pos = 0;

  function parseAlternation(depth: number): RegexNode {
    const branches: RegexNode[] = [parseConcat(depth)];
    while (pos < pattern.length && pattern[pos] === "|") {
      pos++;
      branches.push(parseConcat(depth));
    }
    return branches.length === 1 ? branches[0] : { kind: "alt", branches };
  }

  function parseConcat(depth: number): RegexNode {
    const items: RegexNode[] = [];
    while (pos < pattern.length && pattern[pos] !== "|" && pattern[pos] !== ")") {
      const atom = parseAtom(depth);
      if (!atom) break;
      const quantified = parseQuantifier(atom);
      items.push(quantified);
    }
    if (items.length === 0) return { kind: "literal", text: "" };
    if (items.length === 1) return items[0];
    return { kind: "concat", items };
  }

  function parseAtom(depth: number): RegexNode | null {
    if (pos >= pattern.length) return null;
    const ch = pattern[pos];

    if (ch === "(") {
      pos++;
      if (pattern.slice(pos, pos + 2) === "?:") {
        pos += 2;
      }
      if (depth >= MAX_REGEX_DEPTH) {
        let skippedDepth = 1;
        while (pos < pattern.length && skippedDepth > 0) {
          if (pattern[pos] === "\\") {
            pos += 2;
            continue;
          }
          if (pattern[pos] === "(") skippedDepth++;
          else if (pattern[pos] === ")") skippedDepth--;
          pos++;
        }
        return { kind: "literal", text: "" };
      }
      const inner = parseAlternation(depth + 1);
      if (pos < pattern.length && pattern[pos] === ")") pos++;
      return inner;
    }

    if (ch === "[") {
      const { chars, nextIndex } = expandCharClass(pattern, pos);
      pos = nextIndex;
      return { kind: "charset", chars };
    }

    if (ch === "\\") {
      pos++;
      if (pos >= pattern.length) return { kind: "literal", text: "\\" };
      const esc = pattern[pos++];
      if (esc === "d") return { kind: "charset", chars: DIGITS };
      if (esc === "D") return { kind: "charset", chars: NON_DIGITS };
      if (esc === "w") return { kind: "charset", chars: WORD_CHARS };
      if (esc === "W") return { kind: "charset", chars: "-._!@#" };
      if (esc === "s") return { kind: "literal", text: " " };
      if (esc === "t") return { kind: "literal", text: "\t" };
      if (esc === "n") return { kind: "literal", text: "\n" };
      return { kind: "literal", text: esc };
    }

    if (ch === ".") {
      pos++;
      return { kind: "charset", chars: PRINTABLE_SAFE };
    }

    pos++;
    return { kind: "literal", text: ch };
  }

  function parseQuantifier(atom: RegexNode): RegexNode {
    if (pos >= pattern.length) return atom;
    const ch = pattern[pos];
    if (ch === "?") {
      pos++;
      if (pattern[pos] === "?") pos++;
      return { kind: "repeat", node: atom, min: 0, max: 1 };
    }
    if (ch === "*") {
      pos++;
      if (pattern[pos] === "?") pos++;
      return { kind: "repeat", node: atom, min: 0, max: 4 };
    }
    if (ch === "+") {
      pos++;
      if (pattern[pos] === "?") pos++;
      return { kind: "repeat", node: atom, min: 1, max: 5 };
    }
    if (ch === "{") {
      const match = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(pos));
      if (match) {
        pos += match[0].length;
        if (pattern[pos] === "?") pos++;
        const min = Math.min(64, Number.parseInt(match[1], 10));
        let max = min;
        if (match[2] !== undefined) {
          max = match[2] === "" ? Math.min(64, min + 4) : Math.min(64, Math.max(min, Number.parseInt(match[2], 10)));
        }
        return { kind: "repeat", node: atom, min, max };
      }
    }
    return atom;
  }

  return parseAlternation(0);
}

function evalRegexAst(node: RegexNode, rng: Prng, budget: { remaining: number }): string {
  if (budget.remaining <= 0) return "";
  switch (node.kind) {
    case "literal": {
      if (node.text.length <= budget.remaining) {
        budget.remaining -= node.text.length;
        return node.text;
      }
      const sliced = node.text.slice(0, budget.remaining);
      budget.remaining = 0;
      return sliced;
    }
    case "charset": {
      const ch = node.chars[Math.floor(rng() * node.chars.length)] ?? "";
      if (ch.length > 0) budget.remaining -= ch.length;
      return ch;
    }
    case "concat": {
      let out = "";
      for (let i = 0; i < node.items.length && budget.remaining > 0; i++) {
        out += evalRegexAst(node.items[i], rng, budget);
      }
      return out;
    }
    case "alt":
      return evalRegexAst(node.branches[Math.floor(rng() * node.branches.length)], rng, budget);
    case "repeat": {
      const times = randInt(rng, node.min, node.max);
      let out = "";
      for (let i = 0; i < times && budget.remaining > 0; i++) {
        out += evalRegexAst(node.node, rng, budget);
      }
      return out;
    }
  }
}

export function generateFromRegex(pattern: string, rng: Prng, maxLength = DEFAULT_MAX_REGEX_LENGTH): string {
  const safeMax = Number.isFinite(maxLength) ? Math.max(1, Math.floor(maxLength)) : DEFAULT_MAX_REGEX_LENGTH;
  const ast = parseRegexAst(pattern);
  return evalRegexAst(ast, rng, { remaining: safeMax });
}

// ---------------------------------------------------------------------------
// Option parsers (compiled once per column)
// ---------------------------------------------------------------------------

function parseNumericRange(
  raw: string,
  defaultMin: number,
  defaultMax: number,
): { min: number; max: number; extra?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { min: defaultMin, max: defaultMax };
  const [rangePart, extraPart] = trimmed.split(",").map((s) => s.trim());
  const sepMatch = /^(-?\d+(?:\.\d+)?)\s*(?:\.\.|-)\s*(-?\d+(?:\.\d+)?)$/.exec(rangePart ?? "");
  if (sepMatch) {
    const a = Number(sepMatch[1]);
    const b = Number(sepMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { min: Math.min(a, b), max: Math.max(a, b), extra: extraPart };
    }
  }
  const single = Number(rangePart);
  if (Number.isFinite(single)) {
    return { min: single, max: Math.max(single, defaultMax), extra: extraPart };
  }
  return { min: defaultMin, max: defaultMax, extra: extraPart };
}

interface WeightedOption {
  readonly value: string | number;
  readonly cumWeight: number;
}

function compileWeightedEnum(raw: string): { entries: readonly WeightedOption[]; totalWeight: number } {
  const parts = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return { entries: [{ value: "default", cumWeight: 1 }], totalWeight: 1 };
  }

  const parsed: { rawValue: string; weight: number }[] = [];
  for (const part of parts) {
    const colonIdx = part.lastIndexOf(":");
    if (colonIdx > 0) {
      const weightCandidate = Number(part.slice(colonIdx + 1).trim());
      if (Number.isFinite(weightCandidate) && weightCandidate > 0) {
        parsed.push({ rawValue: part.slice(0, colonIdx).trim(), weight: weightCandidate });
        continue;
      }
    }
    parsed.push({ rawValue: part, weight: 1 });
  }

  const allIntegers = parsed.every((p) => /^-?\d+$/.test(p.rawValue));
  let cumulative = 0;
  const entries: WeightedOption[] = parsed.map((p) => {
    cumulative += p.weight;
    return {
      value: allIntegers ? Number.parseInt(p.rawValue, 10) : p.rawValue,
      cumWeight: cumulative,
    };
  });

  return { entries, totalWeight: cumulative || 1 };
}

function buildZipfCdf(count: number, exponent = 1.15): Float64Array {
  const cdf = new Float64Array(count);
  let total = 0;
  for (let i = 0; i < count; i++) {
    total += 1 / Math.pow(i + 1, exponent);
    cdf[i] = total;
  }
  for (let i = 0; i < count; i++) {
    cdf[i] /= total;
  }
  return cdf;
}

function sampleZipfIndex(cdf: Float64Array, rng: Prng): number {
  const u = rng();
  let lo = 0;
  let hi = cdf.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cdf[mid] < u) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

interface FormulaToken {
  readonly kind: "text" | "ref";
  readonly value: string;
  readonly filter?: string;
}

function compileFormula(template: string): readonly FormulaToken[] {
  const tokens: FormulaToken[] = [];
  const regex = /\{\{\s*([^}|]+?)(?:\s*\|\s*([a-zA-Z0-9_]+))?\s*\}\}/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(template)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: "text", value: template.slice(lastIndex, match.index) });
    }
    tokens.push({
      kind: "ref",
      value: match[1].trim(),
      filter: match[2]?.trim().toLowerCase(),
    });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < template.length) {
    tokens.push({ kind: "text", value: template.slice(lastIndex) });
  }
  return tokens;
}

function applyFormulaFilter(raw: string, filter?: string): string {
  if (!filter) return raw;
  switch (filter) {
    case "lower":
      return raw.toLowerCase();
    case "upper":
      return raw.toUpperCase();
    case "trim":
      return raw.trim();
    case "slug":
      return raw
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    case "digits":
      return raw.replace(/[^0-9]/g, "");
    case "initials":
      return raw
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => w[0]?.toUpperCase() ?? "")
        .join("");
    default:
      return raw;
  }
}

function evaluateFormula(tokens: readonly FormulaToken[], row: GeneratedRow, rowIndex: number): string {
  let result = "";
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind === "text") {
      result += token.value;
    } else {
      let rawVal = "";
      if (token.value === "row_index") {
        rawVal = String(rowIndex);
      } else if (token.value === "row_number") {
        rawVal = String(rowIndex + 1);
      } else if (Object.hasOwn(row, token.value)) {
        const cell = row[token.value];
        rawVal = cell === null || cell === undefined ? "" : String(cell);
      }
      result += applyFormulaFilter(rawVal, token.filter);
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Primitive value generators
// ---------------------------------------------------------------------------

function makeUuidV4(rng: Prng): string {
  let out = "";
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) {
      out += "-";
    } else if (i === 14) {
      out += "4";
    } else if (i === 19) {
      out += HEX_CHARS[8 + Math.floor(rng() * 4)];
    } else {
      out += HEX_CHARS[Math.floor(rng() * 16)];
    }
  }
  return out;
}

function makeUlid(rng: Prng, rowIndex: number): string {
  // Deterministic timestamp spread across 2025-2026 so ULIDs are chronologically sortable
  const baseMs = 1735689600000; // 2025-01-01T00:00:00Z
  let time = baseMs + rowIndex * 137 + Math.floor(rng() * 100);
  const timeChars = new Array<string>(10);
  for (let i = 9; i >= 0; i--) {
    timeChars[i] = CROCKFORD_BASE32[time % 32];
    time = Math.floor(time / 32);
  }
  let randPart = "";
  for (let i = 0; i < 16; i++) {
    randPart += CROCKFORD_BASE32[Math.floor(rng() * 32)];
  }
  return timeChars.join("") + randPart;
}

function makeSentence(rng: Prng, minWords: number, maxWords: number): string {
  const count = randInt(rng, Math.max(2, minWords), Math.max(minWords, maxWords));
  const words = new Array<string>(count);
  for (let i = 0; i < count; i++) {
    words[i] = pick(rng, SENTENCE_WORDS);
  }
  words[0] = words[0][0].toUpperCase() + words[0].slice(1);
  return `${words.join(" ")}.`;
}

function makeIpv4(rng: Prng): string {
  // Avoid 0.x, 10.x, 127.x, 224-255.x so generated IPs look like realistic public addresses
  let a = randInt(rng, 11, 223);
  if (a === 127) a = 128;
  const b = randInt(rng, 0, 255);
  const c = randInt(rng, 0, 255);
  const d = randInt(rng, 1, 254);
  return `${a}.${b}.${c}.${d}`;
}

function makePhone(rng: Prng, pattern: string): string {
  const tpl = pattern.trim() || "+1-###-###-####";
  let out = "";
  for (let i = 0; i < tpl.length; i++) {
    if (tpl[i] === "#") {
      out += String(Math.floor(rng() * 10));
    } else {
      out += tpl[i];
    }
  }
  return out;
}

function parseDateRange(raw: string): { startMs: number; endMs: number; dateOnly: boolean } {
  const defaultStart = Date.UTC(2024, 0, 1);
  const defaultEnd = Date.UTC(2026, 11, 31, 23, 59, 59);
  const trimmed = raw.trim();
  if (!trimmed) return { startMs: defaultStart, endMs: defaultEnd, dateOnly: false };

  const parts = trimmed.split(",").map((s) => s.trim());
  const dateOnly = parts.slice(1).some((p) => p.toLowerCase() === "date" || p.toLowerCase() === "yyyy-mm-dd");
  const rangePart = parts[0] ?? "";
  const [startStr, endStr] = rangePart.split("..").map((s) => s.trim());

  const parsedStart = startStr ? Date.parse(startStr) : Number.NaN;
  const parsedEnd = endStr ? Date.parse(endStr) : Number.NaN;
  const startMs = Number.isFinite(parsedStart) ? parsedStart : defaultStart;
  const endMs = Number.isFinite(parsedEnd) ? parsedEnd : defaultEnd;

  return {
    startMs: Math.min(startMs, endMs),
    endMs: Math.max(startMs, endMs),
    dateOnly,
  };
}

// ---------------------------------------------------------------------------
// Compiled column generator factory
// ---------------------------------------------------------------------------

type ValueProducer = (rowIndex: number, row: GeneratedRow) => CellValue;

function compileColumnProducer(
  col: ColumnSpec,
  rng: Prng,
  generatedByTable: ReadonlyMap<string, GeneratedTable>,
  warnings: string[],
  maxStringLength: number,
): ValueProducer {
  switch (col.generator) {
    case "uuid":
      return () => makeUuidV4(rng);

    case "ulid":
      return (rowIndex) => makeUlid(rng, rowIndex);

    case "auto_increment": {
      const parts = col.options
        .split(",")
        .map((s) => Number.parseInt(s.trim(), 10))
        .filter((n) => Number.isFinite(n));
      const start = parts[0] ?? 1;
      const step = parts[1] && parts[1] !== 0 ? parts[1] : 1;
      return (rowIndex) => start + rowIndex * step;
    }

    case "first_name":
      return () => pick(rng, FIRST_NAMES);

    case "last_name":
      return () => pick(rng, LAST_NAMES);

    case "full_name":
      return () => `${pick(rng, FIRST_NAMES)} ${pick(rng, LAST_NAMES)}`;

    case "email": {
      const forcedDomain = col.options.trim().replace(/^@/, "");
      return () => {
        const first = pick(rng, FIRST_NAMES).toLowerCase();
        const last = pick(rng, LAST_NAMES).toLowerCase();
        const sep = rng() < 0.7 ? "." : "_";
        const suffix = rng() < 0.35 ? String(randInt(rng, 1, 99)) : "";
        const domain = forcedDomain || pick(rng, EMAIL_DOMAINS);
        return `${first}${sep}${last}${suffix}@${domain}`;
      };
    }

    case "username":
      return () => {
        const first = pick(rng, FIRST_NAMES).toLowerCase();
        const last = pick(rng, LAST_NAMES).toLowerCase();
        const sep = rng() < 0.5 ? "_" : ".";
        const num = randInt(rng, 10, 999);
        return `${first}${sep}${last.slice(0, 4)}${num}`;
      };

    case "phone": {
      const pattern = (col.options.trim() || "+1-###-###-####").slice(0, maxStringLength);
      return () => makePhone(rng, pattern);
    }

    case "company":
      return () => `${pick(rng, COMPANY_PREFIXES)} ${pick(rng, COMPANY_SUFFIXES)}`;

    case "job_title":
      return () => pick(rng, JOB_TITLES);

    case "city":
      return () => pick(rng, CITIES);

    case "country":
      return () => pick(rng, COUNTRIES);

    case "street_address":
      return () => `${randInt(rng, 100, 9899)} ${pick(rng, STREET_NAMES)} ${pick(rng, STREET_TYPES)}`;

    case "ipv4":
      return () => makeIpv4(rng);

    case "url": {
      const baseHost = col.options.trim().replace(/\/+$/, "");
      return () => {
        const host = baseHost || `https://${pick(rng, SLUG_ADJECTIVES)}-${pick(rng, SLUG_NOUNS)}.example.com`;
        const pathA = pick(rng, URL_PATHS);
        const pathB = `${pick(rng, SLUG_ADJECTIVES)}-${pick(rng, SLUG_NOUNS)}`;
        return `${host}/${pathA}/${pathB}`;
      };
    }

    case "slug":
      return () => `${pick(rng, SLUG_ADJECTIVES)}-${pick(rng, SLUG_NOUNS)}-${randInt(rng, 10, 999)}`;

    case "sentence": {
      const { min, max } = parseNumericRange(col.options, 8, 14);
      const lo = Math.min(MAX_SENTENCE_WORDS, Math.max(2, Math.round(min)));
      const hi = Math.min(MAX_SENTENCE_WORDS, Math.max(lo, Math.round(max)));
      return () => makeSentence(rng, lo, hi);
    }

    case "paragraph": {
      const { min, max } = parseNumericRange(col.options, 2, 4);
      const lo = Math.min(MAX_PARAGRAPH_SENTENCES, Math.max(1, Math.round(min)));
      const hi = Math.min(MAX_PARAGRAPH_SENTENCES, Math.max(lo, Math.round(max)));
      return () => {
        const count = randInt(rng, lo, hi);
        const sentences = new Array<string>(count);
        for (let i = 0; i < count; i++) {
          sentences[i] = makeSentence(rng, 7, 13);
        }
        return sentences.join(" ");
      };
    }

    case "integer": {
      const { min, max } = parseNumericRange(col.options, 1, 1000);
      const lo = Math.round(min);
      const hi = Math.round(max);
      return () => randInt(rng, lo, hi);
    }

    case "decimal": {
      const { min, max, extra } = parseNumericRange(col.options, 9.99, 499.99);
      const parsedDecimals = extra !== undefined ? Number.parseInt(extra, 10) : 2;
      const decimals = Number.isFinite(parsedDecimals) ? Math.max(0, Math.min(6, parsedDecimals)) : 2;
      const factor = Math.pow(10, decimals);
      return () => {
        const raw = min + rng() * (max - min);
        return Math.round(raw * factor) / factor;
      };
    }

    case "boolean": {
      const pct = Number.parseFloat(col.options.trim());
      const prob = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) / 100 : 0.5;
      return () => rng() < prob;
    }

    case "datetime": {
      const { startMs, endMs, dateOnly } = parseDateRange(col.options);
      const span = Math.max(0, endMs - startMs);
      return () => {
        const ts = startMs + Math.floor(rng() * (span + 1));
        const iso = new Date(ts).toISOString();
        return dateOnly ? iso.slice(0, 10) : iso;
      };
    }

    case "weighted_enum": {
      const { entries, totalWeight } = compileWeightedEnum(col.options);
      return () => {
        const r = rng() * totalWeight;
        for (let i = 0; i < entries.length; i++) {
          if (r <= entries[i].cumWeight) return entries[i].value;
        }
        return entries[entries.length - 1].value;
      };
    }

    case "regex": {
      const ast = parseRegexAst(col.options || "[A-Z]{3}-\\d{4}");
      return () => evalRegexAst(ast, rng, { remaining: maxStringLength });
    }

    case "formula": {
      const tokens = compileFormula(col.options || "{{row_number}}");
      const maxFormulaLen = Math.max(maxStringLength, 1024);
      return (rowIndex, row) => evaluateFormula(tokens, row, rowIndex).slice(0, maxFormulaLen);
    }

    case "foreign_key": {
      const target = parseFkTarget(col.options, col.fkDistribution);
      if (!target) {
        warnings.push(`Column "${col.name}" has an empty or invalid Foreign Key target.`);
        return () => null;
      }
      const parentTable = generatedByTable.get(target.table.toLowerCase());
      if (!parentTable) {
        warnings.push(`Foreign Key "${col.name}" references missing table "${target.table}".`);
        return () => null;
      }
      const parentCol = parentTable.columns.find((c) => c.name.toLowerCase() === target.column.toLowerCase());
      if (!parentCol) {
        warnings.push(`Foreign Key "${col.name}" references missing column "${target.table}.${target.column}".`);
        return () => null;
      }

      const pool: CellValue[] = [];
      for (let i = 0; i < parentTable.rows.length; i++) {
        const val = parentTable.rows[i][parentCol.name];
        if (val !== null && val !== undefined) {
          pool.push(val);
        }
      }
      if (pool.length === 0) {
        warnings.push(
          `Foreign Key "${col.name}" found 0 non-null parent values in "${target.table}.${target.column}".`,
        );
        return () => null;
      }

      if (target.distribution === "zipf" && pool.length > 1) {
        const cdf = buildZipfCdf(pool.length);
        return () => pool[sampleZipfIndex(cdf, rng)];
      }

      return () => pool[Math.floor(rng() * pool.length)];
    }
  }
}

// ---------------------------------------------------------------------------
// Uniqueness enforcement with safe deterministic fallback
// ---------------------------------------------------------------------------

function cellKey(value: CellValue): string {
  if (value === null) return "null";
  return typeof value === "string" ? `s:${value}` : `p:${String(value)}`;
}

function makeUniqueFallback(
  col: ColumnSpec,
  baseValue: CellValue,
  seen: Set<string>,
  fallbackCounter: { value: number },
  rng: Prng,
): CellValue {
  if (col.generator === "uuid") {
    let candidate = makeUuidV4(rng);
    while (seen.has(cellKey(candidate))) candidate = makeUuidV4(rng);
    return candidate;
  }

  if (typeof baseValue === "number") {
    const isInt = Number.isInteger(baseValue) && col.generator !== "decimal";
    if (isInt) {
      let candidate = baseValue + ++fallbackCounter.value;
      while (seen.has(cellKey(candidate))) {
        candidate = baseValue + ++fallbackCounter.value;
      }
      return candidate;
    }
    let candidate = Math.round((baseValue + ++fallbackCounter.value * 0.01) * 1000) / 1000;
    while (seen.has(cellKey(candidate))) {
      candidate = Math.round((baseValue + ++fallbackCounter.value * 0.01) * 1000) / 1000;
    }
    return candidate;
  }

  if (typeof baseValue === "string") {
    const atIdx = baseValue.indexOf("@");
    const looksLikeEmail = atIdx > 0 && atIdx < baseValue.length - 1;
    while (true) {
      const n = ++fallbackCounter.value;
      const candidate = looksLikeEmail
        ? `${baseValue.slice(0, atIdx)}+${n}${baseValue.slice(atIdx)}`
        : `${baseValue}-${n}`;
      if (!seen.has(cellKey(candidate))) return candidate;
    }
  }

  // Boolean or null fallback
  let n = ++fallbackCounter.value;
  while (seen.has(`s:u_${n}`)) n = ++fallbackCounter.value;
  return `u_${n}`;
}

function generateTableRows(
  table: TableSpec,
  seed: string,
  generatedByTable: ReadonlyMap<string, GeneratedTable>,
  warnings: string[],
  options?: GenerateDatasetOptions,
): GeneratedTable {
  const clamped = clampRowCount(table.rowCount);
  const rowCount =
    options?.maxRowsPerTable !== undefined && Number.isFinite(options.maxRowsPerTable)
      ? Math.max(1, Math.min(clamped, Math.floor(options.maxRowsPerTable)))
      : clamped;
  const maxStringLength =
    options?.maxStringLength !== undefined && Number.isFinite(options.maxStringLength)
      ? Math.max(1, Math.floor(options.maxStringLength))
      : DEFAULT_MAX_REGEX_LENGTH;
  const columns = table.columns;
  const rows = new Array<GeneratedRow>(rowCount);

  // Pre-allocate row objects
  for (let r = 0; r < rowCount; r++) {
    rows[r] = {};
  }

  // Partition columns: non-formula columns first, formula columns second so templates can reference any sibling column
  const nonFormulaCols = columns.filter((c) => c.generator !== "formula");
  const formulaCols = columns.filter((c) => c.generator === "formula");
  const orderedCols = [...nonFormulaCols, ...formulaCols];

  for (let cIdx = 0; cIdx < orderedCols.length; cIdx++) {
    const col = orderedCols[cIdx];
    const colRng = createPrng(`${seed}::${table.name}::${col.name}::${cIdx}`);
    const nullRng = createPrng(`${seed}::${table.name}::${col.name}::null`);
    const producer = compileColumnProducer(col, colRng, generatedByTable, warnings, maxStringLength);
    const nullPct = col.primaryKey ? 0 : clampNullPercent(col.nullPercent);
    const enforceUnique = Boolean(col.unique || col.primaryKey);
    const seen = enforceUnique ? new Set<string>() : null;
    const fallbackCounter = { value: 0 };

    for (let r = 0; r < rowCount; r++) {
      if (nullPct > 0 && nullRng() * 100 < nullPct) {
        rows[r][col.name] = null;
        continue;
      }

      let value = producer(r, rows[r]);

      if (seen !== null && value !== null) {
        let key = cellKey(value);
        if (seen.has(key)) {
          let resolved = false;
          // Retry fresh samples first (skip retry for deterministic formula/auto_increment)
          if (col.generator !== "formula" && col.generator !== "auto_increment") {
            for (let attempt = 0; attempt < 12; attempt++) {
              const retryVal = producer(r, rows[r]);
              if (retryVal === null) continue;
              const retryKey = cellKey(retryVal);
              if (!seen.has(retryKey)) {
                value = retryVal;
                key = retryKey;
                resolved = true;
                break;
              }
            }
          }
          if (!resolved) {
            value = makeUniqueFallback(col, value, seen, fallbackCounter, colRng);
            key = cellKey(value);
          }
        }
        seen.add(key);
      }

      rows[r][col.name] = value;
    }
  }

  // Re-order keys on each row to match the declared column order for clean JSON/CSV output
  if (formulaCols.length > 0 && nonFormulaCols.length > 0) {
    for (let r = 0; r < rowCount; r++) {
      const rawRow = rows[r];
      const orderedRow: GeneratedRow = {};
      for (let c = 0; c < columns.length; c++) {
        const colName = columns[c].name;
        orderedRow[colName] = rawRow[colName] ?? null;
      }
      rows[r] = orderedRow;
    }
  }

  return {
    tableId: table.id,
    tableName: table.name,
    columns,
    rows,
    stats: options?.skipStats ? [] : computeColumnStats(columns, rows),
  };
}

function collectRequiredTables(
  tables: readonly TableSpec[],
  targetTableNames: readonly string[],
): readonly TableSpec[] {
  const byName = new Map<string, TableSpec>();
  for (const table of tables) {
    byName.set(table.name.toLowerCase(), table);
  }

  const required = new Set<string>();
  const queue: TableSpec[] = [];
  for (const rawName of targetTableNames) {
    const key = rawName.trim().toLowerCase();
    const match = byName.get(key);
    if (match && !required.has(key)) {
      required.add(key);
      queue.push(match);
    }
  }

  for (let i = 0; i < queue.length; i++) {
    const table = queue[i];
    for (const col of table.columns) {
      if (col.generator !== "foreign_key") continue;
      const target = parseFkTarget(col.options, col.fkDistribution);
      if (!target) continue;
      const parentKey = target.table.toLowerCase();
      const parentTable = byName.get(parentKey);
      if (parentTable && !required.has(parentKey)) {
        required.add(parentKey);
        queue.push(parentTable);
      }
    }
  }

  return tables.filter((table) => required.has(table.name.toLowerCase()));
}

/**
 * Generates a deterministic multi-table dataset in FK topological order,
 * then returns tables in the user's original schema order.
 */
export function generateDataset(schema: MockSchema, options?: GenerateDatasetOptions): GeneratedDataset {
  const start = typeof performance !== "undefined" ? performance.now() : Date.now();
  const seed = schema.seed.trim() || "canopy-2026";
  const tablesToGenerate =
    options?.targetTableNames !== undefined
      ? collectRequiredTables(schema.tables, options.targetTableNames)
      : schema.tables;
  const { ordered, warnings: topoWarnings } = topologicalSortTables(tablesToGenerate);
  const warnings = [...topoWarnings];
  const generatedByTable = new Map<string, GeneratedTable>();

  let totalRows = 0;
  for (const table of ordered) {
    const generated = generateTableRows(table, seed, generatedByTable, warnings, options);
    generatedByTable.set(table.name.toLowerCase(), generated);
    totalRows += generated.rows.length;
  }

  // Return in original schema table order for predictable UI presentation
  const resultTables: GeneratedTable[] = [];
  for (const table of tablesToGenerate) {
    const generated = generatedByTable.get(table.name.toLowerCase());
    if (generated) resultTables.push(generated);
  }

  const end = typeof performance !== "undefined" ? performance.now() : Date.now();
  return {
    seed,
    tables: resultTables,
    totalRows,
    durationMs: Math.max(0, Math.round((end - start) * 10) / 10),
    warnings,
  };
}

/** Produces a new random readable seed string. */
export function createRandomSeed(): string {
  const adj = SLUG_ADJECTIVES[Math.floor(Math.random() * SLUG_ADJECTIVES.length)];
  const num = Math.floor(1000 + Math.random() * 9000);
  return `${adj}-${num}`;
}
