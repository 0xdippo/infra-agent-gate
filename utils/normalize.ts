export type NormalizedMessage = {
  original: string;
  compact: string;
  tokens: Set<string>;
};

export function normalizeMessage(message: string): NormalizedMessage {
  const compact = message.toLowerCase().replace(/\s+/g, " ").trim();
  const tokenSource = compact.replace(/[^a-z0-9./:_-]+/g, " ");
  const tokens = new Set(tokenSource.split(/\s+/).filter(Boolean));

  return {
    original: message,
    compact,
    tokens,
  };
}

export function hasAnyPhrase(message: NormalizedMessage, phrases: string[]): boolean {
  return phrases.some((phrase) => message.compact.includes(phrase));
}

export function hasAllPhrases(message: NormalizedMessage, phrases: string[]): boolean {
  return phrases.every((phrase) => message.compact.includes(phrase));
}
