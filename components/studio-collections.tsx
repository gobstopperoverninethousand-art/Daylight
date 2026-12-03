"use client";
import { useState, type ReactNode } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Flag,
  LifeBuoy,
  VenetianMask,
} from "lucide-react";
import { dayOpenings } from "./art-studios";
import {
  blocksForDay,
  calendarEventIntervals,
  zonedParts,
  taskDue,
} from "@/lib/engine";
import { deadlineEntries } from "@/lib/deadlines";
import {
  addDays,
  clockTime,
  displayTime,
  defaultSessionDuration,
  durationLabel,
  formatDate,
  type State,
} from "@/lib/model";
import type { EditorState } from "./original/editor";

type Collection = "tasks" | "projects" | "deadlines" | "routines";
const singular = {
  tasks: "task",
  projects: "project",
  deadlines: "deadline",
  routines: "routine",
} as const;
type Entry = { title: string; note: string; group: string; modal: EditorState };
export function entries(state: State, area: Collection): Entry[] {
  switch (area) {
    case "tasks":
      return state.tasks
        .filter((t) => t.status === "active" && !t.deletedProject)
        .map((t) => ({
          title: t.title,
          note: [
            durationLabel(t.remaining ?? t.estimate),
            taskDue(state, t) && "Due " + formatDate(taskDue(state, t)!),
            t.notes,
          ]
            .filter(Boolean)
            .join(" · "),
          group:
            state.projects.find((p) => p.id === t.projectId)?.title ||
            "Independent work",
          modal: { kind: "task", id: t.id },
        }));
    case "projects":
      return state.projects
        .filter((p) => p.status === "active")
        .map((p) => ({
          title: p.title,
          note: p.outcome,
          group: formatDate(p.deadline, { month: "long", year: "numeric" }),
          modal: { kind: "project", id: p.id },
        }));
    case "deadlines":
      return deadlineEntries(state)
        .filter((d) => !d.resolved)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((d) => ({
          title: d.title,
          note:
            formatDate(d.date, {
              weekday: "long",
              month: "long",
              day: "numeric",
            }) + (d.time ? " · " + d.time : ""),
          group: formatDate(d.date, { month: "long", year: "numeric" }),
          modal: {
            kind: d.kind,
            id: d.id,
            projectId: d.projectId ?? undefined,
          },
        }));
    case "routines":
      return state.routines
        .filter((r) => !r.deletedAt)
        .map((r) => ({
          title: r.title,
          note:
            durationLabel(r.duration) +
            " · " +
            (r.recurrenceUnit === "days"
              ? "Every " + (r.recurrenceInterval || 1) + " day(s)"
              : r.days
                  .map(
                    (day) =>
                      ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day],
                  )
                  .join(", ")),
          group: r.paused
            ? "Paused"
            : r.untimed
              ? "Any time"
              : "Timed routines",
          modal: { kind: "routine", id: r.id },
        }));
  }
}
export function StudioCollection({
  area,
  experience,
  state,
  edit,
  date,
  children,
}: {
  area: Collection;
  experience: "tides" | "theatre";
  state: State;
  date: string;
  edit: (modal: EditorState) => void;
  children: ReactNode;
}) {
  const [manage, setManage] = useState(false),
    [current, setCurrent] = useState<string | null>(null),
    [group, setGroup] = useState<string | null>(null);
  const [finding, setFinding] = useState<string | null>(null);
  const wanted = state.tasks.find((t) => t.id === finding);
  if (experience === "tides" && area === "tasks" && wanted) {
    const now = zonedParts(new Date().toISOString(), state.settings.timezone);
    const first = date > now.day ? date : now.day;
    const events = calendarEventIntervals(state);
    const duration = defaultSessionDuration(wanted);
    const options = Array.from({ length: 7 }, (_, i) =>
      addDays(first, i),
    ).flatMap((day) => {
      const slots = dayOpenings(state, day, blocksForDay(state, day, events));
      for (const slot of slots) {
        const start = Math.max(slot.start, day === now.day ? now.minute : 0);
        if (slot.end - start >= duration) return [{ day, start }];
      }
      return [];
    });
    return (
      <section className="tides-collection studio-collection time-finder">
        <button onClick={() => setFinding(null)}>← Tasks</button>
        <h1>Find time</h1>
        <h2>{wanted.title}</h2>
        <p>
          {durationLabel(duration)} · First available start each day,{" "}
          {formatDate(first)} – {formatDate(addDays(first, 6))}
        </p>
        {options.map((o) => (
          <button
            className="time-option"
            key={o.day}
            onClick={() =>
              edit({
                kind: "session",
                taskId: wanted.id,
                date: o.day,
                start: clockTime(o.start),
              })
            }
          >
            {formatDate(o.day, {
              weekday: "short",
              month: "short",
              day: "numeric",
            })}{" "}
            <strong>{displayTime(clockTime(o.start))} →</strong>
          </button>
        ))}
        {!options.length && (
          <p>No opening fits this duration in these seven days.</p>
        )}
        <button
          onClick={() =>
            edit({ kind: "session", taskId: wanted.id, date: first })
          }
        >
          Choose another time
        </button>
      </section>
    );
  }
  const items = entries(state, area);
  const groups = Array.from(new Set(items.map((i) => i.group)));
  const selectedGroup = group && groups.includes(group) ? group : groups[0];
  const selected =
    items.find((i) => i.modal.kind + ":" + i.modal.id === current) ?? items[0];
  const index = selected ? items.indexOf(selected) : -1;
  function choose(item: Entry) {
    setCurrent(item.modal.kind + ":" + item.modal.id);
  }
  const create = () => edit({ kind: singular[area] });
  if (manage)
    return (
      <>
        <button className="studio-return" onClick={() => setManage(false)}>
          ←{" "}
          {experience === "theatre"
            ? "Back to casting book"
            : "Back to register"}
        </button>
        {children}
      </>
    );
  return (
    <section className={"studio-collection " + experience + "-collection"}>
      <header>
        <div>
          {experience === "theatre" ? <VenetianMask /> : <LifeBuoy />}
          <small>
            {experience === "theatre"
              ? "PAPER THEATRE / CASTING BOOK"
              : "TIDE TABLES / REGISTER"}
          </small>
        </div>
        <h1>{area}</h1>
        <div className="collection-tools">
          <button onClick={create}>+ Add {singular[area]}</button>
          <button onClick={() => setManage(true)}>Manage {area} ↗</button>
        </div>
      </header>
      {experience === "tides" ? (
        <div className="register">
          <nav aria-label="Register sections">
            {groups.map((g) => (
              <button
                key={g}
                aria-pressed={g === selectedGroup}
                onClick={() => setGroup(g)}
              >
                <Flag size={14} />
                {g}
              </button>
            ))}
          </nav>
          <div>
            {items
              .filter((i) => i.group === selectedGroup)
              .map((i) => (
                <div className="register-line" key={i.modal.kind + i.modal.id}>
                  <button
                    className="register-entry"
                    key={i.modal.kind + i.modal.id}
                    onClick={() => edit(i.modal)}
                  >
                    <strong>{i.title}</strong>
                    <span>{i.note}</span>↗
                  </button>
                  {area === "tasks" && (
                    <button onClick={() => setFinding(i.modal.id ?? null)}>
                      Find time
                    </button>
                  )}
                </div>
              ))}
          </div>
        </div>
      ) : (
        selected && (
          <div className="casting">
            <select
              aria-label={"Select from " + area}
              value={index}
              onChange={(e) => choose(items[Number(e.target.value)])}
            >
              {items.map((i, n) => (
                <option key={i.modal.kind + i.modal.id} value={n}>
                  {i.title}
                </option>
              ))}
            </select>
            <article key={selected.modal.kind + selected.modal.id}>
              <small>{selected.group}</small>
              <h2>{selected.title}</h2>
              <p>{selected.note}</p>
              <button onClick={() => edit(selected.modal)}>
                Edit {selected.modal.kind} ↗
              </button>
              {area === "tasks" && (
                <button
                  onClick={() =>
                    edit({ kind: "session", taskId: selected.modal.id, date })
                  }
                >
                  Schedule a cue ↗
                </button>
              )}
            </article>
            <footer>
              <button
                aria-label="Previous record"
                disabled={!index}
                onClick={() => choose(items[index - 1])}
              >
                <ChevronLeft />
              </button>
              {index + 1} / {items.length}
              <button
                aria-label="Next record"
                disabled={index === items.length - 1}
                onClick={() => choose(items[index + 1])}
              >
                <ChevronRight />
              </button>
            </footer>
          </div>
        )
      )}
      {!items.length && (
        <p className="collection-empty">
          No current {area}. Add your first {singular[area]} above.
        </p>
      )}
    </section>
  );
}
