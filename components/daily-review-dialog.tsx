"use client";
import { useState } from "react";
import { Dialog, Field } from "./ui";
import { type State, type Review, uid, audit, formatDate } from "@/lib/model";
import { workspaceDay } from "@/lib/ai-freshness";
import {
  confirmReviewReplacement,
  reviewContextBefore,
  saveDatedReview,
} from "@/lib/review-history";
import {
  progressDestinations,
  projectForKeys,
  interpretationSchema,
} from "@/lib/progress-update";
import { Report } from "./review";

export function DailyReviewDialog({
  state,
  date: initialDate,
  aiReady,
  api,
  update,
  onClose,
}: {
  state: State;
  date: string;
  aiReady: boolean;
  api: (path: string, body: unknown) => Promise<any>;
  update: (fn: (s: State) => void) => void;
  onClose: () => void;
}) {
  const [date, setDate] = useState(initialDate);
  const [raw, setRaw] = useState(
    state.reviews.find((r) => r.date === initialDate)?.accomplishment ?? "",
  );
  const [interpretation, setInterpretation] = useState("");
  const [updates, setUpdates] = useState<
    { keys: string[]; note: string; projectId: string }[]
  >([]);
  const [questions, setQuestions] = useState<string[]>([]);
  const [answers, setAnswers] = useState<string[]>([]);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<Review | null>(null);
  const destinations = updates.map((u) =>
    progressDestinations(state, date, u.projectId),
  );
  // Destination changes only affect where saved notes are filed; the overview
  // summarizes the report text and date, so relinking a section stays fresh.
  const source = JSON.stringify({
    date,
    notes: updates.map((update) => update.note),
  });
  const [overviewSource, setOverviewSource] = useState("");
  const [overviewError, setOverviewError] = useState("");
  const overviewCurrent = overviewSource === source;

  async function refreshOverview() {
    if (busy) return;
    setOverviewError("");
    if (!updates.length || updates.some((u) => !u.note.trim())) return;
    setBusy(true);
    try {
      const result = aiReady
        ? await api("/api/review", {
            mode: "overview",
            state,
            date,
            updates,
          })
        : { overview: updates.map((u) => u.note.trim()).join(" ") };
      setInterpretation(result.overview);
      setOverviewSource(source);
    } catch (err) {
      setOverviewError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function interpret(refine = false) {
    setBusy(true);
    setError("");
    try {
      const result = aiReady
        ? interpretationSchema.parse(
            await api("/api/review", {
              state: reviewContextBefore(state, date),
              date,
              accomplishment: refine
                ? updates.map((u) => u.note).join("\n\n")
                : raw,
              ...(refine
                ? {
                    confirmedInterpretation: updates
                      .map((u) => u.note)
                      .join("\n\n"),
                    followUps: questions.map((question, i) => ({
                      question,
                      answer: answers[i] ?? "",
                    })),
                  }
                : {}),
            }),
          )
        : { overview: raw, questions: [], updates: [{ keys: [], note: raw }] };
      const organized = result.updates.map((u) => {
        const projectId = projectForKeys(state, u.keys);
        const available = new Set(
          progressDestinations(state, date, projectId).map(
            (destination) => destination.key,
          ),
        );
        return {
          ...u,
          projectId,
          keys: u.keys.filter((key) => available.has(key)).slice(0, 1),
        };
      });
      setInterpretation(result.overview);
      setOverviewSource(
        JSON.stringify({ date, notes: organized.map((update) => update.note) }),
      );
      setUpdates(organized);
      setQuestions(refine ? [] : result.questions);
      setAnswers([]);
      setStep(1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function save() {
    setError("");
    try {
      if (!overviewCurrent)
        throw Error(
          "Refresh the overview to include your edited sections before saving.",
        );
      const expected = confirmReviewReplacement(state, date);
      if (expected === null) return;
      const account = updates.map((u) => u.note.trim()).join("\n\n");
      if (
        !account ||
        !interpretation.trim() ||
        updates.some((u) => !u.note.trim())
      )
        throw Error("Check the account and each update before saving.");
      const keys = new Set(
        destinations.flatMap((list) => list.map((d) => d.key)),
      );
      if (updates.some((u) => u.keys.some((key) => !keys.has(key))))
        throw Error("A destination changed. Check the connections.");
      const record: Review = {
        id: uid(),
        date,
        createdAt: new Date().toISOString(),
        source: aiReady ? "ai" : "rules",
        version: "confirmed-progress-v2",
        focus: "",
        blocker: "",
        accomplishment: account,
        commitmentUpdates: updates.flatMap((u) =>
          [...new Set(u.keys)].map((key) => ({ key, note: u.note.trim() })),
        ),
        assessment: {
          pacing_status: "insufficient-information",
          summary: "",
          time_use_observation: "",
          focus_observation: "",
          evidence: [],
          missing_information: [],
          next_action: "",
          questions_if_needed: [],
        },
        snapshot: {
          confirmed_interpretation: account,
          daily_overview: interpretation.trim(),
          verified_updates: updates.map((u, index) => ({
            ...u,
            label:
              u.keys
                .map(
                  (key) =>
                    destinations[index].find((d) => d.key === key)?.label ??
                    key,
                )
                .join(" · ") || "Daily report",
            note: u.note.trim(),
          })),
        },
      };
      update((s) => {
        saveDatedReview(s, record, expected);
        audit(s, "Confirmed progress update saved", record.id);
      });
      setRaw("");
      setAnswers([]);
      setSaved(record);
      setStep(2);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <Dialog
      wide
      closeOnly
      title={
        step === 0
          ? "Progress update"
          : step === 1
            ? "Verify your update and connections"
            : "Saved progress report"
      }
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="daily-review-flow">
        <div
          className="daily-review-stepper"
          aria-label="Progress update steps"
        >
          {["1. Write update", "2. Verify & connect", "3. Saved report"].map(
            (label, index) => (
              <div
                key={label}
                className={
                  "review-step-pill " +
                  (step === index ? "active" : step > index ? "done" : "")
                }
              >
                {label}
              </div>
            ),
          )}
        </div>

        {step === 0 && (
          <>
            <Field label="Report date">
              <input
                type="date"
                max={workspaceDay(state)}
                value={date}
                onChange={(e) => {
                  if (e.target.value) setDate(e.target.value);
                }}
              />
            </Field>
            <Field label="What moved forward, what remains, and what else matters?">
              <textarea
                rows={7}
                value={raw}
                placeholder="Write naturally about what you finished, what ran longer, blockers, or changed priorities…"
                onChange={(e) => setRaw(e.target.value)}
              />
            </Field>
            <p className="form-hint">
              Describe what you worked on, finished, or left unfinished, and how
              it went. Mention changed scope or estimates, blockers or
              dependencies, and anything postponed. Name the task, milestone,
              deadline, or project when you can.
            </p>
          </>
        )}

        {step === 1 && (
          <>
            <p className="report-date-badge">
              Report date ·{" "}
              {formatDate(date, {
                weekday: "long",
                month: "long",
                day: "numeric",
                year: "numeric",
              })}
            </p>
            <p className="form-hint">
              Edit each organized update below. Its final text saves to every
              selected destination and to the daily and weekly reports. The
              overview is separate and saves only to daily and weekly reports.
            </p>
            {updates.map((u, i) => (
              <section className="organized-update" key={i}>
                <div className="update-left">
                  <Field label={`Update ${i + 1}`}>
                    <textarea
                      rows={5}
                      value={u.note}
                      onChange={(e) =>
                        setUpdates((old) =>
                          old.map((v, j) =>
                            i === j ? { ...v, note: e.target.value } : v,
                          ),
                        )
                      }
                    />
                  </Field>
                  <p className="form-hint">
                    {u.keys.length
                      ? "The edited text will also be saved to this milestone or deadline."
                      : "No project destination selected; retained in daily and weekly reports."}
                  </p>
                  <button
                    type="button"
                    className="button secondary small"
                    onClick={() =>
                      setUpdates((old) =>
                        old.map((v, j) => (i === j ? { ...v, keys: [] } : v)),
                      )
                    }
                  >
                    Clear destinations
                  </button>
                </div>
                <div className="update-right">
                  <Field label="Project">
                    <select
                      value={u.projectId}
                      onChange={(e) =>
                        setUpdates((old) =>
                          old.map((v, j) =>
                            i === j
                              ? { ...v, projectId: e.target.value, keys: [] }
                              : v,
                          ),
                        )
                      }
                    >
                      <option value="">Standalone</option>
                      {state.projects
                        .filter((project) => project.status !== "completed")
                        .map((project) => (
                          <option key={project.id} value={project.id}>
                            {project.title}
                          </option>
                        ))}
                    </select>
                  </Field>
                  <Field label="Save this edited update to">
                    <select
                      value={u.keys[0] ?? ""}
                      onChange={(e) =>
                        setUpdates((old) =>
                          old.map((v, j) =>
                            i === j
                              ? {
                                  ...v,
                                  keys: e.target.value ? [e.target.value] : [],
                                }
                              : v,
                          ),
                        )
                      }
                    >
                      <option value="">Daily and weekly reports only</option>
                      {destinations[i].map((d) => (
                        <option key={d.key} value={d.key}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <button
                    type="button"
                    className="button secondary small"
                    onClick={() =>
                      setUpdates((old) => old.filter((_, j) => i !== j))
                    }
                  >
                    Remove update
                  </button>
                </div>
              </section>
            ))}
            <div>
              <button
                type="button"
                className="button secondary small"
                onClick={() =>
                  setUpdates((old) => [
                    ...old,
                    { keys: [], note: "", projectId: "" },
                  ])
                }
              >
                Add update
              </button>
            </div>
            <Field label="Today's overall progress · daily and weekly reports only">
              <p
                className={`overview-status ${overviewCurrent ? "current" : "pending"}`}
                role="status"
              >
                {overviewCurrent
                  ? "✓ Overview up to date"
                  : "Needs refresh · sections have changed"}
              </p>
              <p
                className="progress-overview"
                style={{ whiteSpace: "pre-wrap" }}
              >
                {interpretation}
              </p>
            </Field>
            <div className="overview-refresh-row">
              <p className="form-hint">
                The overview refreshes only when you ask. It saves only to daily
                and weekly reports.
              </p>
              <button
                type="button"
                className="button secondary small"
                disabled={
                  busy ||
                  overviewCurrent ||
                  !updates.length ||
                  updates.some((u) => !u.note.trim())
                }
                onClick={() => void refreshOverview()}
              >
                {busy ? "Working…" : "Refresh overview"}
              </button>
            </div>
            {overviewError && (
              <div className="error" role="alert">
                {overviewError}{" "}
                <button
                  type="button"
                  className="button secondary small"
                  disabled={busy}
                  onClick={() => void refreshOverview()}
                >
                  Retry overview
                </button>
              </div>
            )}
            {questions.map((q, i) => (
              <Field key={i} label={q}>
                <textarea
                  value={answers[i] ?? ""}
                  onChange={(e) =>
                    setAnswers((old) => {
                      const next = [...old];
                      next[i] = e.target.value;
                      return next;
                    })
                  }
                />
              </Field>
            ))}
            {answers.some((a) => a.trim()) && (
              <div>
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() => void interpret(true)}
                >
                  Incorporate answers and review again
                </button>
              </div>
            )}
          </>
        )}

        {step === 2 && saved && <Report review={saved} />}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>

      <div className="dialog-actions">
        {step === 1 && (
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => setStep(0)}
          >
            Back
          </button>
        )}
        <span className="spacer" />
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={onClose}
        >
          {step === 2 ? "Close" : "Cancel"}
        </button>
        <button
          type="button"
          className="button primary"
          disabled={
            busy ||
            (!raw.trim() && step === 0) ||
            (step === 1 &&
              (!overviewCurrent ||
                !updates.length ||
                updates.some((u) => !u.note.trim()) ||
                !interpretation.trim() ||
                answers.some((a) => a.trim())))
          }
          onClick={() =>
            step === 0 ? void interpret() : step === 1 ? save() : onClose()
          }
        >
          {busy
            ? "Working…"
            : step === 0
              ? "Interpret update"
              : step === 1
                ? "Confirm and save"
                : "Done"}
        </button>
      </div>
    </Dialog>
  );
}
