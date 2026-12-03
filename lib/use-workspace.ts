"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Session as AuthSession } from "@supabase/supabase-js";
import { State, addDays, stateSchema, emptyState, validateReferences } from "./model";
import { zonedParts } from "./engine";
import { demoState } from "./demo";
import { browserDb } from "./supabase";
import { archiveRecoveryCopy, migrateRecoveryCopies } from "./workspace-recovery";
type Cache = { state: State; version: number; dirty: boolean; stamp: string };

function retainDailyTodoLists(state: State): State {
  const timezone = state.settings.timezone;
  const today = zonedParts(new Date().toISOString(), timezone).day;
  const yesterday = addDays(today, -1);
  const retained = new Set<string>();
  const aiRuns = [...state.aiRuns].reverse().filter((run) => {
    if (run.kind !== "priorities" && run.kind !== "extras") return true;
    if (!Number.isFinite(Date.parse(run.createdAt))) return false;
    const day = zonedParts(run.createdAt, timezone).day;
    if (day !== today && (run.kind !== "priorities" || day !== yesterday))
      return false;
    const slot = run.kind + ":" + day;
    if (retained.has(slot)) return false;
    retained.add(slot);
    return true;
  }).reverse();
  return aiRuns.length === state.aiRuns.length ? state : { ...state, aiRuns };
}

