"use client";
import { useEffect, useState, type ReactNode, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { entries } from "./studio-collections";
import { blocksForDay, zonedParts, type Block } from "@/lib/engine";
import { getExperience, type WorldId } from "@/lib/experiences";
import {
  addDays,
  clockTime,
  displayTime,
  durationLabel,
  defaultSessionDuration,
  formatDate,
  type Outcome,
} from "@/lib/model";
import { dayOpenings, type StudioProps } from "./art-studios";
import { OutcomeSelect } from "./original/ui";

function move(change: () => void) {
  if (
    document.startViewTransition &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    document.startViewTransition(() => flushSync(change));
  } else change();
}
const places = {
  lanternwick: [
    "Street",
    "Workshop",
    "Buildings",
    "Town clock",
    "Tram stops",
    "Evening walk",
    "Town hall",
  ],
  glasshouse: [
    "Trellis",
    "Cuttings",
    "Plant beds",
    "Bloom dates",
    "Watering",
    "Field notes",
    "Potting shed",
  ],
  bottle: [
    "Chart table",
    "Cargo",
    "Holds",
    "Ports",
    "Watches",
    "Logbook",
    "Cabin",
  ],
  pantheon: [
    "Workbench",
    "Fragments",
    "Great hall",
    "Exhibitions",
    "Rounds",
    "Conservation log",
    "Office",
  ],
  radio: [
    "On air",
    "Requests",
    "Stations",
    "Air dates",
    "Programming",
    "Broadcast log",
    "Control room",
  ],
  darkroom: [
    "Contact sheet",
    "Exposures",
    "Expeditions",
    "Deliveries",
    "Dive schedule",
    "Dive log",
    "Equipment",
  ],
};
const sections = [
  "planner",
  "tasks",
  "projects",
  "deadlines",
  "routines",
  "progress",
  "settings",
] as const;
const icons = {
  lanternwick: "house",
  glasshouse: "herb",
  bottle: "anchor",
  pantheon: "column",
  radio: "mic",
  darkroom: "camera",
};
function Sprite({ name }: { name: string }) {
  return (
    <img className="world-sprite" src={"/art/worlds/" + name + ".svg"} alt="" />
  );
}
export function WorldNav({
  world,
  view,
  navigate,
}: {
  world: WorldId;
  view: string;
  navigate: (v: (typeof sections)[number]) => void;
}) {
  return (
    <nav className="world-nav" aria-label="Workspace">
      <Sprite name={icons[world]} />
      <strong>{getExperience(world).name}</strong>
      <select
        aria-label="Workspace section"
        value={view}
        onChange={(e) => {
          const section = e.target.value as (typeof sections)[number];
          navigate(section);
        }}
      >
        {sections.map((s, i) => (
          <option key={s} value={s}>
            {places[world][i]} · {s}
          </option>
        ))}
      </select>
    </nav>
  );
}
type Props = StudioProps & { world: WorldId };
const when = (b: Block) =>
  b.allDay ? "All day" : displayTime(clockTime(b.start));
function Evidence({ b, p }: { b: Block; p: Props }) {
  return (
    <div className="world-evidence">
      <button onClick={() => p.openBlock(b)}>
        {when(b)} · {b.title} ↗
      </button>
      {b.kind !== "external" && (
        <OutcomeSelect
          label={"Outcome for " + b.title}
          value={b.outcome}
          onChange={(v) => p.record(b, v as Outcome)}
        />
      )}
    </div>
  );
}
function Scene({ p }: { p: Props }) {
  const blocks = blocksForDay(p.state, p.date),
    tasks = p.state.tasks.filter(
      (t) => t.status === "active" && !t.deletedProject,
    ),
    projects = p.state.projects.filter((t) => t.status === "active");
  const [pick, setPick] = useState(""),
    [station, setStation] = useState(""),
    [minutes, setMinutes] = useState(30),
    [develop, setDevelop] = useState(false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (p.world !== "radio") return;
    const timer = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, [p.world]);
  const selected = blocks.find((b) => b.id === pick) ?? blocks[0],
    task = tasks.find((t) => t.id === pick) ?? tasks[0],
    project = projects.find((x) => x.id === station) ?? projects[0];
  const openings = dayOpenings(p.state, p.date, blocks);
  const add = () => p.edit({ kind: "task" });
  if (p.world === "lanternwick")
    return (
      <>
        <div className="village">
          {blocks.map((b, i) => (
            <button
              key={b.id}
              style={{ order: b.start }}
              aria-pressed={selected === b}
              onClick={() => move(() => setPick(b.id))}
            >
              <Sprite
                name={b.kind === "external" ? "tram" : i % 2 ? "shop" : "house"}
              />
              <span>{when(b)}</span>
              <b>{b.title}</b>
            </button>
          ))}
          {openings.map((slot) => (
            <button
              key={slot.start}
              className="village-gap"
              style={{ order: slot.start }}
              onClick={() =>
                tasks.length
                  ? p.edit({
                      kind: "session",
                      date: p.date,
                      start: clockTime(slot.start),
                    })
                  : add()
              }
            >
              <Sprite name="tree" />
              <span>{displayTime(clockTime(slot.start))}</span>
              <b>{durationLabel(slot.end - slot.start)} open</b>
            </button>
          ))}
          {!blocks.length && (
            <button
              onClick={() =>
                tasks.length ? p.edit({ kind: "session", date: p.date }) : add()
              }
            >
              <Sprite name="shop" />
              Open the workshop
            </button>
          )}
        </div>
        {selected && (
          <div className="town-window" key={selected.id}>
            <Evidence b={selected} p={p} />
          </div>
        )}
        <button
          onClick={() =>
            tasks.length ? p.edit({ kind: "session", date: p.date }) : add()
          }
        >
          Add a stop
        </button>
      </>
    );
  if (p.world === "glasshouse")
    return (
      <div className="conservatory">
        <div className="cuttings">
          <h2>Choose a cutting</h2>
          {tasks.map((t) => (
            <button
              key={t.id}
              aria-pressed={task === t}
              onClick={() => move(() => setPick(t.id))}
            >
              <Sprite name={t.projectId ? "rose" : "sprout"} />
              {t.title}
            </button>
          ))}
          <button onClick={add}>+ New task</button>
        </div>
        <div className="trellis">
          <h2>{task?.title ?? "Open trellis"}</h2>
          <p>
            {task
              ? durationLabel(defaultSessionDuration(task)) +
                " · Choose a wire to schedule"
              : "Create a task to plant it here."}
          </p>
          {openings.map((s) => (
            <button
              key={s.start}
              disabled={!task || defaultSessionDuration(task) > s.end - s.start}
              onClick={() =>
                task &&
                p.edit({
                  kind: "session",
                  taskId: task.id,
                  date: p.date,
                  start: clockTime(s.start),
                })
              }
            >
              <Sprite name="herb" />
              {displayTime(clockTime(s.start))} —{" "}
              {displayTime(clockTime(s.end))}
            </button>
          ))}
          {!openings.length && <p>No open working time this day.</p>}
          {blocks.length > 0 && (
            <details className="planted">
              <summary>On the trellis · {blocks.length}</summary>
              {blocks.map((b) => (
                <Evidence key={b.id} b={b} p={p} />
              ))}
            </details>
          )}
        </div>
      </div>
    );
  if (p.world === "bottle") {
    const fits = openings.filter((s) => s.end - s.start >= minutes);
    return (
      <div className="rigging">
        <Sprite name="ship" />
        <div>
          <h2>Measure a stretch of time</h2>
          <label>
            Length of rope · {durationLabel(minutes)}
            <input
              type="range"
              min="5"
              max="180"
              step="5"
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
            />
          </label>
          <div
            className="rope"
            style={{ width: 20 + (minutes / 180) * 80 + "%" }}
          />
          <p>
            {fits.length} openings of at least {durationLabel(minutes)}
          </p>
          {fits.map((s) => (
            <details key={s.start}>
              <summary>
                {displayTime(clockTime(s.start))} –{" "}
                {displayTime(clockTime(s.end))}
              </summary>
              {tasks
                .filter((t) => defaultSessionDuration(t) <= minutes)
                .map((t) => (
                  <button
                    key={t.id}
                    onClick={() =>
                      p.edit({
                        kind: "session",
                        date: p.date,
                        start: clockTime(s.start),
                        taskId: t.id,
                      })
                    }
                  >
                    {t.title} · {durationLabel(defaultSessionDuration(t))}
                  </button>
                ))}
              {!tasks.some((t) => defaultSessionDuration(t) <= minutes) && (
                <p>No task fits this length.</p>
              )}
            </details>
          ))}
          <button onClick={add}>Add cargo · New task</button>
        </div>
      </div>
    );
  }
  if (p.world === "pantheon")
    return (
      <div className="sculpture-hall">
        <div className="plinth">
          <div
            className="marble-study"
            role="img"
            aria-label="A marble bust under restoration"
            key={project?.id}
          />
          {project && (
            <div className="restored-pieces" aria-label="Milestone progress">
              {project.milestones
                .filter((m) => m.approved)
                .map((m) => (
                  <span
                    key={m.id}
                    title={m.title}
                    data-restored={m.completed}
                  />
                ))}
            </div>
          )}
          <h2>{project?.title ?? "An empty plinth"}</h2>
          <select
            aria-label="Choose sculpture"
            value={project?.id ?? ""}
            onChange={(e) => setStation(e.target.value)}
          >
            {!project && <option>No active projects</option>}
            {projects.map((x) => (
              <option key={x.id} value={x.id}>
                {x.title}
              </option>
            ))}
          </select>
          <button onClick={() => p.edit({ kind: "project" })}>
            Commission project
          </button>
        </div>
        {project && (
          <article key={project.id}>
            <h2>Restoration bench</h2>
            <p>{project.outcome}</p>
            {project.milestones
              .filter((m) => m.approved)
              .map((m) => (
                <button
                  key={m.id}
                  onClick={() =>
                    p.edit({
                      kind: "milestone",
                      projectId: project.id,
                      id: m.id,
                    })
                  }
                >
                  {m.completed ? "◆" : "◇"} {m.title} · {formatDate(m.date)}
                </button>
              ))}
            <button
              onClick={() =>
                p.edit({ kind: "milestone", projectId: project.id })
              }
            >
              + Milestone
            </button>
            <h3>Work fragments</h3>
            {tasks
              .filter((t) => t.projectId === project.id)
              .map((t) => (
                <button
                  key={t.id}
                  onClick={() =>
                    p.edit({ kind: "session", taskId: t.id, date: p.date })
                  }
                >
                  {t.title} · Schedule
                </button>
              ))}
            <button
              onClick={() => p.edit({ kind: "task", projectId: project.id })}
            >
              + Task
            </button>
          </article>
        )}
      </div>
    );
  if (p.world === "radio") {
    const clock = zonedParts(now.toISOString(), p.state.settings.timezone);
    const minute =
      clock.day === p.date ? clock.minute : clock.day < p.date ? 0 : 1440;
    const onAir = blocks.find(
      (b) => !b.allDay && b.start <= minute && b.start + b.duration > minute,
    );
    const next = blocks.find((b) => !b.allDay && b.start > minute);

    const list = tasks.filter(
      (t) =>
        station === "all" ||
        (!station ? !t.projectId : t.projectId === station),
    );
    return (
      <div className="receiver">
        <div className="radio-face">
          <Sprite name="radio" />
          <small>{onAir ? "ON AIR" : "OFF AIR"}</small>
          <h2>{onAir?.title ?? "Request line"}</h2>
          {next && (
            <p>
              Up next · {when(next)} · {next.title}
            </p>
          )}
          {onAir && <Evidence b={onAir} p={p} />}
          <select
            aria-label="Tune station"
            value={station}
            onChange={(e) => setStation(e.target.value)}
          >
            <option value="">Independent work</option>
            <option value="all">All stations</option>
            {projects.map((x) => (
              <option value={x.id} key={x.id}>
                {x.title}
              </option>
            ))}
          </select>
          <div className="dial">
            <i
              style={{
                left:
                  (station === "all"
                    ? 92
                    : station
                      ? 12 +
                        ((projects.findIndex((x) => x.id === station) + 1) *
                          68) /
                          projects.length
                      : 5) + "%",
              }}
            />
          </div>
        </div>
        <div className="playlist" key={station}>
          <h2>Queue a broadcast</h2>
          {list.map((t) => (
            <button
              key={t.id}
              onClick={() =>
                p.edit({ kind: "session", date: p.date, taskId: t.id })
              }
            >
              {t.title}
              <small>{durationLabel(t.remaining ?? t.estimate)}</small>
            </button>
          ))}
          {!list.length && <p>No requests on this station.</p>}
          <button
            onClick={() =>
              p.edit({
                kind: "task",
                projectId: station && station !== "all" ? station : undefined,
              })
            }
          >
            + New request
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="lab">
      <div className="lab-head">
        <Sprite name="camera" />
        <button aria-expanded={develop} onClick={() => setDevelop(!develop)}>
          {develop ? "Sleeve negatives" : "Develop contact sheet"} ·{" "}
          {blocks.length} exposures
        </button>
      </div>
      {develop && (
        <div className="film">
          {blocks.map((b, i) => (
            <article
              key={b.id}
              style={{ "--delay": Math.min(i, 8) * 40 + "ms" } as CSSProperties}
            >
              <small>FRAME {String(i + 1).padStart(2, "0")}</small>
              <Sprite
                name={
                  b.kind === "external"
                    ? "fish"
                    : b.kind === "routine"
                      ? "anchor"
                      : "camera"
                }
              />
              <Evidence b={b} p={p} />
            </article>
          ))}
          {!blocks.length && <p>No exposures for this date.</p>}
        </div>
      )}
      <button
        onClick={() =>
          tasks.length ? p.edit({ kind: "session", date: p.date }) : add()
        }
      >
        Plan an exposure
      </button>
      {develop && (
        <details className="next-exposures">
          <summary>Prepare tomorrow’s exposures</summary>
          {tasks.map((t) => (
            <button
              key={t.id}
              onClick={() =>
                p.edit({
                  kind: "session",
                  date: addDays(p.date, 1),
                  taskId: t.id,
                })
              }
            >
              {t.title} · {durationLabel(defaultSessionDuration(t))}
            </button>
          ))}
          {!tasks.length && <button onClick={add}>Create a task</button>}
        </details>
      )}
    </div>
  );
}
export function WorldPlanner(p: Props) {
  return (
    <section className={"living-world " + p.world}>
      <header>
        <h1>{getExperience(p.world).name}</h1>
        <label>
          Planning date{" "}
          <input
            type="date"
            value={p.date}
            onChange={(e) => e.target.value && p.setDate(e.target.value)}
          />
        </label>
      </header>
      <Scene key={p.world + p.date} p={p} />
      <footer>
        <button onClick={() => p.setDate(addDays(p.date, -1))}>
          ← Previous day
        </button>
        <button onClick={p.calendar}>Calendar & priorities</button>
        <button onClick={p.review}>Daily review</button>
        <button onClick={() => p.setDate(addDays(p.date, 1))}>
          Next day →
        </button>
      </footer>
      <details className="world-credits">
        <summary>Artwork credits</summary>Illustrations by{" "}
        <a href="https://openmoji.org/">OpenMoji</a>, used under{" "}
        <a href="https://creativecommons.org/licenses/by-sa/4.0/">
          CC BY-SA 4.0
        </a>
        .{" "}
        {p.world === "bottle" && (
          <a href="https://commons.wikimedia.org/wiki/File:The_Great_Wave_off_Kanagawa.jpg">
            Hokusai · The Great Wave
          </a>
        )}
        {p.world === "lanternwick" && (
          <a href="https://commons.wikimedia.org/wiki/File:Van_Gogh_-_Starry_Night_-_Google_Art_Project.jpg">
            Van Gogh · The Starry Night
          </a>
        )}
      </details>
    </section>
  );
}

type Area = "tasks" | "projects" | "deadlines" | "routines";
export function WorldCollection({
  world,
  area,
  state,
  edit,
  date,
  children,
}: { world: WorldId; area: Area; children: ReactNode } & Pick<
  Props,
  "state" | "edit" | "date"
>) {
  const items = entries(state, area);
  const [selected, setSelected] = useState(""),
    [manage, setManage] = useState(false);
  const current =
    items.find((i) => i.modal.kind + i.modal.id === selected) ?? items[0];
  const kind = (
    {
      tasks: "task",
      projects: "project",
      deadlines: "deadline",
      routines: "routine",
    } as const
  )[area];
  if (manage)
    return (
      <>
        <button className="studio-return" onClick={() => setManage(false)}>
          ← Return to {places[world][sections.indexOf(area)]}
        </button>
        {children}
      </>
    );
  return (
    <section className={"living-world world-archive " + world}>
      <header>
        <div>
          <small>
            {getExperience(world).name} / {area}
          </small>
          <h1>{places[world][sections.indexOf(area)]}</h1>
        </div>
        <button onClick={() => edit({ kind })}>+ Add {kind}</button>
      </header>
      <div className="archive-shelves">
        <nav aria-label={"Select from " + area}>
          {items.map((i) => (
            <button
              key={i.modal.kind + i.modal.id}
              aria-pressed={current === i}
              onClick={() => move(() => setSelected(i.modal.kind + i.modal.id))}
            >
              <Sprite name={icons[world]} />
              {i.title}
            </button>
          ))}
        </nav>
        {current ? (
          <article key={current.modal.kind + current.modal.id}>
            <small>{current.group}</small>
            <h2>{current.title}</h2>
            <p>{current.note}</p>
            <button onClick={() => edit(current.modal)}>
              Edit {current.modal.kind}
            </button>{" "}
            {area === "tasks" && (
              <button
                onClick={() =>
                  edit({ kind: "session", taskId: current.modal.id, date })
                }
              >
                Schedule session
              </button>
            )}
          </article>
        ) : (
          <p>No current {area}.</p>
        )}
      </div>
      <footer>
        <button onClick={() => setManage(true)}>Manage all {area}</button>
      </footer>
    </section>
  );
}
