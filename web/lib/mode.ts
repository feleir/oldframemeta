// Which game format a request is about: Premodern (default) or Old School. proxy.ts sets the
// `x-format` request header from `?format=` or the `format` cookie; db.ts picks the Postgres
// schema from it (`premodern` or `oldschool`, same tables), so every query serves both.
// The price currency (`x-currency`, from `?cur=`, the `currency` cookie or the browser's
// language) is read here too; lib/currency.ts holds the pure parts.
import { headers } from "next/headers";
import { asCurrency, type Currency } from "./currency";
import { availableFormats } from "./db";
import { asFormat, type GameFormat } from "./formats";

export type { GameFormat } from "./formats";

/**
 * The format of the current request; Premodern outside a request (build, scripts), and when
 * the cookie asks for a format whose schema is not in the database (`availableFormats`).
 */
export async function currentFormat(): Promise<GameFormat> {
  let fmt: GameFormat;
  try {
    fmt = asFormat((await headers()).get("x-format"));
  } catch {
    return "premodern";
  }
  if (fmt !== "premodern" && !(await availableFormats()).includes(fmt)) return "premodern";
  return fmt;
}

/**
 * Whether Collectors' and International Edition count in the request's prices (lib/request-mode.ts;
 * false outside a request and in a format that does not offer it).
 */
export async function currentCE(): Promise<boolean> {
  try {
    return (await headers()).get("x-ce") === "1";
  } catch {
    return false;
  }
}

/** The price currency of the current request (EUR outside a request: build, scripts). */
export async function currentCurrency(): Promise<Currency> {
  try {
    return asCurrency((await headers()).get("x-currency"));
  } catch {
    return "eur";
  }
}
