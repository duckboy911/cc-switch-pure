export function maskApiKey(rawKey: string): string {
  const key = rawKey.trim();
  if (key.length <= 5) {
    return "••••";
  }
  if (key.length <= 10) {
    return `${key.slice(0, 2)}••••${key.slice(-2)}`;
  }
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}
