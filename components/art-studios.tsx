"use client";
import { useMemo, useState } from "react";
import {
  Anchor,
  ArrowRight,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Drama,
  Flag,
  Waves,
} from "lucide-react";
import { blocksForDay, calendarEventIntervals, type Block } from "@/lib/engine";
import {
  addDays,
  clockMinutes,
  clockTime,
  displayTime,
  durationLabel,
  formatDate,
  weekday,
  type State,
  type Outcome,
} from "@/lib/model";
import { deadlineEntries } from "@/lib/deadlines";
import type { EditorState } from "./original/editor";
import { Dialog, OutcomeSelect } from "./original/ui";

const areas = {
  planner: "Planner",
  tasks: "Tasks",
  projects: "Projects",
  deadlines: "Deadlines",
  routines: "Routines",
  progress: "Progress",
  settings: "Settings",
};
type Area = keyof typeof areas;
export function StudioNav({
  experience,
  view,
  navigate,
}: {
  experience: "theatre" | "tides";
  view: Area;
  navigate: (area: Area) => void;
}) {
  const ids = Object.keys(areas) as Area[];
  if (experience === "theatre")
    return (
      <nav className="theatre-marque" aria-label="Workspace">
        <Drama aria-hidden="true" />
        <button onClick={() => navigate("planner")}>Paper Theatre</button>
        <select
          aria-label="Theatre departments"
          value={view}
          onChange={(e) => navigate(e.target.value as Area)}
        >
          {ids.map((id) => (
            <option key={id} value={id}>
              {id === "planner" ? "Onstage" : areas[id]}
            </option>
          ))}
        </select>
      </nav>
    );
  return (
    <nav className="tide-nav" aria-label="Workspace">
      <Anchor aria-hidden="true" />
      {ids.map((id) => (
        <button
          aria-current={view === id ? "page" : undefined}
          key={id}
          onClick={() => navigate(id)}
        >
          {id === "planner" ? "Almanac" : areas[id]}
        </button>
      ))}
    </nav>
  );
}

