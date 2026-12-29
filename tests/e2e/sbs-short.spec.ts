import { expect, test, type Page } from "@playwright/test";
import { registerViaApi } from "./helpers";

async function openPlan(page: Page) {
  await registerViaApi(page, "sbs-short");
  await page.goto("/programs");
  await page.getByRole("link", { name: /SBS Short/ }).click();
  await expect(page.getByRole("button", { name: "Start program" })).toBeEnabled();
  for (const [name, weight] of [["Squat","200"], ["Bench press","150"], ["Deadlift","300"]]) {
    await page.getByLabel(name + " training max (lb)", { exact: true }).fill(weight);
  }
}

test("start a short block, log an accessory and adjust remaining sets without moving saved work", async ({ page }, info) => {
  test.setTimeout(90_000);
  const writes: string[] = [];
  page.on("request", req => { if (req.url().includes("/api/program-drafts/") && req.method() === "PUT") writes.push(req.url()); });
  await openPlan(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const start = await page.getByLabel("Start date").inputValue();
  const weekday = new Date(start + "T12:00:00Z").getUTCDay();
  if (![1,3,5].includes(weekday)) {
    await button("Monday").click();
    await button(["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][weekday]).click();
  }
  const squat = page.locator("details").filter({ has: page.locator("summary").filter({ hasText: "Squat" }) });
  await squat.locator("summary").click();
  await squat.getByRole("button", { name: "Split superset" }).click();
  await squat.getByRole("button", { name: "Pair with next" }).last().click();
  await squat.getByRole("button", { name: "Edit Dumbbell Romanian deadlift" }).click();
  await squat.getByLabel("Exercise name").fill("Hammer curl");
  await button("Save changes").click();
  await expect(squat.getByText("Hammer curl")).toBeVisible();
  await expect(squat.getByText("Superset", { exact: true })).toBeVisible();
  expect(writes).toEqual([]);
  await button("Start program").click();
  await expect(page).toHaveURL(/\/programs$/);
  await expect(page.getByText("7 weeks · 3 days a week")).toBeVisible();
  expect(writes).toHaveLength(1);
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await expect(page.getByText("Hammer curl", { exact: true })).toBeVisible();
  await expect(page.getByText(/@ 0 lb/)).toHaveCount(0);
  await button("Start Workout").click();
  await expect(page.locator("[data-set-log-row]")).toHaveCount(14);
  await expect(page.getByText("AMRAP target · 10 reps · 140 lb")).toBeVisible();
  await expect(page.getByText("Rest 0 s")).toHaveCount(0);
  await expect(button("Save set 1a")).toBeVisible();
  const weight = (set: number) => page.getByLabel("Squat set " + set + " weight (lb)", { exact: true });
  await button("Save set 1").first().click();
  await expect(button("Undo set 1")).toBeEnabled();
  await button("Adjust weight").click();
  await page.getByLabel("Working weight (lb)", { exact: true }).fill("130");
  await button("Apply").click();
  await expect(weight(1)).toHaveValue("140");
  await expect(weight(2)).toHaveValue("130");
  await button("Adjust weight").click();
  await button("Change training max").click();
  await page.getByLabel("Training max (lb)", { exact: true }).fill("180");
  await expect(page.getByText(/4 remaining sets at 125 lb/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("sbs-adjust.png") });
  await button("Apply").click();
  await expect(weight(5)).toHaveValue("125");
  await page.getByLabel("Hammer curl set 1 weight (lb)").fill("35");
  await button("Save set 1").click();
  await expect(page.getByLabel("Hammer curl set 2 weight (lb)")).toHaveValue("35");
  await page.reload();
  await expect(weight(1)).toHaveValue("140");
  await expect(weight(2)).toHaveValue("125");
  await expect(page.getByLabel("Hammer curl set 3 weight (lb)")).toHaveValue("35");
});

for (const [width, height] of [[375,812], [393,852]]) {
  test("preview and pair accessories at " + width + "px", async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await openPlan(page);
    await page.evaluate(fontSize => { document.documentElement.style.fontSize = fontSize; }, width === 375 ? "20px" : "16px");
    await expect(page.getByText("140 lb", { exact: true })).toBeVisible();
    const day = page.locator("details").first();
    await day.locator("summary").click();
    await day.getByRole("button", { name: "Add superset" }).click();
    await expect(page.getByRole("button", { name: "Start program" })).toBeDisabled();
    await day.getByLabel("Exercise 1").fill("Ring dips");
    await day.getByLabel("Exercise 2").fill("Lateral raise");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const save = day.getByRole("button", { name: "Save changes" });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport();
    await save.click();
    await expect(day.getByText("Superset", { exact: true })).toHaveCount(2);
    await page.screenshot({ path: info.outputPath("sbs-pair-" + width + ".png"), fullPage: true });
    await expect(page.getByRole("button", { name: "Start program" })).toBeEnabled();
    await day.getByRole("button", { name: "Edit Lateral raise" }).click();
    await day.getByRole("button", { name: "Remove exercise" }).click();
    await day.getByRole("button", { name: "Edit Ring dips" }).click();
    await day.getByRole("button", { name: "Remove exercise" }).click();
    await expect(day.getByText("Superset", { exact: true })).toHaveCount(1);
    await day.locator("summary").click();
  });
}
