import type { State } from "./model";

// Retain only the latest display result per bank, without bulky input snapshots
// or AI decision memory. Planning context never uses these saved explanations.
export function persistTodoDisplay(state: State): State {
  const latest = new Map<string, State["aiRuns"][number]>();
  for (const run of state.aiRuns) {
    if (run.kind === "priorities" || run.kind === "extras") latest.set(run.kind, run);
  }
  return {
    ...state,
    aiRuns: state.aiRuns.flatMap(run => {
      if (run.kind !== "priorities" && run.kind !== "extras") return [run];
      if (latest.get(run.kind) !== run) return [];
      const { decisionMemory, ...output } = run.output;
      void decisionMemory;
      return [{ ...run, snapshot: {}, output }];
    }),
  };
}
