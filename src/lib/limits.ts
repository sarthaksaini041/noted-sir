import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { getCache } from "@vercel/functions";

/**
 * Every call to Sarvam costs money, so each route has a price in points and there are three limits:
 * calls to one route in ten minutes, points for one visitor in a day, and points for the whole site in a day.
 * One spoken rant is about 30 points.
 */
export const ROUTES = {
  call: { calls: 2, points: 150 },
  filter: { calls: 15, points: 10 },
  hear: { calls: 15, points: 3 },
  listen: { calls: 120, points: 1 },
  score: { calls: 100, points: 1 },
  translate: { calls: 25, points: 3 },
  speak: { calls: 15, points: 5 },
  reply: { calls: 10, points: 4 },
  decode: { calls: 15, points: 6 },
  read: { calls: 5, points: 10 },
  "read-status": { calls: 150, points: 0 },
};
export type RouteName = keyof typeof ROUTES;

const VISITOR_POINTS = 600;
const SITE_POINTS = Number(process.env.SITE_POINTS_PER_DAY) || 15_000;
const TEN_MINUTES = 600;
const DAY = 86_400;

/**
 * Several servers can run at once and the shared cache cannot add numbers safely. So every server keeps its own
 * tally under its own name, and the total is the sum. A tally lost to a race returns with that server's next call.
 */
type Tallies = Record<string, number>;
const ME = randomUUID().slice(0, 8);
const mine = new Map<string, { used: number; until: number }>();
const cache = () => getCache({ namespace: "limits" });

async function tallies(key: string): Promise<Tallies> {
  try {
    return ((await cache().get(key)) as Tallies | null) ?? {};
  } catch {
    return {};
  }
}
const others = (all: Tallies) => Object.entries(all).reduce((sum, [server, used]) => (server === ME ? sum : sum + used), 0);

/** One person usually owns a whole /64 block of IPv6 addresses, so the block counts as one visitor. */
export function visitorOf(address: string) {
  const block = address.includes(":") && !address.includes(".") ? expand(address).slice(0, 4).join(":") : address;
  return createHash("sha256").update(block).digest("hex").slice(0, 24);
}
function expand(address: string) {
  const [head, tail] = address.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const gap = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  return [...left, ...Array<string>(gap).fill("0"), ...right].map((part) => part.replace(/^0+(?=.)/, ""));
}

/** Returns which limit is used up, or null after counting this call. A refused call is not counted anywhere. */
export async function spend(route: RouteName, address: string): Promise<"route" | "visitor" | "site" | null> {
  const { calls, points } = ROUTES[route];
  const now = Date.now() / 1000;
  const visitor = visitorOf(address);
  const day = Math.floor(now / DAY);
  const counters = [
    { name: "route", key: `r:${route}:${visitor}:${Math.floor(now / TEN_MINUTES)}`, cost: 1, limit: calls, seconds: TEN_MINUTES },
    { name: "visitor", key: `v:${visitor}:${day}`, cost: points, limit: VISITOR_POINTS, seconds: DAY },
    { name: "site", key: `s:${day}`, cost: points, limit: SITE_POINTS, seconds: DAY },
  ] as const;
  const elsewhere = (await Promise.all(counters.map((c) => tallies(c.key)))).map(others);

  // Nothing waits between here and the count, so two calls on one server cannot both take the last place.
  const own = counters.map((c) => mine.get(c.key)?.used ?? 0);
  for (const [i, c] of counters.entries()) if (own[i] + elsewhere[i] + c.cost > c.limit) return c.name;
  if (mine.size > 5000) for (const [key, entry] of mine) if (entry.until < now) mine.delete(key);
  for (const [i, c] of counters.entries()) mine.set(c.key, { used: own[i] + c.cost, until: now + c.seconds });

  await Promise.all(
    counters
      .filter((c) => c.cost)
      .map(async (c) => {
        const all = await tallies(c.key);
        await cache().set(c.key, { ...all, [ME]: mine.get(c.key)!.used }, { ttl: c.seconds }).catch(() => {});
      }),
  );
  return null;
}