function describeRejectedDocument(state: State) {
  const encoder = new TextEncoder();
  const bytes = (value: unknown) =>
    encoder.encode(JSON.stringify(value)).byteLength;
  const largest = Object.entries(state)
    .map(([section, value]) => ({ section, bytes: bytes(value) }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 3);
  const mb = (size: number) => (size / 1_000_000).toFixed(2) + " MB";
  return (
    `The database rejected the workspace (schema version ${state.schemaVersion}, ${mb(bytes(state))} before database formatting). ` +
    `Largest sections: ${largest.map((entry) => `${entry.section} ${mb(entry.bytes)}`).join(", ")}.`
  );
}

export function useWorkspace() {
  const [state, setState] = useState<State>(emptyState),
    [ready, setReady] = useState(false),
    [auth, setAuth] = useState<AuthSession | null>(null),
    [mode, setMode] = useState("local"),
    [status, setStatus] = useState("Loading…"),
    [cloudReadFailed, setCloudReadFailed] = useState(false),
    [error, setError] = useState("");
  const stateRef = useRef(state),
    version = useRef(0),
    modeRef = useRef("local"),
    dirty = useRef(false),
    frozen = useRef(false),
    saving = useRef(false),
    epoch = useRef(0),
    editedAt = useRef(new Date().toISOString()),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const authRef = useRef<AuthSession | null>(null);
  const key = () => `daylight:v1:${modeRef.current}`;
  const persist = () => {
    const cache: Cache = {
      state: stateRef.current,
      version: version.current,
      dirty: dirty.current,
      stamp: editedAt.current,
    };
    localStorage.setItem(key(), JSON.stringify(cache));
  };
  const save = useCallback(async () => {
    if (
      !dirty.current ||
      frozen.current ||
      saving.current ||
      !authRef.current ||
      modeRef.current === "demo" ||
      modeRef.current === "local"
    )
      return;
    const db = browserDb();
    if (!db) return;
    const generation = epoch.current;
    const source = stateRef.current;
    const snapshot = retainDailyTodoLists(source);
    saving.current = true;
    setStatus("Saving to cloud…");
    try {
      const { data, error } = await db.rpc("daylight_save_workspace", {
        document: snapshot,
        expected_revision: version.current,
      });
      if (generation !== epoch.current) return;
      if (error) throw error;
      version.current = Number(data);
      dirty.current = stateRef.current !== source;
      if (!dirty.current && snapshot !== source) {
        stateRef.current = snapshot;
        setState(snapshot);
      }
      persist();
      setError("");
      setStatus(dirty.current ? "Changes pending" : "Saved to cloud · " + new Date().toLocaleString());
    } catch (e) {
      if (generation !== epoch.current) return;
      const message =
        e instanceof Error
          ? e.message
          : (e as { message?: string }).message || "Cloud save failed";
      if (message.includes("revision_conflict")) {
        try {
          const { data: remote, error: readError } = await db
            .from("daylight_workspaces")
            .select("document,revision,updated_at")
            .eq("user_id", authRef.current!.user.id)
            .single();
          if (generation !== epoch.current) return;
          if (readError) throw readError;
          const latest = validateReferences(stateSchema.parse(remote.document));
          if (Date.parse(editedAt.current) <= Date.parse(remote.updated_at)) {
            const local = stateRef.current;
            await archiveRecoveryCopy(key(), JSON.stringify({ state: local, version: version.current, stamp: editedAt.current }));
            if (generation !== epoch.current || stateRef.current !== local) return;
            stateRef.current = latest;
            editedAt.current = remote.updated_at;
            setState(latest);
            dirty.current = false;
            setStatus("Updated from cloud · " + new Date(remote.updated_at).toLocaleString());
          }
          version.current = Number(remote.revision);
          persist();
          setError("");
        } catch (error) {
          console.warn("Daylight could not reconcile the cloud workspace", error instanceof Error ? error.name : "Cloud read failed");
          setError("Could not reconcile the cloud copy. Sync will retry with your local edits.");
        }
      } else
        setError(
          "Cloud save failed. Your changes are backed up in this browser. " +
            ((message.includes("invalid_document") || message.includes("workspace_too_large"))
              ? describeRejectedDocument(snapshot)
              : message),
        );
      if (dirty.current) setStatus("Saved locally · cloud pending");
    } finally {
      saving.current = false;
    }
  }, []);
  const load = useCallback(
    async (session: AuthSession | null, nextMode?: string) => {
      const generation = ++epoch.current;
      if (timer.current) clearTimeout(timer.current);
      setReady(false);
      setError("");
      setCloudReadFailed(false);
      frozen.current = false;
      authRef.current = session;
      setAuth(session);
      const mode = nextMode || session?.user.id || "local";
      modeRef.current = mode;
      setMode(mode);
      dirty.current = false;
      version.current = 0;
      let cached: Cache | null = null;
      try {
        await migrateRecoveryCopies();
      } catch {
        // Older backups stay in place if the browser cannot archive them.
      }
      if (generation !== epoch.current) return;
      try {
        const raw = localStorage.getItem(key());
        if (raw) {
          const c = JSON.parse(raw);
          cached = {
            ...c,
            state: validateReferences(stateSchema.parse(c.state)),
          };
        }
      } catch {
        setError(
          "A saved copy could not be read. It has not been overwritten. Export the raw backup before making changes.",
        );
        frozen.current = true;
      }
      let next = cached?.state || emptyState();
      version.current = cached?.version || 0;
      editedAt.current = cached?.stamp || new Date().toISOString();
      dirty.current = !!cached?.dirty;
      if (mode === "demo") {
        next = cached?.state || demoState();
        setStatus("Sample workspace");
      } else if (session) {
        try {
          const { data, error } = await browserDb()!
            .from("daylight_workspaces")
            .select("document,revision,updated_at")
            .eq("user_id", session.user.id)
            .maybeSingle();
          if (generation !== epoch.current) return;
          if (error) throw error;
          if (data) {
            const remote = validateReferences(stateSchema.parse(data.document));
            if (cached?.dirty && cached.version === data.revision) {
              next = cached.state;
            } else if (
              cached?.dirty &&
              JSON.stringify(cached.state) === JSON.stringify(remote)
            ) {
              next = remote;
              version.current = data.revision;
              dirty.current = false;
            } else if (cached?.dirty) {
              if (Date.parse(cached.stamp) > Date.parse(data.updated_at)) {
                next = cached.state;
              } else {
                await archiveRecoveryCopy(key(), JSON.stringify(cached));
                if (generation !== epoch.current) return;
                next = remote;
                dirty.current = false;
              }
              version.current = Number(data.revision);
            } else {
              next = remote;
              version.current = data.revision;
            }
          } else {
            next = cached?.state || emptyState();
            dirty.current = true;
          }
          setStatus(
            frozen.current
              ? "Conflict · local copy"
              : dirty.current
                ? "Cloud save pending"
                : "Saved to cloud · " + (data?.updated_at ? new Date(data.updated_at).toLocaleString() : "just now"),
          );
        } catch (e) {
          if (generation !== epoch.current) return;
          frozen.current = true;
          setCloudReadFailed(true);
          setStatus("Cloud unavailable");
          const code = (e as { code?: unknown })?.code;
          const detail =
            e instanceof Error
              ? "The cloud copy could not be read by this version of Daylight."
              : code === "42501" || code === "PGRST301"
                ? "This browser’s session could not access the cloud copy."
                : code === "42P01" || code === "PGRST205"
                  ? "The configured cloud project is missing the workspace table."
                  : "Daylight could not reach or read the cloud copy.";
          console.warn("Daylight workspace load failed", { code, type: e instanceof Error ? e.name : "Cloud read" });
          setError(
            detail + " Your local copy is preserved. Daylight will retry.",
          );
        }
      } else setStatus("Saved in this browser");
      if (generation !== epoch.current) return;
      stateRef.current = next;
      setState(next);
      if (!frozen.current) {
        try {
          persist();
        } catch {
          setError("Browser storage is unavailable. Export a backup to keep a local copy.");
        }
      }
      setReady(true);
    },
    [],
  );
  useEffect(() => {
    const db = browserDb();
    if (!db) {
      void load(null);
      return;
    }
    let alive = true;
    db.auth.getSession().then(({ data }) => {
      if (alive) void load(data.session);
    });
    const { data } = db.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") return;
      const previousUser = authRef.current?.user.id;
      authRef.current = session;
      setAuth(session);
      if (event === "SIGNED_OUT" || session?.user.id !== previousUser)
        setTimeout(() => {
          if (alive) void load(session);
        }, 0);
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, [load]);
  const retryCloud = useCallback(async () => {
    if (authRef.current && modeRef.current === authRef.current.user.id) {
      await load(authRef.current);
    }
  }, [load]);
  useEffect(() => {
    if (!ready || !cloudReadFailed) return;
    const id = window.setTimeout(() => void retryCloud(), 15000);
    return () => window.clearTimeout(id);
  }, [ready, cloudReadFailed, retryCloud]);
  useEffect(() => {
    if (!ready) return;
    const id = setInterval(() => void save(), 5000);
    let checkingCloud = false;
    let active = true;
    async function pullIfClean() {
      const session = authRef.current;
      if (!session || modeRef.current !== session.user.id || dirty.current ||
          frozen.current || saving.current || checkingCloud || document.hidden)
        return;
      const generation = epoch.current;
      checkingCloud = true;
      try {
        const { data } = await browserDb()!
          .from("daylight_workspaces")
          .select("document,revision,updated_at")
          .eq("user_id", session.user.id)
          .gt("revision", version.current)
          .maybeSingle();
        if (!active || generation !== epoch.current || authRef.current?.user.id !== session.user.id || dirty.current ||
            frozen.current || saving.current || !data || data.revision <= version.current)
          return;
        const latest = validateReferences(stateSchema.parse(data.document));
        stateRef.current = latest;
        version.current = data.revision;
        editedAt.current = data.updated_at;
        setState(latest);
        setStatus("Updated from cloud · " + new Date(data.updated_at).toLocaleString());
        persist();
      } catch {
        // A background read can retry without interrupting the open workspace.
      } finally {
        checkingCloud = false;
      }
    }
    const cloudPoll = window.setInterval(pullIfClean, 15000);
    window.addEventListener("focus", pullIfClean);
    const before = (e: BeforeUnloadEvent) => {
      if (
        dirty.current &&
        modeRef.current !== "local" &&
        modeRef.current !== "demo"
      ) {
        e.preventDefault();
      }
    };
    const storage = async (e: StorageEvent) => {
      if (e.key === key() && e.newValue) {
        try {
          const incoming = JSON.parse(e.newValue) as Cache;
          if (incoming.version < version.current && authRef.current?.user.id === modeRef.current) return;
          if (dirty.current && Date.parse(editedAt.current) > Date.parse(incoming.stamp)) return;
          const latest = validateReferences(stateSchema.parse(incoming.state));
          if (dirty.current) {
            const local = stateRef.current;
            const generation = epoch.current;
            await archiveRecoveryCopy(key(), JSON.stringify({ state: local, version: version.current, stamp: editedAt.current }));
            if (!active || generation !== epoch.current || stateRef.current !== local ||
                localStorage.getItem(e.key!) !== e.newValue) return;
          }
          stateRef.current = latest;
          version.current = incoming.version;
          editedAt.current = incoming.stamp;
          dirty.current = incoming.dirty;
          setState(latest);
          setStatus(incoming.dirty ? "Cloud save pending" : "Updated from another tab");
        } catch {
          setError("Could not read another tab’s update. Your current work is preserved.");
        }
      }
    };
    window.addEventListener("beforeunload", before);
    window.addEventListener("storage", storage);
    return () => {
      active = false;
      clearInterval(id);
      window.clearInterval(cloudPoll);
      window.removeEventListener("focus", pullIfClean);
      window.removeEventListener("beforeunload", before);
      window.removeEventListener("storage", storage);
    };
  }, [ready, save]);
  const update = useCallback(
    (fn: (s: State) => void) => {
      if (frozen.current)
        throw new Error("Resolve the workspace conflict before editing.");
      const draft = structuredClone(stateRef.current);
      fn(draft);
      const parsed = validateReferences(stateSchema.parse(draft));
      editedAt.current = new Date().toISOString();
      stateRef.current = parsed;
      dirty.current = true;
      setState(parsed);
      try {
        persist();
        setStatus(
          modeRef.current === "demo"
            ? "Sample workspace"
            : modeRef.current === "local"
              ? "Saved in this browser"
              : "Saved locally · cloud pending",
        );
      } catch {
        setError(
          "Browser storage is full or unavailable. Export a backup now.",
        );
      }
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), 800);
    },
    [save],
  );
  const reloadCloud = async () => {
    if (!authRef.current) {
      await load(null, modeRef.current);
      return;
    }
    const recovery = localStorage.getItem(key());
    if (recovery) {
      try {
        await archiveRecoveryCopy(key(), recovery);
      } catch {
        setError("Could not archive this browser’s copy. Export a backup before reloading.");
        return;
      }
    }
    localStorage.removeItem(key());
    await load(authRef.current);
  };
  return {
    state,
    ready,
    auth,
    mode,
    status,
    error,
    cloudReadFailed,
    retryCloud,
    canSyncCalendar: () => !frozen.current,
    setError,
    update,
    save,
    reloadCloud,
    loadDemo: () => load(authRef.current, "demo"),
    leaveDemo: () => load(authRef.current),
    token: async () => {
      const { data } = await browserDb()!.auth.getSession();
      if (!data.session) throw new Error("Sign in to use this integration.");
      return data.session.access_token;
    },
    exportRaw: () =>
      localStorage.getItem(key()) || JSON.stringify(stateRef.current),
  };
}
