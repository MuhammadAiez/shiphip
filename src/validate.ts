import { z } from "zod";
import { MEDIATYPES } from "./config.js";

/** archive.org identifiers: letters, digits, dot, dash, underscore; up to 100 chars. */
export const IDENTIFIER_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

export const identifierSchema = z
  .string()
  .trim()
  .regex(IDENTIFIER_RE, "Not a valid archive.org identifier (letters, digits, . _ - ; max 100 chars)");

export const mediatypeSchema = z.enum(MEDIATYPES);

/** Collection names follow the identifier rules. */
export const collectionSchema = identifierSchema;

const DATE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?Z?)?$/;
export const dateSchema = z
  .string()
  .trim()
  .regex(DATE_RE, "Use YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ")
  .refine((s) => !Number.isNaN(Date.parse(s.length === 10 ? `${s}T00:00:00Z` : s.endsWith("Z") ? s : `${s}Z`)), "Invalid date");

/** Turn a validated date string into the explicit UTC form archive.org's search accepts. */
export function toIaDate(s: string, endOfDay = false): string {
  if (s.length === 10) return `${s}T${endOfDay ? "23:59:59" : "00:00:00"}Z`;
  const d = new Date(s.endsWith("Z") ? s : `${s}Z`);
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function isoNoMs(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * Free-text search terms from an agent. We allow archive.org's query syntax
 * (fields, quotes, AND/OR/NOT, ranges) but strip control characters, cap length
 * and term count, and refuse leading wildcards, which are costly for the search cluster.
 */
export const queryTextSchema = z
  .string()
  .max(300, "Query is too long (max 300 characters)")
  .transform((s) => s.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim())
  .refine((s) => s.split(" ").filter(Boolean).length <= 25, "Too many terms (max 25)")
  .refine((s) => !/(^|[\s:(])[*?]/.test(s), "Leading wildcards are not allowed");

const PRIVATE_HOST_RE =
  /^(localhost|.*\.local|.*\.internal|.*\.lan|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|\[?::1\]?|\[?f[cd][0-9a-f:]*\]?)$/i;

/**
 * A URL to look up in the Wayback Machine. The URL itself is never fetched by this
 * server; it is only sent to archive.org as a lookup key. Internal/private hosts are
 * refused so an agent can't leak internal hostnames to a third party.
 */
export const lookupUrlSchema = z
  .string()
  .trim()
  .max(2048, "URL is too long")
  .transform((s) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `http://${s}`))
  .superRefine((s, ctx) => {
    let u: URL;
    try {
      u = new URL(s);
    } catch {
      ctx.addIssue({ code: "custom", message: "Not a valid URL" });
      return;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      ctx.addIssue({ code: "custom", message: "Only http and https URLs can be looked up" });
    }
    if (u.username || u.password) {
      ctx.addIssue({ code: "custom", message: "URLs with credentials are refused" });
    }
    if (PRIVATE_HOST_RE.test(u.hostname) || !u.hostname.includes(".")) {
      ctx.addIssue({ code: "custom", message: "Private or internal hosts are refused" });
    }
  });

export const waybackTimestampSchema = z
  .string()
  .trim()
  .regex(/^\d{1,14}$/, "Use 1 to 14 digits, YYYYMMDDhhmmss");

/** Escape a value for use inside a quoted archive.org search term. */
export function quoteTerm(v: string): string {
  return `"${v.replace(/["\\]/g, " ").trim()}"`;
}
