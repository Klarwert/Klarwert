import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HttpResponse } from "@/lib/sync/native";
import { RequestQueue } from "./queue";

const ok: HttpResponse = { status: 200, headers: {}, body: "" };
const limited = (retryAfter?: string): HttpResponse => ({ status: 429, headers: retryAfter ? { "retry-after": retryAfter } : {}, body: "" });

describe("Warteschlange für Kursabfragen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("hält beide Grenzen ein, lässt der Suche etwas übrig und arbeitet trotzdem alles ab", async () => {
    const queue = new RequestQueue({ parallel: 3, limits: [{ count: 5, ms: 1_000 }, { count: 20, ms: 60_000 }] });
    const starts: number[] = [];
    let running = 0;
    let most = 0;
    const all = Promise.all(
      Array.from({ length: 45 }, () =>
        queue.run(async () => {
          starts.push(Date.now());
          most = Math.max(most, ++running);
          await new Promise((resolve) => setTimeout(resolve, 100));
          running -= 1;
          return ok;
        }),
      ),
    );
    await vi.runAllTimersAsync();
    expect(await all).toHaveLength(45);
    expect(most).toBe(3);
    const busiest = (ms: number) => Math.max(...starts.map((start) => starts.filter((s) => s >= start && s < start + ms).length));
    expect(busiest(1_000)).toBe(5);
    expect(busiest(60_000)).toBe(18);
  });

  it("nimmt die Suche eines Menschen vor Kursen und Zusatzangaben dran", async () => {
    const queue = new RequestQueue({ parallel: 1, limits: [{ count: 100, ms: 1_000 }] });
    const order: string[] = [];
    const add = (name: string, priority?: "search" | "price" | "extra") => queue.run(() => Promise.resolve((order.push(name), ok)), priority);
    await Promise.all([add("läuft schon"), add("Branche", "extra"), add("Kurs 1"), add("Kurs 2"), add("Suche", "search")]);
    expect(order).toEqual(["läuft schon", "Suche", "Kurs 1", "Kurs 2", "Branche"]);
  });

  it("wartet eine kurze Pause ab und wiederholt dieselbe Anfrage", async () => {
    const queue = new RequestQueue({ parallel: 1, limits: [{ count: 100, ms: 1_000 }] });
    const request = vi.fn().mockResolvedValueOnce(limited()).mockResolvedValue(ok);
    const answer = queue.run(request);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await answer).status).toBe(200);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("gibt bei einer langen Pause alle Wartenden zurück und fragt bis dahin nicht mehr", async () => {
    const queue = new RequestQueue({ parallel: 2, limits: [{ count: 100, ms: 1_000 }] });
    const request = vi.fn().mockResolvedValue(limited("600"));
    const results = await Promise.allSettled([queue.run(request), queue.run(request), queue.run(request)]);
    expect(results.map((r) => r.status === "rejected" && (r.reason as { reason: string }).reason)).toEqual(["throttled", "throttled", "throttled"]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(queue.pausedUntil - Date.now()).toBe(600_000);

    await expect(queue.run(request)).rejects.toMatchObject({ reason: "throttled" });
    expect(request).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(600_000);
    request.mockResolvedValue(ok);
    expect((await queue.run(request)).status).toBe(200);
    expect(queue.pausedUntil).toBe(0);
  });

  it("pausiert länger, wenn der Anbieter nach der Pause weiter bremst, aber zählt gleichzeitige Absagen nur einmal", async () => {
    const queue = new RequestQueue({ parallel: 3, limits: [{ count: 100, ms: 1_000 }] });
    const request = vi.fn().mockResolvedValue(limited());
    const all = Promise.allSettled([queue.run(request), queue.run(request), queue.run(request)]);
    await vi.advanceTimersByTimeAsync(1);
    expect(queue.pausedUntil - Date.now()).toBeGreaterThan(29_000);
    expect(queue.pausedUntil - Date.now()).toBeLessThanOrEqual(30_000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await all).every((r) => r.status === "rejected")).toBe(true);
    expect(queue.pausedUntil - Date.now()).toBeGreaterThan(100_000);
  });

  it("lässt eine Suche durch, auch wenn die Kurse ihre Grenze erreicht haben", async () => {
    const queue = new RequestQueue({ parallel: 1, limits: [{ count: 10, ms: 3_600_000 }] });
    const request = vi.fn().mockResolvedValue(ok);
    const prices = Promise.allSettled(Array.from({ length: 12 }, () => queue.run(request)));
    await vi.advanceTimersByTimeAsync(1);
    expect((await prices).filter((r) => r.status === "rejected")).toHaveLength(3);
    expect(queue.pausedUntil).toBeGreaterThan(Date.now());
    expect((await queue.run(request, "search")).status).toBe(200);
    await expect(queue.run(request)).rejects.toMatchObject({ reason: "throttled" });
  });

  it("gibt eine einzelne Anfrage auf, die immer abgewiesen wird, und erledigt die übrigen", async () => {
    const queue = new RequestQueue({ parallel: 3, limits: [{ count: 100, ms: 1_000 }] });
    const blocked = vi.fn().mockResolvedValue(limited());
    const from = Date.now();
    const all = Promise.allSettled([queue.run(blocked), ...Array.from({ length: 30 }, () => queue.run(() => new Promise((resolve) => setTimeout(() => resolve(ok), 50))))]);
    await vi.runAllTimersAsync();
    expect((await all).filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(blocked).toHaveBeenCalledTimes(3);
    expect(Date.now() - from).toBeLessThan(3 * 60_000);
  });

  it("steht nicht still, wenn jemand die Uhr zurückstellt", async () => {
    const queue = new RequestQueue({ parallel: 1, limits: [{ count: 2, ms: 60_000 }] });
    await Promise.all([queue.run(() => Promise.resolve(ok)), queue.run(() => Promise.resolve(ok))]);
    queue.restUntil(Date.now() + 1_000);
    vi.setSystemTime(Date.now() - 24 * 3_600_000);
    expect((await queue.run(() => Promise.resolve(ok))).status).toBe(200);
    expect(queue.pausedUntil).toBe(0);
  });
});