export type StudioProps = {
  state: State;
  date: string;
  today: string;
  setDate: (date: string) => void;
  edit: (modal: EditorState) => void;
  openBlock: (block: Block) => void;
  record: (block: Block, outcome: Outcome) => void;
  calendar: () => void;
  review: () => void;
};
function BlockOutcome({
  block,
  record,
}: {
  block: Block;
  record: StudioProps["record"];
}) {
  return block.kind === "external" ? null : (
    <OutcomeSelect
      compact
      label={"Outcome for " + block.title}
      value={block.outcome}
      onChange={(value) => record(block, value as Outcome)}
    />
  );
}
const time = (minute: number) => displayTime(clockTime(minute));
export function dayOpenings(state: State, date: string, blocks: Block[]) {
  const openings: { start: number; end: number }[] = [];
  if (!state.settings.workDays.includes(weekday(date))) return openings;
  const end = clockMinutes(state.settings.workEnd);
  let cursor = clockMinutes(state.settings.workStart);
  for (const b of blocks) {
    if (b.free || b.start >= end) continue;
    if (b.start > cursor) openings.push({ start: cursor, end: b.start });
    cursor = Math.max(cursor, b.start + b.duration);
  }
  if (cursor < end) openings.push({ start: cursor, end });
  return openings;
}
function DateInput({ date, setDate }: Pick<StudioProps, "date" | "setDate">) {
  return (
    <input
      aria-label="Planning date"
      type="date"
      value={date}
      onChange={(e) => {
        if (e.target.value) setDate(e.target.value);
      }}
    />
  );
}
export function TideTables(p: StudioProps) {
  const weekStart = addDays(p.date, -((weekday(p.date) + 6) % 7));
  const days = useMemo(() => {
    const events = calendarEventIntervals(p.state);
    return Array.from({ length: 7 }, (_, i) => {
      const date = addDays(weekStart, i),
        blocks = blocksForDay(p.state, date, events);
      const slots = dayOpenings(p.state, date, blocks);
      return {
        date,
        blocks,
        slots,
        minutes: slots.reduce((n, slot) => n + slot.end - slot.start, 0),
      };
    });
  }, [weekStart, p.state]);
  const day = days.find((d) => d.date === p.date)!;
  const [chosen, setChosen] = useState<{ date: string; start: number } | null>(
    null,
  );
  const picking =
    chosen?.date === p.date && day.slots.some((s) => s.start === chosen.start);
  const slot =
    day.slots.find(
      (s) => chosen?.date === p.date && s.start === chosen.start,
    ) ?? day.slots[0];
  const tasks = p.state.tasks.filter(
    (t) => t.status === "active" && !t.deletedProject,
  );
  const fits = slot
    ? tasks.filter((t) => {
        const n = t.remaining ?? t.estimate;
        return n !== null && n > 0 && n <= slot.end - slot.start;
      })
    : [];
  const window = Math.max(
    1,
    clockMinutes(p.state.settings.workEnd) -
      clockMinutes(p.state.settings.workStart),
  );
  const heights = days.map((d) => 130 - (100 * d.minutes) / window);
  let curve = "M -60 " + heights[0];
  heights.forEach((y, i) => {
    const x = i * 100 + 50,
      prev = heights[Math.max(i - 1, 0)];
    curve += ` C ${x - 50} ${prev} ${x - 50} ${y} ${x} ${y}`;
  });
  curve += " L 760 " + heights[6];
  return (
    <section className="tide-book">
      <header className="tide-mast">
        <div>
          <small>
            DAYLIGHT / {formatDate(weekStart)} —{" "}
            {formatDate(days[6].date, {
              month: "short",
              day: "numeric",
              year: "numeric",
            })}
          </small>
          <h1>Tide Tables</h1>
        </div>
        <button className="studio-link" onClick={p.calendar}>
          <CalendarDays size={16} /> Calendar & priorities
        </button>
      </header>
      <div className="chart-head">
        <span>
          <Waves size={17} /> Available working time
        </span>
        <div>
          <button
            aria-label="Previous week"
            onClick={() => p.setDate(addDays(p.date, -7))}
          >
            <ChevronLeft />
          </button>
          <button onClick={() => p.setDate(p.today)}>This week</button>
          <button
            aria-label="Next week"
            onClick={() => p.setDate(addDays(p.date, 7))}
          >
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className="tide-chart">
        <svg
          viewBox="0 0 700 160"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d={curve + " L 760 160 L -60 160 Z"} fill="#267778" />
          {Array.from({ length: 28 }, (_, i) => (
            <path
              key={i}
              d={curve}
              transform={"translate(0 " + i * 5 + ")"}
              fill="none"
              stroke={i === 0 ? "#184f52" : "#87c2b3"}
              strokeWidth={i === 0 ? 2 : 0.7}
            />
          ))}
        </svg>
        {days.map((d) => (
          <button
            key={d.date}
            aria-pressed={p.date === d.date}
            onClick={() => p.setDate(d.date)}
            aria-label={
              formatDate(d.date) + ", " + durationLabel(d.minutes) + " open"
            }
          >
            <span>
              {formatDate(d.date, { weekday: "short" })}{" "}
              <b>{d.date.slice(-2)}</b>
            </span>
            <strong>{durationLabel(d.minutes)}</strong>
          </button>
        ))}
      </div>
      <div className="harbour" data-picking={picking}>
        <div className="soundings">
          <header>
            <small>DAILY SOUNDINGS</small>
            <DateInput {...p} />
          </header>
          <h2>{formatDate(p.date, { weekday: "long" })}</h2>
          <h3>Choose an opening to schedule work</h3>
          <div className="opening-list">
            {day.slots.map((s) => (
              <button
                key={s.start}
                aria-pressed={picking && s.start === slot?.start}
                onClick={() => setChosen({ date: p.date, start: s.start })}
              >
                <span>
                  {time(s.start)} – {time(s.end)}
                </span>
                <strong>{durationLabel(s.end - s.start)}</strong>
              </button>
            ))}
          </div>
          {!slot && <p>No open interval in your working hours.</p>}
          <h3>Commitments</h3>
          {day.blocks.length === 0 && <p>No commitments on this date.</p>}
          {day.blocks.map((b) => (
            <div className="harbour-row" key={b.id}>
              <button onClick={() => p.openBlock(b)}>
                <small>{b.allDay ? "All day" : time(b.start)}</small>
                {b.title}
              </button>
              <BlockOutcome block={b} record={p.record} />
            </div>
          ))}
          <button className="studio-link" onClick={p.review}>
            Review this day <ArrowRight size={14} />
          </button>
        </div>
        <aside className="fitting">
          <button className="studio-link" onClick={() => setChosen(null)}>
            ← Back to the day
          </button>
          <h2>Work that fits</h2>
          <p>
            {slot
              ? "Tasks with remaining estimates inside the " +
                time(slot.start) +
                " – " +
                time(slot.end) +
                " opening."
              : "Select a day with open time to fit a task."}
          </p>
          {slot && (
            <>
              <ul>
                {fits.map((t) => (
                  <li key={t.id}>
                    <button
                      onClick={() =>
                        p.edit({
                          kind: "session",
                          taskId: t.id,
                          date: p.date,
                          start: clockTime(slot.start),
                        })
                      }
                    >
                      {t.title}
                      <span>{durationLabel(t.remaining ?? t.estimate)} ↗</span>
                    </button>
                  </li>
                ))}
              </ul>
              {!fits.length && <p>No estimated task fits this opening.</p>}
            </>
          )}
          <button
            className="studio-link"
            onClick={() =>
              p.edit(
                tasks.length
                  ? {
                      kind: "session",
                      date: p.date,
                      start: slot && clockTime(slot.start),
                    }
                  : { kind: "task" },
              )
            }
          >
            {tasks.length ? "Schedule manually" : "Add a task"}{" "}
            <ArrowRight size={15} />
          </button>
        </aside>
      </div>
    </section>
  );
}

