import fs from "node:fs";
import path from "node:path";
import defaults from "./abbreviations.json";

export type Abbreviations = Record<string, string>;

export function validateAbbreviations(input: unknown): Abbreviations {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Danh sách từ viết tắt phải là một object JSON.");
  }
  const entries = Object.entries(input);
  if (entries.length > 1000) throw new Error("Tối đa 1000 từ viết tắt.");
  const result: Abbreviations = Object.create(null) as Abbreviations;
  for (const [rawKey, value] of entries) {
    const key = rawKey.trim().normalize("NFC").toLocaleLowerCase("vi");
    if (!key || key.length > 60 || /[\r\n\0]/.test(key)) {
      throw new Error("Từ viết tắt phải dài từ 1 đến 60 ký tự, không xuống dòng.");
    }
    if (typeof value !== "string" || !value.trim() || value.length > 300 || /[\r\n\0]/.test(value)) {
      throw new Error(`Cách đọc của “${key}” phải dài từ 1 đến 300 ký tự, không xuống dòng.`);
    }
    if (Object.hasOwn(result, key)) throw new Error(`Từ viết tắt “${key}” bị trùng.`);
    result[key] = value.trim().normalize("NFC");
  }
  return result;
}

export function defaultAbbreviations(): Abbreviations {
  return { ...defaults };
}

export function readAbbreviations(file: string): Abbreviations {
  return fs.existsSync(file)
    ? validateAbbreviations(JSON.parse(fs.readFileSync(file, "utf8")))
    : defaultAbbreviations();
}

export function saveAbbreviations(file: string, input: unknown): Abbreviations {
  const values = validateAbbreviations(input);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(values, null, 2)}\n`, "utf8");
  fs.renameSync(`${file}.tmp`, file);
  return values;
}

let replacements = defaultAbbreviations();
let matcher: RegExp | null = null;

export function setAbbreviations(input: unknown): void {
  replacements = validateAbbreviations(input);
  const keys = Object.keys(replacements).sort((a, b) => b.length - a.length);
  const escaped = keys.map((key) => {
    if (key === "kk") return "k{2,}";
    const literal = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return ["dm", "dcm", "dmm"].includes(key) ? `(?:${literal})+` : literal;
  });
  matcher = escaped.length
    ? new RegExp(`(?<![\\p{L}\\p{N}_])(${escaped.join("|")})(?![\\p{L}\\p{N}_])`, "giu")
    : null;
}

export function reloadAbbreviations(): void {
  const file = process.env.ABBREVIATIONS_FILE || path.resolve("data", "abbreviations.json");
  setAbbreviations(readAbbreviations(file));
}

export function expandAbbreviations(text: string): string {
  if (!matcher) return text;
  // One pass: replacement values are never interpreted as more abbreviations.
  return text.normalize("NFC").replace(matcher, (match) => {
    const key = match.toLocaleLowerCase("vi");
    if (Object.hasOwn(replacements, key)) return replacements[key];
    if (/^k{2,}$/.test(key)) return replacements.kk ?? match;
    for (const repeated of ["dcm", "dmm", "dm"]) {
      if (key.length % repeated.length === 0 && repeated.repeat(key.length / repeated.length) === key) {
        return replacements[repeated] ?? match;
      }
    }
    return match;
  });
}

setAbbreviations(defaults);
