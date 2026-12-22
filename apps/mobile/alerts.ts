export function parseScore(value: string) {
  const s = value.trim().replace(",", ".");
  return /^(?:[0-9](?:\.\d)?|10(?:\.0)?)$/.test(s) ? Number(s) : null;
}
export function qualifies(score: number | null, threshold: number | null) {
  return (
    score !== null &&
    threshold !== null &&
    threshold >= 0 &&
    threshold <= 10 &&
    score <= 10 &&
    score >= threshold
  );
}
