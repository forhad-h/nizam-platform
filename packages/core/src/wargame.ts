import type { Coa, Phase } from "./coas";

/**
 * Monte Carlo wargaming of a course of action (Plan 12). Each phase may fall
 * short (its chance of achieving what it is for) and may run over (up to its
 * slip, as a share of its planned length; small overruns are likelier than
 * large ones). A phase that runs over pushes back every phase planned to start
 * after it ends. Thousands of runs give the chance the whole plan works, the
 * chance it finishes by its planned end, and when it likely finishes.
 *
 * The random draws are seeded from the plan, so everyone in the room sees the
 * same numbers for the same plan.
 */
export interface WargameResult {
  runs: number;
  /** Share of runs in which every phase achieved what it was for. */
  success: number;
  /** Share of runs that finished by the planned end. */
  onTime: number;
  plannedEnd: number;
  /** Finish times, epoch ms: half the runs finish by p50, nine in ten by p90. */
  p50: number;
  p90: number;
  /** The phase that fails most often, when any can fail. */
  weakest: { id: string; name: string; failRate: number } | null;
}

/** A small, fast seeded generator (mulberry32): the same seed gives the same draws. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A 32-bit seed from text (FNV-1a). */
export function seedFrom(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The value below which a share q of the sorted values fall (nearest rank). */
export function quantile(sorted: ReadonlyArray<number>, q: number): number {
  if (sorted.length === 0) return Number.NaN;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))] as number;
}

/** What the draws depend on: the phases' times and odds, so editing the summary doesn't change the numbers. */
const seedText = (coa: Pick<Coa, "id" | "phases">) =>
  coa.id + coa.phases.map((p) => `|${p.start},${p.end},${p.chance ?? 1},${p.slip ?? 0}`).join("");

export function wargame(coa: Pick<Coa, "id" | "phases">, runs = 2000, random = seededRandom(seedFrom(seedText(coa)))): WargameResult | null {
  const phases: Phase[] = [...coa.phases].filter((p) => p.end > p.start).sort((a, b) => a.start - b.start || a.end - b.end);
  if (phases.length === 0) return null;
  const plannedEnd = Math.max(...phases.map((p) => p.end));
  const fails = new Array<number>(phases.length).fill(0);
  const finishes: number[] = [];
  let successes = 0;
  let onTime = 0;
  for (let r = 0; r < runs; r++) {
    const ends: number[] = [];
    let ok = true;
    phases.forEach((p, i) => {
      // Pushed back by the latest overrun of any phase planned to end before this one starts.
      let delay = 0;
      for (let j = 0; j < i; j++) if ((phases[j] as Phase).end <= p.start) delay = Math.max(delay, (ends[j] as number) - (phases[j] as Phase).end);
      const u = random();
      const overrun = (p.slip ?? 0) * (p.end - p.start) * u * u;
      ends.push(p.end + delay + overrun);
      if (random() >= (p.chance ?? 1)) {
        ok = false;
        fails[i] = (fails[i] as number) + 1;
      }
    });
    const finish = Math.max(...ends);
    finishes.push(finish);
    if (ok) successes++;
    if (finish <= plannedEnd) onTime++;
  }
  finishes.sort((a, b) => a - b);
  let weakest: WargameResult["weakest"] = null;
  fails.forEach((f, i) => {
    if (f > 0 && (!weakest || f / runs > weakest.failRate)) weakest = { id: (phases[i] as Phase).id, name: (phases[i] as Phase).name, failRate: f / runs };
  });
  return { runs, success: successes / runs, onTime: onTime / runs, plannedEnd, p50: quantile(finishes, 0.5), p90: quantile(finishes, 0.9), weakest };
}