export function PaperTheatre(p: StudioProps) {
  const blocks = useMemo(
    () => blocksForDay(p.state, p.date),
    [p.state, p.date],
  );
  const [focused, setFocused] = useState(false);
  const [selected, select] = useState<{ date: string; id: string } | null>(
    null,
  );
  const cue =
    blocks.find((b) => selected?.date === p.date && b.id === selected.id) ??
    blocks.find((b) => b.outcome === "pending") ??
    blocks[0];
  const index = cue ? blocks.indexOf(cue) : -1;
  const choose = (b: Block) => select({ date: p.date, id: b.id });
  const due = deadlineEntries(p.state).filter(
    (d) => !d.resolved && d.date === p.date,
  );
  const hasTask = p.state.tasks.some(
    (t) => t.status === "active" && !t.deletedProject,
  );
  return (
    <section className="playhouse">
      {focused && cue && (
        <Dialog title="In focus" onClose={() => setFocused(false)}>
          <div className="theatre-focus">
            <small>
              {cue.allDay ? "All day" : time(cue.start)} ·{" "}
              {durationLabel(cue.duration)}
            </small>
            <h2>{cue.title}</h2>
            {cue.kind !== "external" && (
              <label>
                Record outcome{" "}
                <BlockOutcome
                  block={cue}
                  record={(b, v) => {
                    choose(b);
                    p.record(b, v);
                    setFocused(false);
                  }}
                />
              </label>
            )}
            <button onClick={() => setFocused(false)}>
              Return to the stage
            </button>
          </div>
        </Dialog>
      )}
      <div className="stage-column">
        <header className="play-title">
          <DateInput {...p} />
          <h1>Paper Theatre</h1>
        </header>
        <div
          className="paper-stage"
          role="img"
          aria-label="A handmade moonlit stage framed by velvet curtains and gilded paper."
        >
          {cue && (
            <div
              className="cue-lantern"
              aria-hidden="true"
              style={{
                left:
                  (blocks.length === 1
                    ? 50
                    : 22 + (56 * index) / (blocks.length - 1)) + "%",
              }}
            >
              <span>{String(index + 1).padStart(2, "0")}</span>
            </div>
          )}
        </div>
        <article className="cue-card" key={p.date + ":" + (cue?.id || "empty")}>
          <small>
            {cue
              ? "CUE " +
                (index + 1) +
                " OF " +
                blocks.length +
                " · " +
                (cue.allDay
                  ? "ALL DAY"
                  : time(cue.start) + " · " + durationLabel(cue.duration))
              : "BEFORE THE CURTAIN"}
          </small>
          <h2>{cue?.title || "An open stage"}</h2>
          <div className="cue-actions">
            {cue ? (
              <>
                <button className="take-focus" onClick={() => setFocused(true)}>
                  Focus on this cue
                </button>
                <button onClick={() => p.openBlock(cue)}>
                  Open {cue.kind === "external" ? "event" : cue.kind} ↗
                </button>
                <BlockOutcome
                  block={cue}
                  record={(b, v) => {
                    choose(b);
                    p.record(b, v);
                  }}
                />
              </>
            ) : (
              <button
                onClick={() =>
                  p.edit(
                    hasTask
                      ? { kind: "session", date: p.date }
                      : { kind: "task" },
                  )
                }
              >
                {hasTask ? "Schedule the first cue" : "Create your first task"}{" "}
                <ArrowRight size={14} />
              </button>
            )}
          </div>
        </article>
        <div className="cue-controls">
          <button
            disabled={index <= 0}
            onClick={() => choose(blocks[index - 1])}
          >
            <ChevronLeft /> Previous cue
          </button>
          {index < blocks.length - 1 ? (
            <button onClick={() => choose(blocks[index + 1])}>
              Next cue <ChevronRight />
            </button>
          ) : (
            <button onClick={p.review}>
              Curtain call · Review <ArrowRight />
            </button>
          )}
        </div>
      </div>
      <details className="playbill">
        <summary>Open playbill · {blocks.length} cues</summary>
        <div className="bill-head">
          <BookOpen size={18} />
        </div>
        <h2>Playbill</h2>
        <p>
          {formatDate(p.date, {
            weekday: "long",
            month: "long",
            day: "numeric",
          })}
        </p>
        <ol>
          {blocks.map((b, i) => (
            <li key={b.id}>
              <button aria-pressed={cue?.id === b.id} onClick={() => choose(b)}>
                <small>{String(i + 1).padStart(2, "0")}</small>
                <span>
                  {b.title}
                  <em>
                    {b.allDay ? "All day" : time(b.start)} ·{" "}
                    {b.kind === "external" ? "calendar" : b.kind}
                  </em>
                </span>
              </button>
            </li>
          ))}
        </ol>
        {!blocks.length && <p>No cues scheduled for this performance.</p>}
        {due.map((d) => (
          <p key={d.kind + d.id} className="bill-due">
            <Flag size={14} /> Due · {d.title}
          </p>
        ))}
        <button
          className="bill-add"
          onClick={() =>
            p.edit(
              hasTask ? { kind: "session", date: p.date } : { kind: "task" },
            )
          }
        >
          + Add a cue
        </button>
        <div className="bill-foot">
          <button onClick={p.calendar}>Calendar & priorities ↗</button>
          <button onClick={p.review}>Daily review ↗</button>
        </div>
      </details>
    </section>
  );
}
