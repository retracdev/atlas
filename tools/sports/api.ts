import { AtlasToolError, type AtlasToolContext } from "../sdk.ts";

/** API-Sports runs one API per sport, all behind one key. `football` is what the US calls soccer. */
export type Sport = "american-football" | "basketball" | "baseball" | "hockey" | "football";

const HOSTS: Readonly<Record<Sport, string>> = {
  "american-football": "https://v1.american-football.api-sports.io",
  basketball: "https://v1.basketball.api-sports.io",
  baseball: "https://v1.baseball.api-sports.io",
  hockey: "https://v1.hockey.api-sports.io",
  football: "https://v3.football.api-sports.io",
};

export const isSport = (value: string): value is Sport => Object.hasOwn(HOSTS, value);

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** The subscription does not cover what was asked for, such as a date or a season. */
export class PlanLimitError extends AtlasToolError {
  constructor(message: string) {
    super(
      "plan_limit",
      `The API-Sports plan does not cover this: ${message} Search the web for it instead.`,
    );
  }
}

const MAX_CACHED = 200;
const cache = new Map<string, { readonly expiresAt: number; readonly value: Promise<unknown> }>();

function errorFrom(errors: Readonly<Record<string, unknown>>): AtlasToolError {
  const text = Object.values(errors).join(" ");
  if (errors.plan !== undefined) return new PlanLimitError(text);
  if (errors.rateLimit !== undefined) {
    return new AtlasToolError(
      "rate_limited",
      "API-Sports allows only a few requests a minute. Wait a minute before trying again.",
      { retryable: true },
    );
  }
  if (errors.requests !== undefined) {
    return new AtlasToolError(
      "quota_reached",
      "Today's API-Sports requests for this sport are used up. Search the web instead.",
    );
  }
  if (errors.token !== undefined || errors.access !== undefined) {
    return new AtlasToolError("not_authorized", "API-Sports refused the API key. Tell the user.");
  }
  return new AtlasToolError("service_error", `API-Sports refused the request: ${text}`);
}

/**
 * Reads one endpoint and keeps what `map` makes of it for `ttl`. Small plans allow ten requests a
 * minute and a hundred a day per sport, so nothing is fetched twice while it is fresh, a refusal
 * by the plan included. One address must always be read with the same `map`.
 */
export function read<T>(
  context: AtlasToolContext,
  sport: Sport,
  path: string,
  params: Readonly<Record<string, string | number>>,
  ttl: number | ((value: T) => number),
  map: (response: ReadonlyArray<any>) => T,
): Promise<T> {
  const url = new URL(path, HOSTS[sport]);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const key = url.href;
  const now = context.now().getTime();
  const cached = cache.get(key);
  if (cached !== undefined && cached.expiresAt > now) return cached.value as Promise<T>;

  const load = async (): Promise<T> => {
    const response = await fetch(url, {
      headers: { "x-apisports-key": context.config.apiKey ?? "" },
      signal: context.signal,
    });
    if (response.status === 429) throw errorFrom({ rateLimit: true });
    if (!response.ok) {
      throw new AtlasToolError("service_error", `API-Sports answered ${response.status}.`, {
        retryable: response.status >= 500,
      });
    }
    const body = (await response.json()) as { errors?: unknown; response?: unknown };
    if (body.errors !== null && typeof body.errors === "object") {
      const errors = body.errors as Record<string, unknown>;
      if (Object.keys(errors).length > 0) throw errorFrom(errors);
    }
    return map(Array.isArray(body.response) ? body.response : []);
  };

  const value = load();
  const keep = (duration: number) => {
    cache.delete(key);
    cache.set(key, { expiresAt: now + duration, value });
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  };
  // Until it settles, callers in the same action share the one request.
  keep(MINUTE);
  value.then(
    (result) => keep(typeof ttl === "function" ? ttl(result) : ttl),
    (error: unknown) => (error instanceof PlanLimitError ? keep(HOUR) : cache.delete(key)),
  );
  return value;
}
