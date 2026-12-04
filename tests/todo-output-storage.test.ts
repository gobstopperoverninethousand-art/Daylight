import test from "node:test";
import assert from "node:assert/strict";
import { emptyState, stateSchema, type State } from "../lib/model";
import { persistTodoDisplay } from "../lib/todo-output-storage";
import { planningContext } from "../lib/planning-context";

test("latest to-do displays survive reload without snapshots or decision memory entering planning context", () => {
  const current = emptyState();
  const run = (kind: State["aiRuns"][number]["kind"], id: string) => ({ id, kind, createdAt: "2026-12-03T12:00:00Z", version: "test", inputKey: "freshness", snapshot: { privateInput: "large snapshot" }, output: { summary: "Display explanation", recommendations: [{taskId: "t", reason: ""}], decisionMemory: [{rationale: "old advice"}] } });
  current.aiRuns.push(run("priorities", "old"), run("priorities", "main"), run("extras", "extra"), run("milestones", "report"));
  const saved = persistTodoDisplay(current);
  const reloaded = stateSchema.parse(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(reloaded.aiRuns.map(run => run.id), ["main", "extra", "report"]);
  assert.equal(reloaded.aiRuns[0].output.summary, "Display explanation");
  assert.deepEqual(reloaded.aiRuns[0].output.recommendations, [{taskId: "t", reason: ""}]);
  assert.equal(reloaded.aiRuns[0].inputKey, "freshness");
  assert.deepEqual(reloaded.aiRuns[0].snapshot, {});
  assert.equal(reloaded.aiRuns[0].output.decisionMemory, undefined);
  assert.equal(current.aiRuns.length, 4);
  assert.equal(saved.reviews, current.reviews);
  assert.equal(saved.tasks, current.tasks);
  assert.deepEqual(persistTodoDisplay(reloaded), reloaded);
  assert(!JSON.stringify(planningContext(reloaded, [])).includes("Display explanation"));
});
