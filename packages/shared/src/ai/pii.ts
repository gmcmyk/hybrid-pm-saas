/**
 * Reversible redaction for text sent to an LLM. Finds email addresses, phone numbers written in
 * international or (area code) form, and the names it is given. It cannot recognize other names.
 */
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const PHONE = /(?:\+\d[\d\s().-]{6,}\d|\(\d{3}\)\s?\d{3}[-\s]\d{4})/g;

export interface Redactor {
  redact(text: string): string;
  /** Puts the original values back wherever a placeholder appears. */
  restore(text: string): string;
}

export function createRedactor(names: readonly string[] = []): Redactor {
  const tokenByValue = new Map<string, string>();
  const valueByToken = new Map<string, string>();
  const counts = { EMAIL: 0, PHONE: 0, PERSON: 0 };

  const tokenFor = (kind: keyof typeof counts, value: string): string => {
    const existing = tokenByValue.get(value);
    if (existing) return existing;
    const token = `[${kind}_${++counts[kind]}]`;
    tokenByValue.set(value, token);
    valueByToken.set(token, value);
    return token;
  };

  // Longest first, so "Ann Lee" is replaced before "Ann". Very short names hit too many words.
  const escaped = [...new Set(names.map((n) => n.trim()))]
    .filter((n) => n.length >= 3)
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const person = escaped.length
    ? new RegExp(`(?<![\\p{L}\\p{N}[_])(?:${escaped.join("|")})(?![\\p{L}\\p{N}_])`, "giu")
    : undefined;

  return {
    redact(text) {
      const contacts = text
        .replace(EMAIL, (value) => tokenFor("EMAIL", value))
        .replace(PHONE, (value) => tokenFor("PHONE", value));
      return person ? contacts.replace(person, (value) => tokenFor("PERSON", value)) : contacts;
    },
    restore: (text) => text.replace(/\[(?:EMAIL|PHONE|PERSON)_\d+\]/g, (token) => valueByToken.get(token) ?? token),
  };
}
