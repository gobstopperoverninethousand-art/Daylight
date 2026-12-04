import type { State, Task } from "./model";

export function recordCommitmentDeletion(state: State, key: string, title: string, taskIds: string[] = []) {
  if (state.deletedCommitments.some(record => record.key === key)) return;
  state.deletedCommitments.push({ key, title, deletedAt: new Date().toISOString(), taskIds });
}

export function removeDeadline(state: State, id: string) {
  const deadline = state.deadlines.find(record => record.id === id);
  if (!deadline) return false;
  recordCommitmentDeletion(state, `${deadline.historicalKind ?? "deadline"}:${id}`, deadline.title,
    state.tasks.filter(task => task.deadlineId === id).map(task => task.id));
  state.deadlines = state.deadlines.filter(record => record.id !== id);
  for (const task of state.tasks) if (task.deadlineId === id) task.deadlineId = null;
  return true;
}

export function removeMilestone(state: State, projectId: string, id: string) {
  const project = state.projects.find(record => record.id === projectId);
  const milestone = project?.milestones.find(record => record.id === id);
  if (!project || !milestone) return false;
  if (project.milestones.some(record => record.dependsOn.includes(id)))
    throw new Error("Remove this milestone from its dependents first.");
  recordCommitmentDeletion(state, `milestone:${id}`, milestone.title,
    state.tasks.filter(task => task.milestoneId === id).map(task => task.id));
  project.milestones = project.milestones.filter(record => record.id !== id);
  for (const task of state.tasks) if (task.milestoneId === id) task.milestoneId = null;
  return true;
}

// Preserve leftover cards/sessions, but do not revive their deleted obligation.
// An explicit new deadline/milestone connection establishes a new current scope.
export function taskHasClosedCommitment(state: State, task: Task) {
  const closed = state.deletedCommitments.filter(record => record.taskIds.includes(task.id));
  if (!closed.length) return false;
  const keys = [task.deadlineId && `deadline:${task.deadlineId}`, task.milestoneId && `milestone:${task.milestoneId}`].filter(Boolean);
  return !keys.some(key => !state.deletedCommitments.some(record => record.key === key));
}
