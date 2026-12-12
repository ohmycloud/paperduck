import { platform, UrlScheme } from "nsh";

/** Web is served beside /api. Native apps connect to the household's chosen server. */
export function browserServer(): string | null {
  if (platform.os !== "web") return null;
  try {
    const url = new URL(UrlScheme.url() ?? "");
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}
