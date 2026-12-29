// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { defaultAccessories } from "@/features/sbs/plan";
import { SbsAccessories } from "./SbsAccessories";

function Harness({ editing }: { editing: (value: boolean) => void }) {
  const [groups, change] = useState(defaultAccessories().squat);
  return <SbsAccessories groups={groups} dayKey="squat" disabled={false} unit="lb" loads={{ row: 60 }}
    onEditingChange={editing} onChange={change} />;
}
afterEach(cleanup);
const button = (name: string | RegExp) => screen.getByRole("button", { name });

it("splits and rejoins a pair without losing a remembered load, but never assigns it to a replacement", async () => {
  const edit = vi.fn();
  const user = userEvent.setup();
  render(<Harness editing={edit} />);
  await user.click(button("Split superset"));
  expect(screen.queryByText("Superset")).not.toBeInTheDocument();
  await user.click(screen.getAllByRole("button", { name: "Pair with next" })[1]);
  expect(screen.getByText(/60 lb/)).toBeInTheDocument();
  await user.click(button("Edit One-arm dumbbell row"));
  expect(edit).toHaveBeenLastCalledWith(true);
  const name = screen.getByLabelText("Exercise name");
  await user.clear(name);
  await user.type(name, "Hammer curl");
  await user.click(button("Save changes"));
  expect(button("Edit Hammer curl")).toBeVisible();
  expect(screen.queryByText(/60 lb/)).not.toBeInTheDocument();
  expect(edit).toHaveBeenLastCalledWith(false);
});

it("adds one exercise or a full pair, prevents duplicates, supports bodyweight and cancellation", async () => {
  const user = userEvent.setup();
  render(<Harness editing={vi.fn()} />);
  await user.click(button("Add exercise"));
  await user.type(screen.getByLabelText("Exercise name"), "Squat");
  await user.click(button("Save changes"));
  expect(screen.getByRole("alert")).toHaveTextContent(/different/i);
  await user.click(button("Cancel"));
  await user.click(button("Add superset"));
  await user.type(screen.getByLabelText("Exercise 1"), "Ring dips");
  await user.click(screen.getAllByLabelText("Bodyweight")[0]);
  await user.type(screen.getByLabelText("Exercise 2"), "Rear delt fly");
  await user.click(button("Save changes"));
  expect(screen.getAllByText("Superset")).toHaveLength(2);
  expect(button("Edit Ring dips")).toHaveTextContent("Bodyweight");
  await user.click(button("Edit Rear delt fly"));
  await user.click(button("Remove exercise"));
  expect(screen.queryByText("Rear delt fly")).not.toBeInTheDocument();
  expect(screen.getAllByText("Superset")).toHaveLength(1);
});
