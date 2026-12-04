import type { Task } from "./model";

function titleParts(title: string) {
  const normalized = title.normalize("NFKC").toLowerCase()
    // Date decoration used by milestone titles; don't strip arbitrary numbers.
    .replace(/^\s*(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{4})?)\s*[·:–—-]\s*/, "")
    .replace(/^\s*work\s+on\s+/i, "").replace(/\s+/g, " ").trim();
  const count = normalized.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+) (?=core\b)/)?.[1];
  return { normalized, count, withoutCount: normalized.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+) (?=core\b)/, "") };
}

export function sameTodoWork(a: Task, b: Task) {
  if (a.deadlineId !== b.deadlineId || a.milestoneId !== b.milestoneId || a.projectId !== b.projectId) return false;
  const left = titleParts(a.title), right = titleParts(b.title);
  if (left.normalized === right.normalized) return true;
  // A shortened title may omit the count in "four core MIT responses".
  // Conflicting explicit counts and all other numbers/aspect names stay distinct.
  return !!(a.deadlineId || a.milestoneId || a.projectId) &&
    !(left.count && right.count && left.count !== right.count) &&
    left.withoutCount.split(" ").length >= 4 && left.withoutCount === right.withoutCount;
}

// Retain the existing API name. Also resolve older AI-to-AI copies, without
// deleting records or ever merging two manually entered tasks.
export function manualTaskAliases(tasks: Task[], scheduled: Set<string>) {
  const aliases = new Map<string, string>();
  const preferred = tasks.filter(task => task.status === "active" && !task.deletedProject).sort((a,b) =>
    Number(!!a.aiTodoDate) - Number(!!b.aiTodoDate) ||
    Number(b.estimate !== null || b.remaining !== null) - Number(a.estimate !== null || a.remaining !== null) ||
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  for (const [index, task] of preferred.entries()) {
    if (!task.aiTodoDate || scheduled.has(task.id)) continue;
    const existing = preferred.slice(0,index).find(other => !aliases.has(other.id) && sameTodoWork(task,other));
    if (existing) aliases.set(task.id,existing.id);
  }
  return aliases;
}
