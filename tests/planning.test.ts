import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST } from "../app/api/priorities/route";
import { emptyState, addDays, type State, type Task } from "../lib/model";
import {
  evidenceKey,
  workspaceDay,
  priorityResultSchema,
} from "../lib/ai-freshness";
import { planningContext } from "../lib/planning-context";
import { manualTaskAliases, sameTodoWork } from "../lib/todo-identity";

function fixture() {
  const state = emptyState();
  state.settings.timezone = "America/New_York";
  state.settings.lastSync = new Date().toISOString();
  const day = workspaceDay(state);
  state.deadlines.push({
    id: "boards",
    title: "Prototype boards",
    date: addDays(day, 4),
    time: null,
    projectId: null,
    status: "active",
    workMode: "multiple",
    remainingMinutes: 240,
    notes: "PCB #2 is unstarted.",
  });
  const task: Task = {
    id: "pcb-1",
    title: "Design PCB #1",
    deadlineId: "boards",
    projectId: null,
    milestoneId: null,
    importance: "high",
    includeDate: day,
    status: "active",
    estimate: 120,
    remaining: 120,
    notes: "Design PCB #1 today.",
    createdAt: new Date().toISOString(),
    completedAt: null,
  };
  state.tasks.push(task, {
    ...task,
    id: "reading",
    title: "Read chapter",
    deadlineId: null,
    includeDate: null,
    estimate: null,
    remaining: null,
    notes: "Important background reading.",
  });
  state.sessions.push({
    id: "old",
    taskId: "reading",
    date: addDays(day, -2),
    start: "10:00",
    duration: 30,
    outcome: "partial-low",
    actualMinutes: 15,
    note: "Still have two sections to read.",
    needsReview: false,
  });
  state.routines.push({
    id: "practice",
    title: "Band practice",
    days: [0, 1, 2, 3, 4, 5, 6],
    start: "18:30",
    duration: 180,
    since: day,
    until: null,
    paused: false,
    color: "sage",
  });
  return state;
}

function saveMain(state: State, result: any) {
  state.tasks.push(...result.generatedTasks);
  state.aiRuns.push({
    id: "main",
    kind: "priorities",
    createdAt: new Date().toISOString(),
    version: result.version,
    inputKey: evidenceKey(state, workspaceDay(state)),
    snapshot: result.snapshot,
    output: priorityResultSchema.parse(result),
  });
}

