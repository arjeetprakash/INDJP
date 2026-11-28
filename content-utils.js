export function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

export function safeImageUrl(value) {
  const input = cleanText(value, 500);
  if (!input) return "";
  if (
    /^\/media\/[a-f0-9-]+\.webp$/i.test(input) ||
    /^\/assets\/images\/[a-z0-9._-]+\.(?:webp|png|jpe?g)$/i.test(input)
  ) {
    return input;
  }
  try {
    const url = new URL(input);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : "";
  } catch {
    return "";
  }
}

export function slugify(value) {
  const slug = cleanText(value, 120)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug.slice(0, 100) || `item-${Date.now()}`;
}

export function parseEventDate(value) {
  const input = cleanText(value, 32);
  if (!input) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input)) return undefined;
  const date = new Date(`${input}+05:30`);
  if (Number.isNaN(date.getTime())) return undefined;
  const normalized = new Date(date.getTime() + 330 * 60 * 1000)
    .toISOString()
    .slice(0, 16);
  return normalized === input ? date : undefined;
}
