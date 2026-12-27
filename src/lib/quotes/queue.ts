import type { HttpResponse } from "@/lib/sync/native";
import { QuoteError } from "./types";

/**
 * Warteschlange für alle Kursabfragen. Jeder Anbieter hat seine eigene, darin stehen Kursabruf, Suche
 * und Zusatzangaben hintereinander an. So bleibt Thesarium unter den Grenzen, egal wie groß das Depot ist
 * und wie viele Stellen der App gleichzeitig etwas wissen wollen.
 *
 * Bremst der Anbieter trotzdem (HTTP 429), hält die ganze Schlange an. Kurze Pausen wartet sie ab und
 * macht mit derselben Anfrage weiter. Bei langen gibt sie die Wartenden mit `throttled` zurück, damit
 * niemand minutenlang auf einen Knopf schaut. Den Rest holt index.ts nach der Pause.
 *
 * Für die Suche bleibt immer etwas frei: Kurse nutzen nur einen Teil jeder Grenze aus.
 */

/** Suche eines Menschen vor Kursen, Kurse vor Zusatzangaben. */
const ORDER = ["search", "price", "extra"] as const;
export type Priority = (typeof ORDER)[number];

export interface QueueRules {
  parallel: number;
  /** Höchstens `count` Anfragen in `ms` Millisekunden. Alle Regeln gelten zugleich. */
  limits: { count: number; ms: number }[];
}

/** So lange wartet die Schlange still. Dauert es länger, bekommen alle Bescheid. */
const PATIENCE_MS = 60_000;
/** Pausen nach dem ersten, zweiten, … Bremsen in Folge */
const BACKOFF_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000, 60 * 60_000];
/** Länger pausiert Thesarium nie. Liegt ein Ende weiter weg, wurde die Uhr zurückgestellt. */
const MAX_PAUSE_MS = 60 * 60_000;
/** Bremst der Anbieter nur bei einer bestimmten Anfrage, hält sie die anderen nicht ewig auf. */
const MAX_TRIES = 3;
/** Diesen Teil jeder Grenze nutzen Kurse und Zusatzangaben, der Rest gehört der Suche. */
const BACKGROUND_SHARE = 0.9;

const msUntil = (time: number) => {
  const left = time - Date.now();
  return left > 0 && left <= MAX_PAUSE_MS ? left : 0;
};

interface Job {
  request: () => Promise<HttpResponse>;
  priority: Priority;
  resolve: (response: HttpResponse) => void;
  reject: (error: unknown) => void;
  tries: number;
}

export class RequestQueue {
  private jobs: Job[] = [];
  private starts: number[] = [];
  private active = 0;
  private setbacks = 0;
  /** Bis dahin bremst der Anbieter alles */
  private paused = 0;
  /** Bis dahin ruhen nur Kurse und Zusatzangaben: Die eigene Grenze ist erreicht. */
  private resting = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly rules: QueueRules) {}

  /** Zeitpunkt, ab dem es weitergeht. 0, wenn nichts bremst. */
  get pausedUntil(): number {
    const wait = Math.max(msUntil(this.paused), msUntil(this.resting));
    return wait > 0 ? Date.now() + wait : 0;
  }

  /** Setzt eine Pause fort, die vor dem Neustart der App begonnen hat. Suchen darf man trotzdem. */
  restUntil(time: number): void {
    if (msUntil(time) > msUntil(this.resting)) this.resting = time;
  }

  run(request: () => Promise<HttpResponse>, priority: Priority = "price"): Promise<HttpResponse> {
    return new Promise((resolve, reject) => {
      this.jobs.push({ request, priority, resolve, reject, tries: 0 });
      this.advance();
    });
  }

  private advance(): void {
    clearTimeout(this.timer);
    while (this.jobs.length > 0 && this.active < this.rules.parallel) {
      const next = this.nextIndex();
      const wait = this.waitMs(this.jobs[next].priority);
      if (wait > PATIENCE_MS) {
        this.restUntil(Date.now() + wait);
        this.giveBack();
        return;
      }
      if (wait > 0) {
        this.timer = setTimeout(() => this.advance(), wait);
        return;
      }
      void this.start(this.jobs.splice(next, 1)[0]);
    }
  }

  private nextIndex(): number {
    const best = Math.min(...this.jobs.map((job) => ORDER.indexOf(job.priority)));
    return this.jobs.findIndex((job) => ORDER.indexOf(job.priority) === best);
  }

  /** Wie lange die nächste Anfrage noch warten muss. */
  private waitMs(priority: Priority): number {
    const now = Date.now();
    const isSearch = priority === "search";
    const longest = Math.max(...this.rules.limits.map((limit) => limit.ms));
    this.starts = this.starts.filter((start) => start > now - longest && start <= now);
    const waits = this.rules.limits.map(({ count, ms }) => {
      const oldest = this.starts[this.starts.length - (isSearch ? count : Math.ceil(count * BACKGROUND_SHARE))];
      return oldest === undefined ? 0 : oldest + ms - now;
    });
    return Math.max(0, msUntil(this.paused), isSearch ? 0 : msUntil(this.resting), ...waits);
  }

  private async start(job: Job): Promise<void> {
    this.active += 1;
    this.starts.push(Date.now());
    try {
      const response = await job.request();
      if (response.status === 429) this.slowDown(job, Number(response.headers["retry-after"]) * 1000);
      else {
        this.setbacks = 0;
        job.resolve(response);
      }
    } catch (e) {
      job.reject(e);
    } finally {
      this.active -= 1;
      this.advance();
    }
  }

  private slowDown(job: Job, retryAfterMs: number): void {
    // Mehrere Anfragen sind zugleich unterwegs. Werden alle abgewiesen, zählt das nur einmal.
    if (!msUntil(this.paused)) {
      const pause = BACKOFF_MS[Math.min(this.setbacks, BACKOFF_MS.length - 1)];
      this.paused = Date.now() + Math.min(Math.max(pause, retryAfterMs || 0), MAX_PAUSE_MS);
      this.setbacks += 1;
    }
    job.tries += 1;
    if (job.tries < MAX_TRIES) this.jobs.unshift(job);
    else job.reject(new QuoteError("throttled", "HTTP 429"));
    if (msUntil(this.paused) > PATIENCE_MS) this.giveBack();
  }

  private giveBack(): void {
    for (const { reject } of this.jobs.splice(0)) reject(new QuoteError("throttled", "HTTP 429"));
  }
}

/**
 * Yahoo nennt keine Grenzen. Nutzer berichten von stundenlangen Sperren nach rund 950 schnellen Abfragen,
 * Thesarium bleibt deutlich darunter. OpenFIGI und Alpaca nennen ihre Grenzen: 25 und 200 in der Minute.
 */
export const yahooQueue = new RequestQueue({ parallel: 3, limits: [{ count: 5, ms: 1_000 }, { count: 100, ms: 60_000 }, { count: 700, ms: 3_600_000 }] });
export const openFigiQueue = new RequestQueue({ parallel: 1, limits: [{ count: 24, ms: 60_000 }] });
export const alpacaQueue = new RequestQueue({ parallel: 3, limits: [{ count: 180, ms: 60_000 }] });
