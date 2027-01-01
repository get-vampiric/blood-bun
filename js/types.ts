/** A whole number. Blood reads it as `i64`. A plain `number` becomes `f64`. */
export type Int = number & { readonly __int?: never }

const shared = globalThis as unknown as Record<symbol, ((work?: () => unknown) => AbortSignal | undefined) | undefined>

/** Aborts when Blood stops waiting for this call. Pass it on, as in `fetch(url, { signal: signal() })`. */
export function signal(): AbortSignal {
  return shared[Symbol.for('blood-bun.signal')]?.() ?? new AbortController().signal
}

/** Runs when the program ends, for a package that sends in batches. It gets up to five seconds. */
export function onExit(work: () => unknown): void {
  shared[Symbol.for('blood-bun.onExit')]?.(work)
}
