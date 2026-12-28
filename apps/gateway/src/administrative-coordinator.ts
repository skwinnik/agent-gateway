import { verifyAdministrativeAssertion } from "./administrative-verifier.ts";
import { fetchAdministrativeKeys, isAdministrativeIssuer } from "./administrative-transport.ts";
import type { AdministrativeKey } from "./administrative-transport.ts";
import type { AdministrativeIdentity, CurrentAssertion } from "./administrative-verifier.ts";

type Flight = { controller: AbortController; subscribers: Set<() => void> };
type Cache = { keys: Map<string, AdministrativeKey>; validated: number };

/** Construct once per gateway. No transport, identity, or clock overrides. */
export function createAdministrativeCoordinator({
  issuer,
  audience,
  email,
}: AdministrativeIdentity) {
  if (
    !isAdministrativeIssuer(issuer) ||
    ![audience, email].every((v) => typeof v === "string" && v.trim())
  )
    throw new Error("Administrative configuration invalid");
  const identity = Object.freeze({ issuer, audience, email });
  const waiters = new Set<() => void>();
  let stopped = false;
  let active = 0;
  let cache: Cache | undefined;
  let attempt = -Infinity;
  let flight: Flight | undefined;
  const fresh = () => cache && performance.now() - cache.validated < 300000;
  const refresh = () => {
    if (flight) return flight.controller.signal.aborted ? undefined : flight;
    if (stopped || performance.now() - attempt < 30000) return undefined;
    const started = performance.now();
    attempt = started;
    const controller = new AbortController();
    const current: Flight = { controller, subscribers: new Set<() => void>() };
    flight = current;
    void (async () => {
      try {
        const keys = await fetchAdministrativeKeys(issuer, controller.signal);
        if (
          !stopped &&
          !controller.signal.aborted &&
          flight === current &&
          performance.now() - started < 3000
        )
          cache = { keys, validated: performance.now() };
      } catch {
        // A failed attempt retains the old expiry, never a new freshness window.
      } finally {
        if (flight === current) flight = undefined;
        for (const resolve of current.subscribers) resolve();
        current.subscribers.clear();
      }
    })();
    return current;
  };
  return Object.freeze({
    async verify(token: string, signal?: AbortSignal): Promise<CurrentAssertion | null> {
      if (stopped || signal?.aborted || active >= 64) return null;
      const started = performance.now();
      let cancelled = false;
      let detach: (() => void) | undefined;
      let cancel = () => {};
      const cancellation = new Promise<null>((resolveCancel) => {
        cancel = () => {
          cancelled = true;
          detach?.();
          resolveCancel(null);
        };
      });
      active++;
      waiters.add(cancel);
      signal?.addEventListener("abort", cancel, { once: true });
      const timer = setTimeout(() => cancel(), 4000);
      let selected: AdministrativeKey | undefined;
      let kid: string | undefined;
      const live = () =>
        !stopped && !cancelled && !signal?.aborted && performance.now() - started < 4000;
      try {
        const work = verifyAdministrativeAssertion(
          token,
          identity,
          async (requestedKid: string) => {
            if (!live()) return null;
            kid = requestedKid;
            if (!fresh() || !cache?.keys.has(kid)) {
              const current = refresh();
              if (current) {
                // Each request owns its wait. Cancellation removes its resolver
                // without leaving a reaction attached to shared transport work.
                await new Promise<void>((resolve) => {
                  current.subscribers.add(resolve);
                  detach = () => {
                    detach = undefined;
                    current.subscribers.delete(resolve);
                    resolve();
                    if (!current.subscribers.size) current.controller.abort();
                  };
                });
                detach = undefined;
              }
            }
            if (!live() || !fresh()) return null;
            selected = cache?.keys.get(kid);
            return selected?.key || null;
          },
        );
        // Cancellation releases the caller promptly, but WebCrypto cannot be
        // cancelled. Keep its capacity reservation until native work settles.
        void work.then(
          () => active--,
          () => active--,
        );
        const result = await Promise.race([work, cancellation]);
        const isCurrent = () => {
          if (!live() || !fresh() || !selected || result?.isCurrent() !== true) return false;
          const current = kid ? cache?.keys.get(kid) : undefined;
          // Compare validated public material without exporting either key.
          // Reimporting an unchanged key must not revoke pending verification.
          return !!current && current.n === selected.n && current.e === selected.e;
        };
        return isCurrent() ? Object.freeze({ isCurrent }) : null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        waiters.delete(cancel);
      }
    },
    shutdown() {
      if (stopped) return;
      stopped = true;
      cache = undefined;
      flight?.controller.abort();
      for (const cancel of waiters) cancel();
    },
  });
}
