"use client";
import { useState } from "react";
import { Dialog } from "./ui";
import { formatDate, type State, type Project } from "@/lib/model";

export function CommitmentProgressHistory({
  state,
  project,
  milestone,
}: {
  state: State;
  project: Project;
  milestone?: Project["milestones"][number];
}) {
  const projectKeys = new Set([
    "project:" + project.id,
    ...project.milestones.map((item) => "milestone:" + item.id),
    ...state.deadlines
      .filter((item) => item.projectId === project.id)
      .map((item) => "deadline:" + item.id),
    ...state.tasks
      .filter((item) => item.projectId === project.id)
      .map((item) => "task:" + item.id),
  ]);
  const reports = [...state.reviews].sort(
    (a, b) =>
      b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
  );
  const sections = [
    ...(milestone
      ? [
          {
            title: "Milestone progress",
            name: milestone.title,
            keys: new Set(["milestone:" + milestone.id]),
          },
        ]
      : [
          {
            title: "Project progress overview",
            name: project.title,
            keys: projectKeys,
          },
        ]),
  ]
    .map((section) => ({
      ...section,
      updates: reports.flatMap((report) => {
        const notes = report.commitmentUpdates
          ? report.commitmentUpdates
              .filter((update) => section.keys.has(update.key))
              .map((update) => update.note)
          : report.commitmentKey && section.keys.has(report.commitmentKey)
            ? [
                typeof report.snapshot.confirmed_interpretation === "string"
                  ? report.snapshot.confirmed_interpretation
                  : report.accomplishment,
              ]
            : [];
        // The same confirmed section may be connected to several destinations.
        return [...new Set(notes.filter((note) => note.trim()))].map(
          (note, index) => ({
            id: `${report.id}:${index}`,
            date: report.date,
            note,
          }),
        );
      }),
    }))
    .filter((section) => section.updates.length);
  if (!sections.length) return null;
  return (
    <section aria-label="Saved progress updates">
      {sections.map(({ title, name, updates }) => (
        <section key={title} aria-label={title}>
          <h3>
            {title} · {name}
          </h3>
          <div className="verified-updates-list">
            {updates.map((update) => (
              <article className="verified-update-item" key={update.id}>
                <strong>
                  {formatDate(update.date, {
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                  })}
                </strong>
                <p className="report-body-text">{update.note}</p>
              </article>
            ))}
          </div>
        </section>
      ))}
    </section>
  );
}

export function ProjectProgressButton({
  state,
  project,
}: {
  state: State;
  project: Project;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="button secondary small"
        onClick={() => setOpen(true)}
      >
        Project progress
      </button>
      {open && (
        <Dialog
          title="Project progress"
          subtitle={project.title}
          onClose={() => setOpen(false)}
        >
          <div className="editor-form">
            <CommitmentProgressHistory state={state} project={project} />
          </div>
        </Dialog>
      )}
    </>
  );
}