test("planning requests preserve older evidence, validate recorded aspects, and separate optional work", async () => {
  const keys = [
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "GEMINI_API_KEY",
    "GEMINI_MODEL",
  ];
  const previous = keys.map((key) => process.env[key]);
  const fetch = globalThis.fetch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://fixture.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture";
  process.env.GEMINI_API_KEY = "fixture";
  process.env.GEMINI_MODEL = "gemini-3.8-flash";
  let sent: any;
  let output: any;
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("/auth/v1/user"))
      return Response.json({
        id: "user",
        aud: "authenticated",
        role: "authenticated",
      });
    if (String(url).includes("/rpc/")) return Response.json(true);
    assert.match(String(url), /:generateContent$/);
    calls++;
    sent = JSON.parse(String(init?.body));
    return Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: { parts: [{ text: JSON.stringify(output) }] },
        },
      ],
    });
  };
  const request = async (state: State, mode = "main") => {
    const response = await POST(
      new NextRequest("http://localhost/api/priorities", {
        method: "POST",
        headers: { authorization: "Bearer fixture" },
        body: JSON.stringify({ state, mode }),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  try {
    const state = fixture();
    state.routines.push({ ...state.routines[0], id: "early", title: "Early commitment", start: "00:00", duration: 1 });
    output = {
      taskIds: ["pcb-1"],
      summary:
        "Included your selected tasks: Design PCB #1.\n\nLeft out today: further board work can wait.",
      decisionMemory: [
        {
          commitment: "deadline:boards",
          rationale:
            "Advance PCB #1 before tomorrow's band practice; verify reported progress later.",
        },
      ],
    };
    const main = await request(state);
    assert.equal(main.status, 200);
    assert.equal(sent.generationConfig.maxOutputTokens, 16384);
    const input = JSON.parse(sent.contents[0].parts[0].text.slice("INPUT\n".length));
    assert.deepEqual(sent.generationConfig.responseJsonSchema.properties.taskIds.items.enum,
      input.eligible_tasks.map((task: { id: string }) => task.id));
    assert.equal(main.body.aiError, undefined);
    assert.equal(input.planning_basis, "whole_day");
    assert(input["today's_fixed_blocks"].some((block: any) => block.title === "Early commitment"));
    assert.match(sent.systemInstruction.parts[0].text, /Refreshing late must not narrow the list/);
    assert.equal(
      input.task_history.find((task: any) => task.id === "reading").sessions[0]
        .note,
      "Still have two sections to read.",
    );
    assert(
      input.upcoming_commitments.some(
        (block: any) => block.title === "Band practice",
      ),
    );
    assert.match(
      sent.systemInstruction.parts[0].text,
      /Daylight main to-do list/,
    );
    assert.match(
      sent.systemInstruction.parts[0].text,
      /effort estimates, measured pace/,
    );
    saveMain(state, main.body);
    output = {
      taskIds: ["pcb-1"],
      summary: "Keep the manual task once.",
      recordedWork: [
        { sourceTaskId: "pcb-1", title: "Design PCB #1", evidenceQuote: "Repeated selected work." },
        { sourceTaskId: "pcb-1", title: "PCB #2", evidenceQuote: "PCB #2 remains unstarted." },
        { sourceTaskId: "pcb-1", title: "PCB #2", evidenceQuote: "Repeated second aspect." },
      ],
    };
    const repeated = await request(state);
    assert.equal(repeated.body.aiError, undefined);
    assert.equal(repeated.body.recommendations.filter((entry: any) => entry.taskId === "pcb-1").length, 1);
    assert.deepEqual(repeated.body.generatedTasks.map((task: Task) => task.title), ["PCB #2"]);
    assert.equal(state.tasks[0].estimate, 120);
    const before = JSON.stringify(state);
    output = {
      taskIds: [],
      summary:
        "For any additional time, I recommend PCB #2 to discover difficulties early.",
      recordedWork: [
        {
          sourceTaskId: "pcb-1",
          title: "PCB #2",
          evidenceQuote: "PCB #2 is unstarted.",
        },
      ],
    };
    const extras = await request(state, "extras");
    assert.equal(extras.status, 200, JSON.stringify(extras.body));
    assert.equal(extras.body.aiError, undefined);
    assert.equal(extras.body.generatedTasks[0].title, "PCB #2");
    assert.equal(extras.body.generatedTasks[0].remaining, null);
    assert.equal(extras.body.generatedTasks[0].deadlineId, "boards");
    assert.equal(JSON.stringify(state), before);
    assert.match(
      sent.systemInstruction.parts[0].text,
      /Daylight extra-time recommendations/,
    );
    const extraInput = JSON.parse(sent.contents[0].parts[0].text.slice(6));
    assert(!extraInput.eligible_tasks.some((task: any) => task.id === "pcb-1"));
    assert.equal(extraInput.current_main_list.tasks[0].id, "pcb-1");
    assert.equal(extras.body.generatedTasks[0].notes, "");
    assert.match(sent.systemInstruction.parts[0].text, /work never entered in Daylight/);
    assert(!sent.systemInstruction.parts[0].text.includes("\"decisionMemory\""));
    assert.equal(extraInput.prior_decisions, undefined);
    assert.equal(extraInput.prior_commitment_dates, undefined);
    assert.equal(extraInput.current_main_list.summary, undefined);
    assert.deepEqual(extraInput.included_for_consideration_task_ids, []);
    assert.equal(extraInput.mainRunId, "main");
    output = { taskIds: ["pcb-1"], summary: "Invalid duplicate of main list" };
    assert((await request(state, "extras")).body.aiError);
    output = {
      taskIds: [],
      summary: "Invalid invented aspect",
      recordedWork: [
        {
          sourceTaskId: "unknown-source",
          title: "PCB #3",
          evidenceQuote: "PCB #3 is unstarted.",
        },
      ],
    };
    assert((await request(state, "extras")).body.aiError);
    output = { taskIds: [], summary: "No additional work recommended." };
    const omitted = await request(state);
    assert.equal(omitted.body.aiError, undefined);
    assert.deepEqual(omitted.body.recommendations.map((entry: any) => entry.taskId), ["pcb-1"]);
    assert.deepEqual(omitted.body.generatedTasks, []);
    assert.equal(omitted.body.summary, output.summary);
    const callsBefore = calls;
    state.tasks[0].notes = "The plan changed.";
    assert.equal((await request(state, "extras")).status, 409);
    assert.equal(calls, callsBefore);
  } finally {
    globalThis.fetch = fetch;
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
});

test("freshness tracks edits to existing progress reports and named calendar constraints", () => {
  const state = fixture();
  const key = evidenceKey(state, workspaceDay(state));
  state.sessions[0].note = "Finished those sections.";
  assert.notEqual(evidenceKey(state, workspaceDay(state)), key);
  const context = planningContext(state, state.tasks);
  assert.equal(
    context.task_history.find((task) => task.id === "reading")?.sessions[0]
      .note,
    "Finished those sections.",
  );
  state.events.push({
    id: "event",
    title: "Appointment",
    start: new Date().toISOString(),
    end: new Date(Date.now() + 3600000).toISOString(),
    allDay: false,
    calendarId: "primary",
  });
  const eventKey = evidenceKey(state, workspaceDay(state));
  state.events[0].title = "Exam";
  assert.notEqual(evidenceKey(state, workspaceDay(state)), eventKey);
});

test("saved AI duplicates reuse manual task cards while separate work and booked history stay distinct", () => {
  const state = fixture();
  const manual = state.tasks[0];
  const copy = { ...manual, id: "copy", aiTodoDate: workspaceDay(state), estimate: null, remaining: null };
  state.tasks.push(copy, { ...copy, id: "other", title: "PCB #2" });
  assert.equal(manualTaskAliases(state.tasks, new Set()).get("copy"), manual.id);
  assert.equal(manualTaskAliases(state.tasks, new Set()).has("other"), false);
  assert.equal(manualTaskAliases(state.tasks, new Set(["copy"])).has("copy"), false);
});


test("MIT date and omitted core-count variants resolve without merging distinct aspects", () => {
  const base = { ...fixture().tasks[0], title: "12/03 · Draft four core MIT responses", aiTodoDate: "2026-12-03" };
  const full = { ...base, id: "full", title: "Draft four core MIT responses" };
  const short = { ...base, id: "short", title: "Draft core MIT responses" };
  assert(sameTodoWork(base, full));
  assert(sameTodoWork(base, short));
  assert(!sameTodoWork(base, { ...base, title: "Draft three core MIT responses" }));
  assert(!sameTodoWork(base, { ...short, deadlineId: "different" }));
  assert(!sameTodoWork({ ...base, title: "PCB #1" }, { ...base, title: "PCB #2" }));
  assert(!sameTodoWork({ ...base, title: "Teensy" }, { ...base, title: "Teensy status validation" }));
  const aliases = manualTaskAliases([base, full, short], new Set());
  assert.equal(aliases.size, 2);
  const canonical = [base, full, short].find(task => !aliases.has(task.id))!;
  for (const id of aliases.values()) assert.equal(id, canonical.id);
  assert.equal(manualTaskAliases([{ ...base, aiTodoDate: undefined }, { ...short, aiTodoDate: undefined }], new Set()).size, 0);
});
