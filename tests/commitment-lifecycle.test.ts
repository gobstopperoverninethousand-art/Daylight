import test from "node:test";
import assert from "node:assert/strict";
import { emptyState, stateSchema, validateReferences, removeTask, removeProject, type Review } from "../lib/model";
import { removeDeadline, removeMilestone, taskHasClosedCommitment } from "../lib/commitment-lifecycle";
import { commitmentHistory, expireGeneratedTodos } from "../lib/commitment-context";
import { allProgressDestinations, progressDestinations } from "../lib/progress-update";
import { planningContext } from "../lib/planning-context";
import { assess, makeSnapshot } from "../lib/engine";

function fixture() {
  const s = emptyState();
  s.deadlines.push({ id: "d", title: "Macro", date: "2026-12-01", time: null, projectId: null, status: "active", notes: "Finish original assignment" });
  s.projects.push({ id: "p", title: "Robot", deadline: "2026-12-20", outcome: "Working robot", startingPoint: "", notes: "", status: "active", milestones: [{ id: "m", title: "PCB", date: "2026-12-01", approved: true, completed: false, dependsOn: [], estimate: null, reason: "Route board" }] });
  s.tasks.push({ id: "t", title: "Route PCB", deadlineId: null, projectId: "p", milestoneId: "m", estimate: null, remaining: null, importance: "normal", status: "active", notes: "", createdAt: "2026-12-01T12:00:00Z", completedAt: null, aiTodoDate: "2026-12-01" });
  const snapshot = makeSnapshot(s, "2026-12-01", "", "", "");
  const report: Review = { id: "r", date: "2026-12-01", createdAt: "2026-12-01T12:00:00Z", source: "rules", version: "test", focus: "", blocker: "", accomplishment: "PCB routed", assessment: assess(snapshot), snapshot: structuredClone(snapshot), commitmentUpdates: [{key: "milestone:m", note: "PCB routed"}] };
  s.reviews.push(report);
  return s;
}

test("overdue active commitments stay available in both destination lists", () => {
  const s = fixture();
  assert(progressDestinations(s, "2026-12-10").some(d => d.key === "deadline:d"));
  assert(progressDestinations(s, "2026-12-10", "p").some(d => d.key === "milestone:m"));
  assert(allProgressDestinations(s, "2026-12-10").some(d => d.key === "milestone:m"));
  s.deadlines[0].status = "resolved";
  assert(!progressDestinations(s, "2026-12-10").some(d => d.key === "deadline:d"));
  assert(progressDestinations(s, "2026-12-02").some(d => d.key === "deadline:d"));
});

test("task removal/expiry and parent rename preserve confirmed milestone history", () => {
  for (const expire of [false, true]) {
    const s = fixture();
    const before = JSON.stringify(s.reviews);
    if (expire) s.tasks = expireGeneratedTodos(s, "2026-12-03", 600);
    else removeTask(s, "t");
    s.projects[0].milestones[0].title = "Board routing and new revision";
    s.projects[0].milestones[0].reason = "Add revision after original routing";
    assert.equal(commitmentHistory(s).find(h => h.key === "milestone:m")?.updates[0].note, "PCB routed");
    assert.equal(JSON.stringify(s.reviews), before);
    assert.deepEqual(s.deletedCommitments, []);
  }
});

test("deleted milestone is closed, same-name replacement has no inherited progress, sessions stay intact", () => {
  const s = fixture();
  s.sessions.push({id: "session", taskId: "t", date: "2026-12-04", start: "10:00", duration: 60, outcome: "pending", actualMinutes: null, note: "", needsReview: false});
  const reports = JSON.stringify(s.reviews), sessions = JSON.stringify(s.sessions);
  assert(removeMilestone(s, "p", "m"));
  assert(taskHasClosedCommitment(s, s.tasks[0]));
  assert.equal(JSON.stringify(s.reviews), reports);
  assert.equal(JSON.stringify(s.sessions), sessions);
  s.projects[0].milestones.push({id: "new", title: "PCB", date: "2026-12-10", approved: true, completed: false, dependsOn: [], estimate: null, reason: "Different board"});
  assert.deepEqual(commitmentHistory(s).find(h => h.key === "milestone:new")?.updates, []);
  assert.equal(planningContext(s, s.tasks, "2026-12-03").closed_commitments[0].key, "milestone:m");
  assert(!allProgressDestinations(s, "2026-12-03").some(d => d.key === "milestone:m"));
  s.tasks[0].milestoneId = "new";
  assert(!taskHasClosedCommitment(s, s.tasks[0]));
  validateReferences(stateSchema.parse(s));
});

test("deletion guards are atomic and project deletion closes children without deleting reports", () => {
  const s = fixture();
  s.projects[0].milestones.push({...s.projects[0].milestones[0], id: "dependent", dependsOn: ["m"]});
  const before = JSON.stringify(s);
  assert.throws(() => removeMilestone(s, "p", "m"), /dependents/);
  assert.equal(JSON.stringify(s), before);
  const reports = JSON.stringify(s.reviews);
  assert(removeProject(s, "p", "2026-12-03", 600));
  assert(s.deletedCommitments.some(d => d.key === "milestone:m"));
  assert.equal(JSON.stringify(s.reviews), reports);
  assert(!allProgressDestinations(s, "2026-12-02").some(d => d.label.includes("PCB")));
  validateReferences(stateSchema.parse(s));
});

test("deadline deletion is explicit, legacy workspaces load without guessing deleted IDs", () => {
  const s = fixture();
  assert(removeDeadline(s, "d"));
  assert.equal(s.deletedCommitments[0].key, "deadline:d");
  assert.equal(removeDeadline(s, "d"), false);
  assert.equal(s.deletedCommitments.length, 1);
  const {deletedCommitments: ignored, ...legacy} = fixture();
  void ignored;
  assert.deepEqual(stateSchema.parse(legacy).deletedCommitments, []);
});
