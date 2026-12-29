// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { SbsSetup } from "@/features/sbs/plan";
import { SbsProgramSetup } from "./SbsProgramSetup";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const fetchMock = vi.fn();
const response = (body: unknown) => ({ ok: true, json: async () => body });
const program: SbsSetup = {
  block: 1, unit: "lb", rounding: 5, startDate: "2026-12-29", weekdays: [1, 3, 5],
  maxes: { squat: 200, bench: 150, deadlift: 300 }, loads: {},
};

function setup(overrides: Partial<SbsSetup> = {}) {
  vi.stubGlobal("fetch", fetchMock);
  const mounted = render(<SbsProgramSetup userId={7} setup={{ ...program, ...overrides }} />);
  return { ...mounted, user: userEvent.setup() };
}
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  fetchMock.mockReset();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("previews all three workout dates and recalculates the first load without saving anything", async () => {
  const { user, container } = setup();
  expect(screen.getByText(/Wed, Dec 30/)).toBeVisible();
  expect(screen.getByText(/Fri, Jan 1/)).toBeVisible();
  expect(screen.getByText(/Mon, Jan 4/)).toBeVisible();
  const workouts = container.querySelectorAll("details");
  expect(workouts.length).toBeGreaterThanOrEqual(3);
  expect(workouts[0]).not.toHaveAttribute("open");
  await user.click(screen.getByRole("button", { name: "Monday" }));
  await user.click(screen.getByRole("button", { name: "Tuesday" }));
  expect(screen.getByText(/Tue, Dec 29/)).toBeVisible();
  expect(screen.getByText("140 lb")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Squat training max (lb)"), { target: { value: "250" } });
  expect(screen.getByText("175 lb")).toBeVisible();
  expect(sessionStorage.length).toBe(0);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("focuses the first missing max and keeps invalid schedules from starting", async () => {
  const { user } = setup({ maxes: { bench: 100, deadlift: 200 } });
  const start = screen.getByRole("button", { name: "Start program" });
  const squat = screen.getByLabelText("Squat training max (lb)");
  await user.click(start);
  expect(screen.getByRole("alert")).toHaveTextContent(/squat/i);
  await waitFor(() => expect(squat).toHaveFocus());
  await user.type(squat, "180");
  await user.click(screen.getByRole("button", { name: "Friday" }));
  await user.click(start);
  expect(screen.getByRole("alert")).toHaveTextContent(/3 training days/);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("converts known maxes on unit changes and preserves full earned precision on activation", async () => {
  const { user } = setup({
    previousProgramId: 55, block: 2,
    maxes: { squat: 204.56789, bench: 150, deadlift: 300 },
  });
  fetchMock.mockResolvedValueOnce(response({ revision: 1 })).mockResolvedValueOnce(response({ programId: 42 }));
  expect(screen.getByLabelText("Squat training max (lb)")).toHaveValue(204.57);
  await waitFor(() => expect(screen.getByLabelText("Units")).toBeEnabled());
  await user.selectOptions(screen.getByLabelText("Units"), "kg");
  expect(screen.getByLabelText("Squat training max (kg)")).toHaveValue(92.79);
  await user.selectOptions(screen.getByLabelText("Units"), "lb");
  fireEvent.change(screen.getByLabelText("Bench press training max (lb)"), { target: { value: "155" } });
  await user.click(screen.getByRole("button", { name: "Start program" }));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/programs"));
  const { document } = JSON.parse(fetchMock.mock.calls[0][1].body);
  expect(document.weeks).toHaveLength(7);
  expect(document.weeks[0].days).toHaveLength(3);
  expect(document.weeks[0].days[0].exercises).toHaveLength(4);
  expect(document.weeks[0].days[0].exercises[0].trainingMax).toBe(204.56789);
  expect(document.weeks[0].days[1].exercises[0].trainingMax).toBe(155);
  expect(sessionStorage.length).toBe(0);
});

it("reuses the original activation after an interrupted start and reload", async () => {
  const { user, unmount } = setup();
  fetchMock.mockResolvedValueOnce(response({ revision: 1 })).mockRejectedValue(new TypeError("Offline"));
  await user.click(screen.getByRole("button", { name: "Start program" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/retry/i);
  const activateUrl = fetchMock.mock.calls[1][0];
  expect(activateUrl).toMatch(/\/activate$/);
  unmount();
  setup();
  fetchMock.mockResolvedValueOnce(response({ programId: 42 }));
  await user.click(await screen.findByRole("button", { name: /Retry/ }));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/programs"));
  expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(activateUrl);
  expect(fetchMock.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(1);
  expect(sessionStorage.length).toBe(0);
});

it("keeps training on the current block until it completes", async () => {
  setup({ activeProgramId: 12 });
  expect(screen.queryByRole("button", { name: "Start program" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Today/ })).toHaveAttribute("href", "/today");
  expect(screen.getByLabelText("Squat training max (lb)")).toBeDisabled();
  expect(screen.getByRole("heading", { name: "Sample week" })).toBeVisible();
  expect(screen.queryByText("140 lb")).not.toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("waits for explicit accessory changes and applies the new grouping across the entire block", async () => {
  const { user } = setup({ loads: { row: 60 } });
  fetchMock.mockResolvedValueOnce(response({ revision: 1 })).mockResolvedValueOnce(response({ programId: 42 }));
  const summary = screen.getByText("Wed, Dec 30 · 4 lifts").closest("summary")!;
  await user.click(summary);
  const day = summary.closest("details")!;
  await user.click(within(day).getByRole("button", { name: "Split superset" }));
  await user.click(within(day).getByRole("button", { name: "Edit One-arm dumbbell row" }));
  const start = screen.getByRole("button", { name: "Start program" });
  await user.click(summary);
  expect(start).toBeDisabled();
  expect(fetchMock).not.toHaveBeenCalled();
  await user.click(summary);
  await user.click(within(day).getByRole("button", { name: "Cancel" }));
  await user.click(start);
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/programs"));
  const { document } = JSON.parse(fetchMock.mock.calls[0][1].body);
  for (const week of document.weeks) {
    expect(week.days[0].exercises[3]).toMatchObject({ baseLoad: 60, supersetGroup: "" });
  }
});

it("links a paused program back to resume without a duplicate start", () => {
  setup({ activeProgramId: 12, paused: true });
  expect(screen.getByRole("link", { name: "Resume in Programs" })).toHaveAttribute("href", "/programs");
  expect(screen.queryByRole("button", { name: "Start program" })).not.toBeInTheDocument();
});

it("clears a stale retry when another tab has already scheduled SBS and leaves the saved draft intact", async () => {
  const { user } = setup();
  fetchMock.mockResolvedValueOnce(response({ revision: 1 }))
    .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ code: "sbs_already_active", error: "Existing program" }) })
    .mockImplementationOnce(async () => response({ document: JSON.parse(fetchMock.mock.calls[0][1].body).document, revision: 1 }));
  await user.click(screen.getByRole("button", { name: "Start program" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("SBS Short is already scheduled");
  expect(screen.getByRole("link", { name: "View programs" })).toHaveAttribute("href", "/programs");
  expect(screen.queryByRole("button", { name: /Start program|Retry/ })).not.toBeInTheDocument();
  expect(fetchMock.mock.calls.some(([, options]) => options?.method === "DELETE")).toBe(false);
  expect(sessionStorage.length).toBe(0);
});
