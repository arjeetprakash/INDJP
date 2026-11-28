import test from "node:test";
import assert from "node:assert/strict";
import { cleanText, parseEventDate, safeImageUrl, slugify } from "../content-utils.js";
import { getLocale } from "../locales.js";

test("cleanText trims input and enforces a maximum length", () => {
  assert.equal(cleanText("  party  ", 8), "party");
  assert.equal(cleanText("123456", 3), "123");
  assert.equal(cleanText(null, 5), "");
});

test("slugify creates readable English and Hindi slugs", () => {
  assert.equal(slugify("  People's News! "), "people-s-news");
  assert.equal(slugify("जनता की बात"), "जनता-की-बात");
});

test("safeImageUrl allows only local media paths or safe HTTPS URLs", () => {
  assert.equal(safeImageUrl("/media/22ea8450-792c-4c3a-a583-56efc7db1b56.webp"), "/media/22ea8450-792c-4c3a-a583-56efc7db1b56.webp");
  assert.equal(safeImageUrl("https://images.example.org/photo.webp"), "https://images.example.org/photo.webp");
  assert.equal(safeImageUrl("javascript:alert(1)"), "");
  assert.equal(safeImageUrl("//example.org/photo.webp"), "");
  assert.equal(safeImageUrl("https://user:pass@example.org/photo.webp"), "");
  assert.equal(safeImageUrl("/media/../private.webp"), "");
});

test("getLocale falls back to Hindi for unsupported values", () => {
  assert.equal(getLocale("en"), "en");
  assert.equal(getLocale("hi"), "hi");
  assert.equal(getLocale("fr"), "hi");
});

test("parseEventDate stores India local time as an absolute timestamp", () => {
  assert.equal(parseEventDate("2026-08-15T10:30").toISOString(), "2026-08-15T05:00:00.000Z");
  assert.equal(parseEventDate(""), null);
  assert.equal(parseEventDate("2026-02-31T10:30"), undefined);
  assert.equal(parseEventDate("not-a-date"), undefined);
});
