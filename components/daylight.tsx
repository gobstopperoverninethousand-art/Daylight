"use client";
import { useEffect, useState, useCallback, useRef } from "react";
import {
  Sunrise,
  CalendarDays,
  CheckSquare2,
  FolderOpen,
  Flag,
  Repeat2,
  ChartNoAxesCombined,
  Settings2,
  Plus,
  Search,
  ChevronDown,
  ArrowUpRight,
  Sun,
  Menu,
  X,
  Cloud,
  HardDrive,
  RefreshCw,
  Sparkles,
  ArrowRight,
  Check,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { useWorkspace } from "@/lib/use-workspace";
import { expireGeneratedTodos } from "@/lib/commitment-context";
import {
  State,
  Outcome,
  Task,
  dayKey,
  clockMinutes,
  defaultSessionDuration,
  uid,
  audit,
  assessmentSchema,
  stateSchema,
  taskSchema,
  recordSessionOutcome,
} from "@/lib/model";
import { Editor, EditorState } from "./editor";
import { Planner } from "./calendar";
import { GoogleEventDetails } from "./google-event-details";
import { timeEditorValues } from "@/lib/google-event-edit";
import type {
  EventDrop,
  EventTime,
  GoogleEventInfo,
  ImportedEvent,
} from "@/lib/google-event-edit";
import { makeSnapshot, zonedParts } from "@/lib/engine";
import {
  evidenceKey,
  priorityResultSchema,
  projectDraftKey,
  workspaceDay,
} from "@/lib/ai-freshness";
import { Tasks, Deadlines, Routines, Projects } from "./work-views";
import { Progress } from "./review";
import { DailyReviewDialog } from "./daily-review-dialog";
import { Settings, Health, download } from "./settings";
import { IconButton, Dialog, Badge, Field } from "./ui";
import {
  DEFAULT_EXPERIENCE,
  EXPERIENCE_IDS,
  EXPERIENCE_STORAGE_KEY,
  type ExperienceId, isWorld,
  getExperience,
  resolveExperience,
} from "@/lib/experiences";
import { ExperienceSwitcher } from "./experience-switcher";
const GOOGLE_PULL_INTERVAL = 10_000;
const GOOGLE_PUSH_DELAY = 500;
type SyncMode = "full" | "push" | "pull";
type View =
  | "planner"
  | "tasks"
  | "projects"
  | "deadlines"
  | "routines"
  | "progress"
  | "settings";
function googleSyncFingerprint(s: State) {
  return JSON.stringify({
    settings: {
      calendarId: s.settings.calendarId,
      syncHolidays: s.settings.syncHolidays,
      timezone: s.settings.timezone,
    },
    tasks: s.tasks,
    sessions: s.sessions,
    routines: s.routines,
    exceptions: s.exceptions,
    deadlines: s.deadlines,
    projects: s.projects,
  });
}
const nav = [
  { id: "planner", label: "Planner", icon: CalendarDays },
  { id: "tasks", label: "Tasks", icon: CheckSquare2 },
  { id: "projects", label: "Projects", icon: FolderOpen },
  { id: "deadlines", label: "Deadlines", icon: Flag },
  { id: "routines", label: "Routines", icon: Repeat2 },
  { id: "progress", label: "Progress", icon: ChartNoAxesCombined },
] as const;
import OriginalDaylight from "./original/daylight";
export default function Daylight() {
  const [selected, setSelected] = useState<ExperienceId | null>(null);
  useEffect(() => {
    let stored: string | null = null;
    try { stored = localStorage.getItem(EXPERIENCE_STORAGE_KEY); } catch {}
    setSelected(resolveExperience(new URLSearchParams(window.location.search).get("style"), stored));
  }, []);
  const select = useCallback((next: ExperienceId) => {
    document.documentElement.dataset.experience = next;
    try { localStorage.setItem(EXPERIENCE_STORAGE_KEY, next); } catch {}
    const url = new URL(window.location.href);
    if (url.searchParams.has("style")) { url.searchParams.set("style", next); window.history.replaceState(window.history.state, "", url); }
    setSelected(next);
  }, []);
  useEffect(() => {
    if (selected !== "tides" && selected !== "theatre" && !isWorld(selected)) return;
    function cycle(event: KeyboardEvent) {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const step = event.code === "BracketLeft" ? -1 : event.code === "BracketRight" ? 1 : 0;
      if (!step) return;
      event.preventDefault();
      const index = EXPERIENCE_IDS.indexOf(selected!);
      select(EXPERIENCE_IDS[(index + step + EXPERIENCE_IDS.length) % EXPERIENCE_IDS.length]);
    }
    window.addEventListener("keydown", cycle);
    return () => window.removeEventListener("keydown", cycle);
  }, [selected, select]);
  if (!selected) return null;
  return selected === "original" || selected === "tides" || selected === "theatre" || isWorld(selected) ? <OriginalDaylight experience={selected} onChangeExperience={select} /> : <ThemedDaylight onChangeExperience={select} />;
}
function ThemedDaylight({ onChangeExperience }: { onChangeExperience: (id: ExperienceId) => void }) {
  const workspace = useWorkspace();
  const { state, ready, update, auth, mode, status, error } = workspace;
  const [view, setView] = useState<View>("planner"),
    [date, setDate] = useState(dayKey()),
    [modal, setModal] = useState<EditorState | null>(null),
    [googleSelection, setGoogleSelection] = useState<{
      id: string;
      request: number;
      info?: GoogleEventInfo;
      infoLoading?: boolean;
      infoError?: string;
    } | null>(null),
    [toast, setToast] = useState(""),
    [mobile, setMobile] = useState(false),
    [quick, setQuick] = useState(false),
    [health, setHealth] = useState<Health | null>(null),
    [busy, setBusy] = useState(false),
    [prioritiesRefreshing, setPrioritiesRefreshing] = useState(false),
    [search, setSearch] = useState<string | null>(null),
    [conflicts, setConflicts] = useState<
      { title: string; reason: string; url?: string }[] | null
    >(null),
    [welcomeDismissed, setWelcomeDismissed] = useState(false),
    [slowLoading, setSlowLoading] = useState(false),
    [startMenuOpen, setStartMenuOpen] = useState(false),
    [experience, setExperience] = useState<ExperienceId>(DEFAULT_EXPERIENCE);
  const experienceMeta = getExperience(experience);
  const changeExperience = useCallback((next: ExperienceId) => {
    setExperience(next);
    onChangeExperience(next);
    const url = new URL(window.location.href);
    if (url.searchParams.has("style")) {
      url.searchParams.set("style", next);
      window.history.replaceState(window.history.state, "", url);
    }
    if (typeof document !== "undefined") {
      document.documentElement.dataset.experience = next;
    }
    try {
      localStorage.setItem(EXPERIENCE_STORAGE_KEY, next);
    } catch {
      // Ignore storage restriction in private browsing.
    }
  }, [onChangeExperience]);
  const autoSyncBaseline = useRef<string | null>(null);
  const autoSyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failedSync = useRef<string | null>(null);
  const busyNow = useRef(false);
  const syncing = useRef(false);
  const actionEpoch = useRef(0);
  const lastPull = useRef(0);
  const latestState = useRef(state);
  const runSyncRef = useRef<(m?: SyncMode) => Promise<void>>(async () => {});
  const [syncProblem, setSyncProblem] = useState<{
    message: string;
    conflicts?: { title: string; reason: string; url?: string }[];
  } | null>(null);
  const [taskDrafts, setTaskDrafts] = useState<{
    projectId: string;
    milestoneId: string;
    version: string;
    tasks: { title: string; notes: string }[];
  } | null>(null);
  const latestMode = useRef(mode);
  latestMode.current = mode;
  latestState.current = state;
  busyNow.current = busy;
  const detailsRequest = useRef(0);
  const planningDay = workspaceDay(state);
  const [reviewReminder, setReviewReminder] = useState<{
    mode: string;
    date: string;
  } | null>(null);
  const [reviewDate, setReviewDate] = useState<string>();
  const [, setFreshnessTick] = useState(0);
  useEffect(() => {
    if (ready) {
      setSlowLoading(false);
      return;
    }
    const id = window.setTimeout(() => setSlowLoading(true), 5000);
    return () => window.clearTimeout(id);
  }, [ready]);
  const reviewedReminder = useRef("");
  const reminderKey = "daylight:review-reminder:" + mode;
  useEffect(() => {
    if (
      !ready ||
      mode === "demo" ||
      view === "progress" ||
      modal ||
      googleSelection ||
      search !== null ||
      taskDrafts ||
      conflicts ||
      busy
    )
      return;
    function checkReviewReminder() {
      if (document.visibilityState !== "visible") return;
      const today = zonedParts(
        new Date().toISOString(),
        state.settings.timezone,
      );
      if (
        today.minute < clockMinutes(state.settings.workEnd) ||
        state.reviews.some((review) => review.date === today.day) ||
        reviewedReminder.current === reminderKey + ":" + today.day
      )
        return;
      try {
        if (localStorage.getItem(reminderKey) === today.day) return;
      } catch {
        // The in-memory dismissal still works when storage is unavailable.
      }
      setReviewReminder({ mode, date: today.day });
    }
    checkReviewReminder();
    const timer = window.setInterval(checkReviewReminder, 30_000);
    window.addEventListener("focus", checkReviewReminder);
    document.addEventListener("visibilitychange", checkReviewReminder);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", checkReviewReminder);
      document.removeEventListener("visibilitychange", checkReviewReminder);
    };
  }, [
    ready,
    mode,
    view,
    modal,
    googleSelection,
    search,
    taskDrafts,
    conflicts,
    busy,
    reminderKey,
    state.settings.timezone,
    state.settings.workEnd,
    state.reviews,
  ]);
  function closeReviewReminder() {
    if (!reviewReminder) return;
    reviewedReminder.current = reminderKey + ":" + reviewReminder.date;
    try {
      localStorage.setItem(reminderKey, reviewReminder.date);
    } catch {
      // Keep the dismissal for this tab session.
    }
    setReviewReminder(null);
  }

  useEffect(() => {
    if (!ready || mode === "demo") return;
    const tick = () => {
      setFreshnessTick((value) => value + 1);
      const current = latestState.current;
      const { day, minute } = zonedParts(
        new Date().toISOString(),
        current.settings.timezone,
      );
      if (
        expireGeneratedTodos(current, day, minute).length ===
        current.tasks.length
      )
        return;
      if (!workspace.canSyncCalendar()) return;
      try {
        update((draft) => {
          draft.tasks = expireGeneratedTodos(draft, day, minute);
        });
      } catch {
        // Retry cleanup on the next tick after the workspace recovers.
      }
    };
    tick();
    const timer = window.setInterval(tick, 30_000);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [ready, mode, update]);

  const savedPriorityRun = state.aiRuns.findLast(
    (run) => run.kind === "priorities",
  );
  const savedPriorities = priorityResultSchema.safeParse(
    savedPriorityRun?.output,
  );
  const priorityInput = evidenceKey(state, planningDay);
  const aiPriorities = savedPriorities.success
    ? {
        ...savedPriorities.data,
        stale: savedPriorityRun?.inputKey !== priorityInput,
        createdAt: savedPriorityRun!.createdAt,
      }
    : null;
  const savedExtraRun = state.aiRuns.findLast((run) => run.kind === "extras");
  const savedExtras = priorityResultSchema.safeParse(savedExtraRun?.output);
  const aiExtras = savedExtras.success
    ? {
        ...savedExtras.data,
        stale:
          savedExtraRun?.inputKey !== priorityInput ||
          savedExtraRun?.snapshot.mainRunId !== savedPriorityRun?.id,
        createdAt: savedExtraRun!.createdAt,
      }
    : null;
  const notify = useCallback((text: string) => setToast(text), []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(""), 6000);
    return () => clearTimeout(id);
  }, [toast]);
  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => {});
    const query = new URLSearchParams(window.location.search);
    let storedExp: string | null = null;
    try {
      storedExp = localStorage.getItem(EXPERIENCE_STORAGE_KEY);
    } catch {
      storedExp = null;
    }
    const resolvedExp = resolveExperience(query.get("style"), storedExp);
    setExperience(resolvedExp);
    document.documentElement.dataset.experience = resolvedExp;
    if (query.has("google")) {
      setView("settings");
      setToast(
        query.get("google") === "connected"
          ? "Google Calendar connected. Choose a calendar and sync when ready."
          : "Google connection was not completed. Check OAuth configuration and try again.",
      );
      history.replaceState({}, "", window.location.pathname);
    }
    const keyboard = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setSearch("");
      }
      if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
        if (e.key === "[" || e.key === "]") {
          e.preventDefault();
          const cur =
            (document.documentElement.dataset.experience as ExperienceId) ||
            DEFAULT_EXPERIENCE;
          const curIdx = Math.max(0, EXPERIENCE_IDS.indexOf(cur));
          const delta = e.key === "]" ? 1 : -1;
          const nextIdx =
            (curIdx + delta + EXPERIENCE_IDS.length) % EXPERIENCE_IDS.length;
          changeExperience(EXPERIENCE_IDS[nextIdx]!);
          return;
        }
        const idx = e.key === "0" ? 9 : Number(e.key) - 1;
        if (idx >= 0 && idx < EXPERIENCE_IDS.length) {
          e.preventDefault();
          changeExperience(EXPERIENCE_IDS[idx]);
        }
      }
    };
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [changeExperience]);
  const change = (fn: (s: State) => void) => {
    try {
      update(fn);
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const edit = (m: EditorState) => {
    setModal(m);
    setQuick(false);
  };
  async function api(
    path: string,
    body?: unknown,
    method = "POST",
    timeoutMs = 120000,
  ) {
    if (mode === "demo")
      throw new Error(
        "Exit the sample workspace before using a live integration.",
      );
    if (!auth)
      throw new Error("Sign in under Settings to use this integration.");
    const token = await workspace.token();
    let res: Response;
    try {
      res = await fetch(path, {
        method,
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(timeoutMs),
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) {
      throw new Error(
        (e as Error).name === "TimeoutError"
          ? "Daylight stopped waiting after " +
              Math.round(timeoutMs / 1000) +
              " seconds. Your records are unchanged. Try again."
          : "Could not reach Daylight's server. Check that it is running.",
      );
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Request failed.");
    return data;
  }
  // full: verify every linked event (Sync now). push: write what changed, then
  // import. pull: import only, quietly, so Google edits appear on their own.
  async function runSync(syncMode: SyncMode = "full") {
    if (!workspace.canSyncCalendar()) return;
    if (busyNow.current || syncing.current || mode === "demo" || !auth) return;
    const quiet = syncMode === "pull";
    const startedMode = latestMode.current;
    const epoch = actionEpoch.current;
    const sent = latestState.current;
    syncing.current = true;
    if (!quiet) setBusy(true);
    try {
      const r = await api(
        "/api/google/sync",
        { state: sent, mode: syncMode },
        "POST",
        syncMode === "pull" ? 60000 : 180000,
      );
      if (latestMode.current !== startedMode || !workspace.canSyncCalendar())
        return;
      const current = latestState.current;
      if (
        (actionEpoch.current !== epoch && quiet) ||
        current.settings.calendarId !== sent.settings.calendarId ||
        current.settings.timezone !== sent.settings.timezone ||
        current.settings.syncHolidays !== sent.settings.syncHolidays ||
        current.settings.lastSync !== sent.settings.lastSync
      )
        return;
      const changed =
        JSON.stringify(r.events) !== JSON.stringify(current.events) ||
        JSON.stringify(r.links) !== JSON.stringify(current.links);
      const sessionTimes: Pick<
        State["sessions"][number],
        "id" | "date" | "start" | "duration"
      >[] = r.sessionTimes;
      const previousSessions = new Map(
        sent.sessions.map((session) => [session.id, session]),
      );
      const timesById = new Map(
        sessionTimes.map((timing) => [timing.id, timing]),
      );
      function applySessionTimes(sessions: State["sessions"]) {
        return sessions.map((session) => {
          const previous = previousSessions.get(session.id);
          const timing = timesById.get(session.id);
          if (
            !timing ||
            !previous ||
            previous.date !== session.date ||
            previous.start !== session.start ||
            previous.duration !== session.duration
          )
            return session;
          return { ...session, ...timing };
        });
      }
      if (changed || sessionTimes.length || syncMode === "full" || r.written || r.conflicts.length) {
        update((s) => {
          s.links = r.links;
          s.events = r.events;
          s.sessions = applySessionTimes(s.sessions);
          s.settings.lastSync = r.lastSync;
          if (
            !quiet &&
            (syncMode === "full" || r.written || r.conflicts.length)
          )
            audit(
              s,
              `Google sync: ${r.written} writes, ${r.conflicts.length} conflicts`,
              "calendar",
            );
        });
      }
      if (
        !r.conflicts.length &&
        (!quiet || autoSyncBaseline.current === googleSyncFingerprint(sent))
      )
        autoSyncBaseline.current = googleSyncFingerprint({
          ...sent,
          sessions: applySessionTimes(sent.sessions),
        });
      failedSync.current = null;
      setSyncProblem(
        r.conflicts.length
          ? {
              message: `${r.conflicts.length} calendar change${r.conflicts.length === 1 ? "" : "s"} need review.`,
              conflicts: r.conflicts,
            }
          : null,
      );
      if (!quiet || !r.conflicts.length)
        setConflicts(r.conflicts.length ? r.conflicts : null);
      if (syncMode === "full") {
        notify(
          r.conflicts.length
            ? `Sync needs review: ${r.conflicts.length} conflict(s).`
            : `Calendar synchronized. ${r.written} change(s), ${r.events.length} imported events.`,
        );
      }
    } catch (e) {
      if (quiet) return;
      failedSync.current = googleSyncFingerprint(sent);
      const message = (e as Error).message;
      setSyncProblem({ message: "Google Calendar sync failed. " + message });
      if (syncMode === "full") notify(message);
    } finally {
      syncing.current = false;
      if (!quiet) setBusy(false);
    }
  }
  runSyncRef.current = runSync;
  const sync = () => void runSync("full");
  useEffect(() => {
    if (busy) actionEpoch.current++;
  }, [busy]);
  // Once Google has synced successfully, keep both sides current.
  const userId = auth?.user.id;
  const googleLinked =
    !!state.settings.lastSync ||
    state.links.some((link) => link.calendarId === state.settings.calendarId);
  useEffect(() => {
    if (!ready || !userId || mode === "demo") return;
    const fingerprint = googleSyncFingerprint(state);
    if (autoSyncBaseline.current === null) {
      autoSyncBaseline.current = fingerprint;
      return;
    }
    if (
      !googleLinked ||
      fingerprint === autoSyncBaseline.current ||
      fingerprint === failedSync.current
    )
      return;
    if (autoSyncTimer.current) clearTimeout(autoSyncTimer.current);
    autoSyncTimer.current = setTimeout(() => {
      autoSyncTimer.current = null;
      if (busyNow.current || syncing.current) {
        // Try again shortly rather than dropping the change.
        autoSyncTimer.current = setTimeout(
          () => void runSyncRef.current("push"),
          GOOGLE_PUSH_DELAY,
        );
        return;
      }
      void runSyncRef.current("push");
    }, GOOGLE_PUSH_DELAY);
    return () => {
      if (autoSyncTimer.current) clearTimeout(autoSyncTimer.current);
    };
  }, [state, ready, userId, mode, googleLinked]);
  useEffect(() => {
    if (!ready || !userId || mode === "demo" || !googleLinked) return;
    const tick = (force = false) => {
      if (
        document.visibilityState === "hidden" ||
        busyNow.current ||
        syncing.current
      )
        return;
      if (!force && Date.now() - lastPull.current < 1500) return;
      lastPull.current = Date.now();
      const dirty =
        googleSyncFingerprint(latestState.current) !== autoSyncBaseline.current;
      // Unsynced edits (including after a failure) are retried here too.
      void runSyncRef.current(dirty ? "push" : "pull");
    };
    // Catch up on anything that changed while Daylight was closed.
    const first = setTimeout(() => {
      lastPull.current = Date.now();
      void runSyncRef.current("push");
    }, 1500);
    const id = setInterval(() => tick(true), GOOGLE_PULL_INTERVAL);
    const wake = () => tick();
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [ready, userId, mode, googleLinked]);
  const googleEvent = state.events.find(
    (event) => event.id === googleSelection?.id,
  );
  function openGoogleEvent(id: string) {
    const event = state.events.find((e) => e.id === id);
    if (!event) return;
    const request = ++detailsRequest.current;
    const infoLoading = !!event.googleId && !!auth && mode !== "demo";
    setGoogleSelection({ id, request, infoLoading });
    if (infoLoading) {
      const query = new URLSearchParams({
        calendarId: event.calendarId,
        eventId: event.googleId!,
      });
      void api("/api/google/events?" + query, undefined, "GET").then(
        (info: GoogleEventInfo) =>
          setGoogleSelection((current) =>
            current?.request === request && latestMode.current === mode
              ? { ...current, infoLoading: false, info }
              : current,
          ),
        (err: Error) =>
          setGoogleSelection((current) =>
            current?.request === request && latestMode.current === mode
              ? { ...current, infoLoading: false, infoError: err.message }
              : current,
          ),
      );
    }
  }
  async function moveGoogleEvent(event: ImportedEvent, time: EventTime) {
    if (busy || syncing.current)
      throw new Error("Wait for the current calendar or AI action to finish.");
    if (!event.canEdit || !event.googleId || !event.etag)
      throw new Error("This Google event cannot be moved from Daylight.");
    setBusy(true);
    try {
      const result = await api(
        "/api/google/events",
        {
          calendarId: event.calendarId,
          eventId: event.googleId,
          etag: event.etag,
          time,
        },
        "PATCH",
      );
      if (latestMode.current !== mode) return;
      update((s) => {
        const idx = s.events.findIndex((entry) => entry.id === event.id);
        if (idx >= 0) s.events[idx] = result.event;
        audit(s, "Updated imported Google event time", event.id);
      });
      notify("Event time updated in Google Calendar.");
    } finally {
      setBusy(false);
    }
  }
  async function dropGoogleBlock(id: string, target: EventDrop) {
    const event = state.events.find((entry) => entry.id === id);
    if (!event) return;
    try {
      const timezone = state.settings.timezone;
      const original = timeEditorValues(event, timezone);
      if (
        target.date === original.startDate &&
        (original.allDay ||
          !target.start ||
          target.start === original.startTime)
      )
        return;
      await moveGoogleEvent(event, timeEditorValues(event, timezone, target));
    } catch (err) {
      notify((err as Error).message);
    }
  }
  async function resizeGoogleBlock(
    id: string,
    date: string,
    start: string,
    duration: number,
  ) {
    const event = state.events.find((entry) => entry.id === id);
    if (!event) return;
    try {
      await moveGoogleEvent(
        event,
        timeEditorValues(event, state.settings.timezone, {
          date,
          start,
          duration,
        }),
      );
    } catch (err) {
      notify((err as Error).message);
    }
  }
  function scheduleDroppedTask(taskId: string, date: string, start: string) {
    if (
      latestState.current.tasks.some(
        (task) => task.id === taskId && task.aiTodoDate,
      )
    ) {
      setModal({ kind: "session", taskId, date, start });
      return;
    }
    change((s) => {
      const task = s.tasks.find(
        (entry) => entry.id === taskId && entry.status === "active",
      );
      if (!task)
        throw new Error("This task is no longer available to schedule.");
      const id = uid();
      s.sessions.push({
        id,
        taskId,
        date,
        start,
        duration: Math.min(
          defaultSessionDuration(task),
          1440 - clockMinutes(start),
        ),
        outcome: "pending",
        actualMinutes: null,
        note: "",
        needsReview: false,
      });
      audit(s, "Created session in planner", id);
    });
  }
  async function removeGoogleEvent(event: ImportedEvent) {
    if (
      !event.canDelete ||
      !event.googleId ||
      !event.etag ||
      busy ||
      syncing.current
    )
      return;
    setBusy(true);
    try {
      await api(
        "/api/google/events",
        {
          calendarId: event.calendarId,
          eventId: event.googleId,
          etag: event.etag,
        },
        "DELETE",
      );
      if (latestMode.current !== mode) return;
      update((s) => {
        s.events = s.events.filter((e) => e.id !== event.id);
        audit(s, "Deleted imported Google event", event.id);
      });
      setGoogleSelection(null);
      notify("Event removed from Google Calendar.");
    } finally {
      setBusy(false);
    }
  }
  async function propose(
    projectId: string,
    milestoneRange: "3-4" | "5-6" | "7-8" = "5-6",
  ) {
    if (busy) return;
    const inputKey = projectDraftKey(state, projectId, "milestones");
    setBusy(true);
    notify("Asking Gemini for milestone drafts. This can take up to a minute.");
    try {
      const result = await api("/api/projects/propose", {
        state,
        projectId,
        milestoneRange,
      });
      if (latestMode.current !== mode) return;
      update((s) => {
        if (
          projectDraftKey(s, projectId, "milestones") !== inputKey ||
          JSON.stringify(
            s.projects.find((p) => p.id === projectId)?.milestones,
          ) !==
            JSON.stringify(
              state.projects.find((p) => p.id === projectId)?.milestones,
            )
        )
          throw new Error(
            "Your project changed while Gemini was working. Try the proposal again.",
          );
        const p = s.projects.find((p) => p.id === projectId)!;
        for (const dependency of result.dependencyUpdates ?? []) {
          const milestone = p.milestones.find(
            (m) => m.id === dependency.milestoneId,
          );
          if (milestone) milestone.dependsOn = dependency.dependsOn;
        }
        p.milestones.push(
          ...result.milestones.map(
            (m: State["projects"][number]["milestones"][number]) => ({
              ...m,
              reason: (
                m.reason +
                "\nPlanning assumptions: " +
                result.assumptions.join(" ")
              ).slice(0, 4000),
            }),
          ),
        );
        s.aiRuns.push({
          id: uid(),
          kind: "milestones",
          createdAt: new Date().toISOString(),
          version: result.version,
          inputKey,
          snapshot:
            result.snapshot || makeSnapshot(state, dayKey(), "", "", ""),
          output: result,
        });
        audit(s, "AI milestone drafts proposed · " + result.version, projectId);
      });
      notify(
        result.milestones.length
          ? "Draft milestones added. Review their rationale and approve each date."
          : result.summary ||
              "Gemini found no additional milestones to propose.",
      );
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function requestPriorities() {
    if (busy) return;
    setPrioritiesRefreshing(true);
    setBusy(true);
    notify("Asking Gemini for priorities. This can take up to a minute.");
    try {
      let result = await api("/api/priorities", { state });
      if (latestMode.current !== mode) return;
      let usedLocalFallback = false;
      if (result.aiError) {
        usedLocalFallback = confirm(
          result.aiError + "\n\nUse Daylight’s local ranking for this refresh?",
        );
        if (!usedLocalFallback) {
          notify("To-do list unchanged.");
          return;
        }
        result = await api("/api/priorities", {
          state,
          useLocalFallback: true,
        });
        if (latestMode.current !== mode) return;
      }
      const generated = taskSchema.array().parse(result.generatedTasks ?? []);
      update((s) => {
        const { day, minute } = zonedParts(
          new Date().toISOString(),
          s.settings.timezone,
        );
        if (
          workspaceDay(state) !== day ||
          evidenceKey(s, day) !== priorityInput
        )
          throw new Error(
            "Your plan changed while refreshing. Refresh to update the to-do bank.",
          );
        s.tasks = expireGeneratedTodos(s, day, minute);
        const scheduledTaskIds = new Set(
          s.sessions.map((session) => session.taskId),
        );
        for (const task of s.tasks) {
          if (!task.aiTodoDate || scheduledTaskIds.has(task.id)) continue;
          task.title = task.title.replace(/^\s*work\s+on\s+/i, "").trim();
        }
        s.tasks.push(...generated);
        s.aiRuns = s.aiRuns.filter(run => run.kind !== "priorities" && run.kind !== "extras");
        s.aiRuns.push({
          id: uid(),
          kind: "priorities",
          createdAt: new Date().toISOString(),
          version: result.version,
          inputKey: evidenceKey(s, day),
          snapshot: result.snapshot,
          output: {
            summary: result.summary,
            recommendations: result.recommendations,
          },
        });
      });
      notify(
        usedLocalFallback ? "Local priorities saved." : "To-do list refreshed.",
      );
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setPrioritiesRefreshing(false);
      setBusy(false);
    }
  }
  async function requestExtras() {
    if (busy || !aiPriorities || aiPriorities.stale) return;
    setBusy(true);
    notify("Asking Gemini for optional extra-time recommendations.");
    try {
      const result = await api("/api/priorities", { state, mode: "extras" });
      if (latestMode.current !== mode) return;
      if (result.aiError) throw new Error(result.aiError);
      const output = priorityResultSchema.parse({
        ...result,
        generatedTasks: result.generatedTasks ?? [],
      });
      update((s) => {
        const day = workspaceDay(s);
        if (
          day !== planningDay ||
          evidenceKey(s, day) !== priorityInput ||
          s.aiRuns.findLast((run) => run.kind === "priorities")?.id !==
            savedPriorityRun?.id
        )
          throw new Error(
            "Your plan changed. Refresh the main list before requesting extras again.",
          );
        s.aiRuns = s.aiRuns.filter(run => run.kind !== "extras");
        s.aiRuns.push({
          id: uid(),
          kind: "extras",
          createdAt: new Date().toISOString(),
          version: result.version,
          inputKey: evidenceKey(s, day),
          snapshot: result.snapshot,
          output,
        });
      });
      notify("Extra-time recommendations saved in their separate bank.");
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function addExtraToToday(task: Task) {
    change((s) => {
      const day = workspaceDay(s);
      const extraRun = s.aiRuns.findLast((run) => run.kind === "extras");
      const mainRun = s.aiRuns.findLast((run) => run.kind === "priorities");
      if (
        !extraRun ||
        extraRun.inputKey !== evidenceKey(s, day) ||
        extraRun.snapshot.mainRunId !== mainRun?.id
      )
        throw new Error("Refresh the recommendations before adding this task.");
      const extras = priorityResultSchema.parse(extraRun.output);
      if (!extras.recommendations.some((item) => item.taskId === task.id))
        return;
      let selected = s.tasks.find((item) => item.id === task.id);
      if (!selected) {
        selected = taskSchema.parse(
          extras.generatedTasks?.find((item) => item.id === task.id),
        );
        s.tasks.push(selected);
      }
      selected.includeDate = day;
      const main = priorityResultSchema.safeParse(mainRun?.output);
      if (
        mainRun &&
        main.success &&
        !main.data.recommendations.some((item) => item.taskId === selected.id)
      ) {
        mainRun.output = {
          ...main.data,
          recommendations: [
            ...main.data.recommendations,
            {
              taskId: selected.id,
              reason: "Added by you from the extra-time bank.",
            },
          ],
        };
      }
      extraRun.output = {
        ...extras,
        recommendations: extras.recommendations.filter(
          (item) => item.taskId !== selected.id,
        ),
      };
      // Keep the remaining optional bank usable; the main explanation is marked stale.
      extraRun.inputKey = evidenceKey(s, day);
      audit(s, "Added extra recommendation to today", selected.id);
    });
  }
  async function proposeTasks(projectId: string, milestoneId: string) {
    if (busy) return;
    const inputKey = projectDraftKey(state, projectId, "tasks");
    setBusy(true);
    notify("Asking Gemini for task drafts. This can take up to a minute.");
    try {
      const result = await api("/api/projects/tasks", {
        state,
        projectId,
        milestoneId,
      });
      if (latestMode.current !== mode) return;
      update((s) =>
        s.aiRuns.push({
          id: uid(),
          kind: "tasks",
          createdAt: new Date().toISOString(),
          version: result.version,
          inputKey,
          snapshot: {
            project: state.projects.find((p) => p.id === projectId),
            existing_tasks: state.tasks.filter(
              (t) => t.projectId === projectId,
            ),
          },
          output: result,
        }),
      );
      setTaskDrafts(result);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function adjustSession(
    id: string,
    date: string,
    start: string,
    duration: number,
  ) {
    const session = state.sessions.find((entry) => entry.id === id);
    if (
      !session ||
      (session.date === date &&
        session.start === start &&
        session.duration === duration)
    )
      return;
    change((s) => {
      const current = s.sessions.find((entry) => entry.id === id);
      if (!current) return;
      current.date = date;
      current.start = start;
      current.duration = duration;
      audit(s, "Session time adjusted in planner", id);
    });
  }
  function unscheduleSession(id: string) {
    try {
      let hasOtherSessions = false;
      update((s) => {
        const session = s.sessions.find((entry) => entry.id === id);
        if (!session)
          throw new Error("This session is no longer on the calendar.");
        if (
          session.outcome !== "pending" ||
          session.actualMinutes !== null ||
          session.note.trim()
        )
          throw new Error(
            "This session has recorded work. Keep it in your history and schedule another session if needed.",
          );
        s.sessions = s.sessions.filter((entry) => entry.id !== id);
        hasOtherSessions = s.sessions.some(
          (entry) => entry.taskId === session.taskId,
        );
        audit(
          s,
          hasOtherSessions
            ? "Removed one of the task’s sessions"
            : "Returned task to planner",
          hasOtherSessions ? id : session.taskId,
        );
      });
      notify(
        hasOtherSessions
          ? "Session removed. This task still has other sessions on the calendar."
          : "Session removed. Task put back in the task list.",
      );
      return true;
    } catch (err) {
      notify((err as Error).message);
      return false;
    }
  }
  function setOutcome(kind: string, id: string, date: string, value: Outcome) {
    change((s) => {
      if (kind === "session") {
        recordSessionOutcome(s, id, value);
      } else {
        const rec = s.routineRecords.find(
          (x) => x.routineId === id && x.date === date,
        );
        if (rec) rec.outcome = value;
        else
          s.routineRecords.push({
            routineId: id,
            date,
            outcome: value,
            note: "",
          });
      }
      audit(s, "Recorded " + kind + " outcome: " + value, id);
    });
    notify(
      value === "pending"
        ? "Outcome reset."
        : kind === "session"
          ? value === "completed"
            ? "Task finished. Deadline completion is tracked separately."
            : "Session outcome saved."
          : "Routine outcome saved.",
    );
  }
  function moveRoutineOccurrence(
    id: string,
    sourceDate: string,
    date: string,
    start: string,
    duration: number,
  ) {
    change((s) => {
      if (sourceDate !== date) {
        const source = s.exceptions.find(
          (x) => x.routineId === id && x.date === sourceDate,
        );
        if (source) source.skip = true;
        else
          s.exceptions.push({
            routineId: id,
            date: sourceDate,
            skip: true,
            start: "00:00",
            duration: 1,
          });
      }
      const existing = s.exceptions.find(
        (x) => x.routineId === id && x.date === date,
      );
      if (existing) {
        existing.skip = false;
        existing.start = start;
        existing.duration = duration;
      } else {
        s.exceptions.push({
          routineId: id,
          date,
          skip: false,
          start,
          duration,
        });
      }
      audit(s, "Moved routine occurrence", id);
    });
    notify("Routine occurrence scheduled on the calendar.");
  }
  function restoreRoutineOccurrence(
    id: string,
    sourceDate: string,
    date: string,
  ) {
    change((s) => {
      if (sourceDate !== date) return;
      s.exceptions = s.exceptions.filter(
        (x) => !(x.routineId === id && x.date === date),
      );
      audit(s, "Restored routine occurrence to deadlines", id);
    });
    notify("Routine occurrence restored to the deadlines row.");
  }
  const hasData =
    state.tasks.length +
      state.projects.length +
      state.routines.length +
      state.deadlines.length >
    0;
  const aiReady = !!health?.aiConfigured && !!auth && mode !== "demo";
  const props = {
    state,
    update: change,
    edit,
    notify,
    experience,
    scheduleTask: scheduleDroppedTask,
    setOutcome,
    onNavigatePlanner: () => setView("planner"),
  };
  if (!ready)
    return (
      <div className="loading-screen">
        <Sunrise size={38} />
        <h1>
          daylight<span>®</span>
        </h1>
        <p>A little space for what matters.</p>
        <Loader2 size={20} className="spin" />
        {slowLoading && (
          <div className="loading-recovery">
            <p className="small-text">
              Taking longer than usual to open your workspace.
            </p>
            <button
              type="button"
              className="button secondary small"
              onClick={() => window.location.reload()}
            >
              Reload workspace
            </button>
          </div>
        )}
      </div>
    );
  return (
    <div
      className={`app-shell layout-${experienceMeta.navLayout} exp-${experience}`}
      data-experience={experience}
    >
      <aside className={"sidebar " + (mobile ? "mobile-open" : "")}>
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            setView("planner");
          }}
        >
          <span className="brand-icon">
            <Sunrise size={24} strokeWidth={1.8} />
          </span>
          daylight<span className="brand-period">.</span>
        </a>
        <button
          type="button"
          className="workspace-switch"
          onClick={() => {
            setView("settings");
            setMobile(false);
          }}
        >
          <span className="avatar">
            {state.settings.name?.[0]?.toUpperCase() || "M"}
          </span>
          <span>
            <strong>
              {state.settings.name
                ? state.settings.name + "’s space"
                : "My workspace"}
            </strong>
            <small>
              {mode === "demo"
                ? "Sample workspace"
                : auth
                  ? "Personal · cloud"
                  : "Personal · local"}
            </small>
          </span>
          <ChevronDown size={14} />
        </button>
        <div className="nav-label">WORKSPACE</div>
        <nav aria-label="Main navigation">
          {nav.map(({ id, label, icon: Icon }) => (
            <button
              type="button"
              key={id}
              className={"nav-item " + (view === id ? "active" : "")}
              aria-current={view === id ? "page" : undefined}
              onClick={() => {
                if (id === "progress") setReviewDate(undefined);
                setView(id);
                setMobile(false);
              }}
            >
              <Icon size={17} strokeWidth={1.8} />
              <span>{label}</span>
              {id === "tasks" &&
                state.tasks.filter((t) => t.status === "active").length > 0 && (
                  <span className="nav-count tabular-num">
                    {state.tasks.filter((t) => t.status === "active").length}
                  </span>
                )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button
            type="button"
            className={"nav-item " + (view === "settings" ? "active" : "")}
            aria-current={view === "settings" ? "page" : undefined}
            onClick={() => {
              setView("settings");
              setMobile(false);
            }}
          >
            <Settings2 size={17} strokeWidth={1.8} />
            <span>Settings &amp; connections</span>
          </button>
          <div className="storage-status" title={status}>
            {auth ? <Cloud size={14} /> : <HardDrive size={14} />}
            <span>{status}</span>
          </div>
        </div>
      </aside>
      {mobile && (
        <button
          type="button"
          className="mobile-scrim"
          onClick={() => setMobile(false)}
          aria-label="Close navigation"
        />
      )}
      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-left">
            <IconButton
              label="Toggle navigation"
              className="mobile-menu"
              onClick={() => setMobile(!mobile)}
            >
              <Menu size={19} />
            </IconButton>
            {experienceMeta.navLayout === "top" ? (
              <a
                className="topbar-brand"
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  setView("planner");
                }}
              >
                <Sunrise size={19} strokeWidth={1.9} aria-hidden="true" />
                <span>
                  {experience === "terminal" ? "SYS://DAYLIGHT" : "daylight."}
                </span>
              </a>
            ) : (
              <div className="breadcrumb">
                <span>
                  {mode === "demo"
                    ? "Sample workspace"
                    : state.settings.name
                      ? state.settings.name + "’s space"
                      : "My workspace"}
                </span>
                <span className="breadcrumb-slash">/</span>
                <strong>
                  {view === "settings"
                    ? "Settings"
                    : nav.find((n) => n.id === view)?.label}
                </strong>
              </div>
            )}
          </div>
          {experienceMeta.navLayout === "top" && (
            <nav className="top-nav" aria-label="Workspace views">
              {nav.map(({ id, label }, idx) => (
                <button
                  type="button"
                  key={id}
                  className={"top-nav-link " + (view === id ? "active" : "")}
                  aria-current={view === id ? "page" : undefined}
                  onClick={() => {
                    if (id === "progress") setReviewDate(undefined);
                    setView(id);
                    setMobile(false);
                  }}
                >
                  {experience === "bauhaus" && (
                    <span className="top-nav-index tabular-num">
                      0{idx + 1}
                    </span>
                  )}
                  {experience === "terminal" && (
                    <span className="top-nav-index tabular-num">
                      F{idx + 1}:
                    </span>
                  )}
                  <span>
                    {experience === "terminal" ? label.toUpperCase() : label}
                  </span>
                </button>
              ))}
              <button
                type="button"
                className={
                  "top-nav-link " + (view === "settings" ? "active" : "")
                }
                aria-current={view === "settings" ? "page" : undefined}
                onClick={() => {
                  setView("settings");
                  setMobile(false);
                }}
              >
                {experience === "bauhaus" && (
                  <span className="top-nav-index tabular-num">07</span>
                )}
                {experience === "terminal" && (
                  <span className="top-nav-index tabular-num">F7:</span>
                )}
                <span>{experience === "terminal" ? "CFG" : "Settings"}</span>
              </button>
            </nav>
          )}
          <div className="top-actions">
            <ExperienceSwitcher
              value={experience}
              onChange={changeExperience}
            />
            <button
              type="button"
              className="global-search"
              onClick={() => setSearch("")}
              aria-label="Search workspace"
            >
              <Search size={15} />
              <span>Search</span>
              <kbd>⌘ K</kbd>
            </button>
            <span className="topbar-divider" />
            <IconButton
              label="Sync Google Calendar"
              onClick={sync}
              disabled={busy || !auth || mode === "demo"}
            >
              <RefreshCw size={16} className={busy ? "spin" : ""} />
            </IconButton>
            <div className="quick-add">
              <button
                type="button"
                className="button primary"
                onClick={() => setQuick(!quick)}
                aria-expanded={quick}
              >
                <Plus size={15} />
                <span>Quick add</span>
                <ChevronDown size={13} />
              </button>
              {quick && (
                <>
                  <button
                    type="button"
                    className="dropdown-dismiss"
                    aria-label="Dismiss quick add"
                    onClick={() => setQuick(false)}
                  />
                  <div className="dropdown">
                    {[
                      ["task", "Task"],
                      ["deadline", "Deadline"],
                      ["project", "Project"],
                      ["routine", "Routine"],
                    ].map(([kind, label]) => (
                      <button
                        type="button"
                        key={kind}
                        onClick={() =>
                          edit({ kind: kind as EditorState["kind"] })
                        }
                      >
                        <Plus size={14} />
                        {label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </header>
        {/* The imported layouts use different hook trees; remount views when the style changes. */}
        <main key={experience}>
          {mode === "demo" && (
            <div className="demo-banner">
              <span className="demo-banner-copy">
                <Sparkles size={15} />
                <span>
                  <strong>Sample workspace</strong> · Explore freely. These are
                  example records.
                </span>
              </span>
              <button type="button" onClick={() => workspace.leaveDemo()}>
                Return to my workspace
                <ArrowRight size={14} />
              </button>
            </div>
          )}
          {syncProblem && mode !== "demo" && !workspace.cloudReadFailed && (
            <div className="workspace-error" role="alert">
              <AlertCircle size={18} />
              <span>{syncProblem.message}</span>
              {syncProblem.conflicts && (
                <button onClick={() => setConflicts(syncProblem.conflicts!)}>
                  Review
                </button>
              )}
              <button onClick={() => void runSync("full")}>Retry now</button>
            </div>
          )}
          {error && (
            <div className="workspace-error" role="alert">
              <AlertCircle size={18} />
              <span>{error}</span>
              <button
                onClick={() =>
                  download("daylight-recovery.json", workspace.exportRaw())
                }
              >
                Export backup
              </button>
              {workspace.cloudReadFailed ? (
                <button onClick={() => void workspace.retryCloud()}>
                  Retry cloud connection
                </button>
              ) : (
                <button
                  onClick={() => {
                    if (
                      confirm(
                        "Load the latest stored copy? Export a backup first if you need to keep these edits.",
                      )
                    )
                      void workspace.reloadCloud();
                  }}
                >
                  Reload stored copy
                </button>
              )}
            </div>
          )}
          {!hasData && mode !== "demo" && !welcomeDismissed && (
            <div className="welcome-banner">
              <div>
                <span className="welcome-icon">
                  <Sun size={21} />
                </span>
                <div>
                  <strong>Your day starts with a little clarity.</strong>
                  <p>
                    Add your first task, or explore an example workspace to see
                    how Daylight fits together.
                  </p>
                </div>
              </div>
              <button
                className="button secondary"
                onClick={() => workspace.loadDemo()}
              >
                Explore an example
                <ArrowUpRight size={14} />
              </button>
              <IconButton
                label="Dismiss welcome"
                onClick={() => setWelcomeDismissed(true)}
              >
                <X size={16} />
              </IconButton>
            </div>
          )}
          {view === "planner" && (
            <Planner
              state={state}
              date={date}
              setDate={setDate}
              edit={edit}
              openGoogleEvent={openGoogleEvent}
              moveImportedEvent={dropGoogleBlock}
              resizeImportedEvent={resizeGoogleBlock}
              scheduleTask={scheduleDroppedTask}
              moveRoutineOccurrence={moveRoutineOccurrence}
              restoreRoutineOccurrence={restoreRoutineOccurrence}
              canManageGoogle={!!auth && mode !== "demo"}
              unscheduleSession={unscheduleSession}
              adjustSession={adjustSession}
              setOutcome={setOutcome}
              aiReady={aiReady}
              aiNeedsSignIn={!!health?.aiConfigured && !auth && mode !== "demo"}
              aiBusy={busy}
              prioritiesRefreshing={prioritiesRefreshing}
              requestPriorities={requestPriorities}
              aiPriorities={aiPriorities}
              aiExtras={aiExtras}
              requestExtras={requestExtras}
              addExtraToToday={addExtraToToday}
              setOverlapView={(layout) =>
                change((s) => {
                  s.settings.blockOverlapView = layout;
                })
              }
              experience={experience}
              onSearch={() => setSearch("")}
              onLoadDemo={() => workspace.loadDemo()}
              isDemo={mode === "demo"}
              onNavigateView={(nextView) => {
                if (nextView === "progress") setReviewDate(undefined);
                setView(nextView);
              }}
              onNotify={notify}
            />
          )}{" "}
          {view === "tasks" && <Tasks {...props} />}{" "}
          {view === "deadlines" && <Deadlines {...props} />}{" "}
          {view === "routines" && <Routines {...props} />}{" "}
          {view === "projects" && (
            <Projects
              {...props}
              busy={busy}
              propose={propose}
              proposeTasks={proposeTasks}
              aiReady={aiReady}
            />
          )}{" "}
          {view === "progress" && (
            <Progress
              key={mode + ":" + (reviewDate || "")}
              initialDate={reviewDate}
              {...props}
              setOutcome={setOutcome}
              api={api}
              update={(fn) => {
                if (latestMode.current === mode) update(fn);
              }}
              aiReady={aiReady}
            />
          )}{" "}
          {view === "settings" && (
            <Settings
              workspace={workspace}
              health={health}
              api={api}
              sync={sync}
              busy={busy}
              notify={notify}
              experience={experience}
              onChangeExperience={changeExperience}
            />
          )}
          <footer className="main-footer">
            <Sunrise size={14} />
            Made for a more intentional day.
            <span>Daylight · Your time, your call.</span>
          </footer>
        </main>
      </div>
      {experienceMeta.shellMode === "taskbar" && (
        <div
          className="retro98-taskbar"
          role="navigation"
          aria-label="Daylight 98 Taskbar"
        >
          <div className="retro98-start-wrap">
            <button
              type="button"
              className={"retro98-start-btn " + (startMenuOpen ? "active" : "")}
              aria-expanded={startMenuOpen}
              onClick={() => setStartMenuOpen((v) => !v)}
            >
              <Sunrise size={14} aria-hidden="true" />
              <strong>Start</strong>
            </button>
            {startMenuOpen && (
              <>
                <button
                  type="button"
                  className="dropdown-dismiss"
                  aria-label="Close Start menu"
                  onClick={() => setStartMenuOpen(false)}
                />
                <div className="retro98-start-menu" role="menu">
                  <div className="retro98-start-banner">
                    <span>DAYLIGHT 98</span>
                  </div>
                  <div className="retro98-start-items">
                    {nav.map(({ id, label, icon: Icon }) => (
                      <button
                        type="button"
                        key={id}
                        role="menuitem"
                        className={view === id ? "active" : ""}
                        onClick={() => {
                          if (id === "progress") setReviewDate(undefined);
                          setView(id);
                          setStartMenuOpen(false);
                        }}
                      >
                        <Icon size={14} />
                        <span>{label}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      role="menuitem"
                      className={view === "settings" ? "active" : ""}
                      onClick={() => {
                        setView("settings");
                        setStartMenuOpen(false);
                      }}
                    >
                      <Settings2 size={14} />
                      <span>Settings &amp; Styles</span>
                    </button>
                    <hr />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setStartMenuOpen(false);
                        edit({ kind: "task" });
                      }}
                    >
                      <Plus size={14} />
                      <span>New Task...</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setStartMenuOpen(false);
                        setSearch("");
                      }}
                    >
                      <Search size={14} />
                      <span>Find / Search (⌘K)</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="retro98-taskbar-tabs">
            {nav.map(({ id, label }) => (
              <button
                type="button"
                key={id}
                className={"retro98-task-tab " + (view === id ? "active" : "")}
                onClick={() => {
                  if (id === "progress") setReviewDate(undefined);
                  setView(id);
                  setStartMenuOpen(false);
                }}
              >
                {label}.exe
              </button>
            ))}
            <button
              type="button"
              className={
                "retro98-task-tab " + (view === "settings" ? "active" : "")
              }
              onClick={() => {
                setView("settings");
                setStartMenuOpen(false);
              }}
            >
              Settings.cpl
            </button>
          </div>

          <div className="retro98-tray">
            <ExperienceSwitcher
              value={experience}
              onChange={changeExperience}
              placement="up"
            />
            <button
              type="button"
              className="retro98-tray-btn"
              onClick={() => edit({ kind: "task" })}
              title="Quick add task"
              aria-label="Quick add task"
            >
              <Plus size={13} />
            </button>
            <button
              type="button"
              className="retro98-tray-btn"
              onClick={() => setSearch("")}
              title="Search workspace"
              aria-label="Search workspace"
            >
              <Search size={13} />
            </button>
            <span className="retro98-clock tabular-num">
              {new Date().toLocaleTimeString([], {
                hour: "numeric",
                minute: "2-digit",
              })}
            </span>
          </div>
        </div>
      )}
      {modal && (
        <Editor
          key={JSON.stringify(modal)}
          modal={modal}
          state={state}
          update={update}
          onClose={() => setModal(null)}
          onSaved={notify}
          onUnschedule={unscheduleSession}
        />
      )}
      {googleEvent && googleSelection && (
        <GoogleEventDetails
          key={googleSelection.request}
          event={googleEvent}
          timezone={state.settings.timezone}
          selection={googleSelection}
          canUseGoogle={!!auth && mode !== "demo"}
          busy={busy}
          onSave={async (time) => {
            await moveGoogleEvent(googleEvent, time);
            if (latestMode.current !== mode) return;
            setDate(time.startDate);
            setGoogleSelection((current) =>
              current?.request === googleSelection.request ? null : current,
            );
          }}
          onDelete={() => removeGoogleEvent(googleEvent)}
          onClose={() => setGoogleSelection(null)}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          <span>{toast}</span>
          <button
            aria-label="Dismiss notification"
            onClick={() => setToast("")}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {search !== null && (
        <Dialog title="Find your next step" onClose={() => setSearch(null)}>
          <div className="search-dialog">
            <label className="search">
              <Search size={18} />
              <input
                autoFocus
                placeholder="Search tasks, deadlines, projects…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <div className="search-results">
              {[
                ...state.tasks.map((t) => ({
                  id: t.id,
                  title: t.title,
                  kind: "task" as const,
                })),
                ...state.projects.map((p) => ({
                  id: p.id,
                  title: p.title,
                  kind: "project" as const,
                })),
                ...state.deadlines.map((d) => ({
                  id: d.id,
                  title: d.title,
                  kind: "deadline" as const,
                })),
                ...state.routines.map((r) => ({
                  id: r.id,
                  title: r.title,
                  kind: "routine" as const,
                })),
              ]
                .filter((x) =>
                  x.title.toLowerCase().includes(search.toLowerCase()),
                )
                .slice(0, 12)
                .map((x) => (
                  <button
                    type="button"
                    className="search-result"
                    key={x.kind + x.id}
                    onClick={() => {
                      setSearch(null);
                      edit({ kind: x.kind, id: x.id });
                    }}
                  >
                    <span>{x.title}</span>
                    <Badge>{x.kind}</Badge>
                  </button>
                ))}
            </div>
          </div>
        </Dialog>
      )}
      {taskDrafts && (
        <Dialog
          title="Review the next few steps"
          subtitle={
            state.projects
              .find((p) => p.id === taskDrafts.projectId)
              ?.milestones.find((m) => m.id === taskDrafts.milestoneId)
              ?.title || "Selected milestone"
          }
          onClose={() => setTaskDrafts(null)}
        >
          <form
            className="editor-form"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              try {
                update((s) => {
                  const p = s.projects.find(
                    (p) => p.id === taskDrafts.projectId,
                  );
                  const m = p?.milestones.find(
                    (m) =>
                      m.id === taskDrafts.milestoneId &&
                      m.approved &&
                      !m.completed,
                  );
                  if (!m)
                    throw new Error(
                      "This milestone changed. Request fresh task proposals.",
                    );
                  taskDrafts.tasks.forEach((t, i) => {
                    if (f.get("include-" + i) !== "on") return;
                    const raw = String(f.get("estimate-" + i) || ""),
                      estimate = raw ? Number(raw) : null;
                    const id = uid();
                    s.tasks.push({
                      id,
                      title: String(f.get("title-" + i)),
                      notes: t.notes,
                      estimate,
                      remaining: estimate,
                      projectId: p!.id,
                      generatedForProjectId: p!.id,
                      milestoneId: m.id,
                      deadlineId: null,
                      importance: "normal",
                      status: "active",
                      createdAt: new Date().toISOString(),
                      completedAt: null,
                    });
                    audit(
                      s,
                      "AI task draft accepted with user-supplied estimate · " +
                        taskDrafts.version,
                      id,
                    );
                  });
                });
                setTaskDrafts(null);
                notify(
                  "Selected tasks added. Choose their sessions in the planner.",
                );
              } catch (err) {
                notify((err as Error).message);
              }
            }}
          >
            {taskDrafts.tasks.map((t, i) => (
              <div className="task-draft" key={i}>
                <label className="checkbox">
                  <input type="checkbox" name={"include-" + i} defaultChecked />
                  Include this task
                </label>
                <Field label="Task title">
                  <input
                    required
                    name={"title-" + i}
                    defaultValue={t.title}
                    maxLength={200}
                  />
                </Field>
                <p className="form-hint">{t.notes}</p>
                <Field label="Your estimate · minutes">
                  <input
                    name={"estimate-" + i}
                    type="number"
                    min="1"
                    max="525600"
                    placeholder="Estimate later"
                  />
                </Field>
              </div>
            ))}
            <div className="dialog-actions">
              <button
                type="button"
                className="button secondary"
                onClick={() => setTaskDrafts(null)}
              >
                Cancel
              </button>
              <span className="spacer" />
              <button className="button primary">Accept selected tasks</button>
            </div>
          </form>
        </Dialog>
      )}
      {reviewReminder?.mode === mode && (
        <DailyReviewDialog
          key={mode + ":" + reviewReminder.date}
          state={state}
          date={reviewReminder.date}
          aiReady={aiReady}
          api={api}
          update={(fn) => {
            if (latestMode.current === mode) update(fn);
          }}
          onClose={closeReviewReminder}
        />
      )}
      {conflicts && (
        <Dialog
          title="A few calendar changes need review"
          onClose={() => setConflicts(null)}
        >
          <div className="conflict-list">
            {conflicts.map((c, i) => (
              <div key={i}>
                <strong>{c.title}</strong>
                <p>{c.reason}</p>
                {c.url && (
                  <a href={c.url} target="_blank" rel="noreferrer">
                    Open in Google Calendar ↗
                  </a>
                )}
              </div>
            ))}
            <p className="form-hint">Check the issues above and sync again.</p>
            <button
              className="button primary"
              onClick={() => setConflicts(null)}
            >
              Got it
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
