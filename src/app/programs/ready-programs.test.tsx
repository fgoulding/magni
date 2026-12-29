// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ProgramsPage from "./page";
import NewProgramPage from "./new/page";
import bundled from "../../../program-templates/full-body-supersets-3-day.json";

const setup = vi.hoisted(() => vi.fn(() => ({ block: 2, previousProgramId: 13, activeProgramId: undefined as number | undefined, paused: false })));
vi.mock("@/features/sbs/setup", () => ({ getSbsSetup: setup }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: 21 }) }));
vi.mock("@/lib/user-date", () => ({ userDateKey: () => "2026-12-29" }));
vi.mock("@/features/program-editor/repository", () => ({ listEditorDrafts: () => [] }));
vi.mock("@/features/shared-programs/reverse-materialize", () => ({ reverseMaterializeProgram: vi.fn() }));
vi.mock("@/features/program-defaults/defaults", () => ({ listProgramDefaults: vi.fn() }));
vi.mock("@/features/program-templates/catalog", () => ({ listProgramTemplates: () => [bundled] }));
vi.mock("@/features/programs/program-service", () => ({
  getLatestTrainingMaxes: () => [],
  getProgramLibrary: () => {
    const active = { id: 14, name: "Training now", is_active: 1 };
    return { definitions: [{ id: 13, name: "Older plan", is_active: 0 }, active], activeRuns: [active] };
  },
}));
vi.mock("@/components/CreateProgramForm", () => ({ CreateProgramForm: () => null }));
vi.mock("@/components/ProgramHoldForm", () => ({ ProgramHoldDialog: () => null }));

vi.mock("@/components/TrainingMaxesModal", () => ({ TrainingMaxesModal: () => null }));
vi.mock("@/components/DeleteButton", () => ({ DeleteButton: () => null }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

it("puts the current program first, before two direct previews, and keeps the other programs reachable", async () => {
  render(await ProgramsPage());
  const ready = screen.getByRole("region", { name: "Ready programs" });
  expect(screen.getByText("Training now").compareDocumentPosition(ready)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(ready.compareDocumentPosition(screen.getByText("Older plan"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(within(ready).getByRole("link", { name: /SBS Short/ })).toHaveAttribute("href", "/programs/sbs");
  expect(ready).toHaveTextContent("Continue with block 2");
  expect(within(ready).getByRole("link", { name: /Full Body Supersets/ })).toHaveAttribute("href", "/programs/new?ready=full-body-supersets-3-day");
  for (const name of ["Choose a program", "Build a program", "Import JSON"]) {
    expect(screen.getByRole("link", { name })).toBeVisible();
  }
});

it("does not offer to start another block while SBS is active", async () => {
  setup.mockReturnValueOnce({ block: 2, previousProgramId: 13, activeProgramId: 14, paused: false });
  render(await ProgramsPage());
  expect(screen.queryByText(/Continue with block/)).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: /SBS Short/ })).toBeVisible();
});

it("distinguishes the catalog preview from a deliberate editor visit", async () => {
  render(await NewProgramPage({ searchParams: Promise.resolve({}) }));
  expect(screen.getByRole("link", { name: /SBS Short/ })).toHaveAttribute("href", "/programs/sbs");
  expect(screen.getByRole("link", { name: /Customize Full Body Supersets/ })).toHaveAttribute("href", "/programs/editor/new?template=full-body-supersets-3-day");
  expect(screen.getByRole("link", { name: /Preview Full Body Supersets/ })).toHaveAttribute("href", "/programs/new?ready=full-body-supersets-3-day");
  expect(screen.getByRole("link", { name: "Original training systems" })).toHaveAttribute("href", "/programs/new?system=1");
});

it("opens the bundled program setup without a workspace draft", async () => {
  render(await NewProgramPage({ searchParams: Promise.resolve({ ready: bundled.id }) }));
  expect(screen.getByLabelText("Program name")).toHaveValue(bundled.title);
  expect(screen.getByLabelText("Start date")).toHaveValue("2026-12-29");
  expect(screen.getByRole("button", { name: "Start program" })).toBeVisible();
});

it("retains units and shows compact earned maxes in the library", async () => {
  const { TrainingMaxesModal } = await vi.importActual<typeof import("@/components/TrainingMaxesModal")>("@/components/TrainingMaxesModal");
  render(<TrainingMaxesModal maxes={[{ name: "Squat", trainingMax: 120.18255, unit: "kg" }, { name: "Bench", trainingMax: 200 }]} />);
  fireEvent.click(screen.getByRole("button", { name: "Maxes" }));
  const list = await screen.findByRole("list");
  expect(list).toHaveTextContent(/120.18\s*kg/);
  expect(list).toHaveTextContent(/200\s*lb/);
});

it("resumes an existing paused SBS plan instead of starting it again", async () => {
  const request = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", request);
  setup.mockReturnValueOnce({ block: 2, previousProgramId: 13, activeProgramId: 13, paused: true });
  render(await ProgramsPage());
  fireEvent.click(screen.getByRole("button", { name: "Resume program" }));
  expect(request).toHaveBeenCalledWith("/api/programs/13", expect.objectContaining({
    method: "PUT", body: JSON.stringify({ isActive: true }),
  }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
});
