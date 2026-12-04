import type { State } from "./model";
import { makeSnapshot } from "./engine";
import { localInstant } from "./google-plan";

// Only the to-do planner uses whole-day capacity. Calendar/progress calculations
// elsewhere retain their real-time behavior, and evidence remains current.
export function wholeDayPlanningSnapshot(state: State, day: string, now: Date) {
  const start = new Date(localInstant(day, "00:00", state.settings.timezone));
  const snapshot = makeSnapshot(state, day, "", "", "", start);
  const syncedAt = state.settings.lastSync ? Date.parse(state.settings.lastSync) : NaN;
  return {
    ...snapshot,
    generated_at: now.toISOString(),
    calendar_stale: !Number.isFinite(syncedAt) || +now - syncedAt > 86400000,
    planning_basis: "whole_day",
    availability: {
      ...snapshot.availability,
      basis: "Whole planning day and subsequent days within the horizon, minus recorded commitments. Today's elapsed hours are not removed. These figures are not time remaining from now or a limit on today's recommendations.",
    },
    // Whole-day prose can describe archived projects; use scoped history.
    prior_review: null,
  };
}
