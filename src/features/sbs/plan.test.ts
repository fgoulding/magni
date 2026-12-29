import Ajv from "ajv";
import { describe, expect, it } from "vitest";
import { parseProgramFile, exportProgramFile } from "@/features/program-files/file";
import schema from "@/features/program-files/program-file.schema.json";
import { buildSbsProgram, defaultAccessories, sbsWeek, type SbsSetup } from "./plan";

const setup: SbsSetup = { unit: "kg", rounding: 2.5, startDate: "2026-12-28", weekdays: [1, 3, 5], block: 1,
  maxes: { squat: 180, bench: 100, deadlift: 200 }, loads: { row: 32 } };

describe("SBS Short", () => {
  it.each([1, 2, 3] as const)("generates seven complete, importable weeks for block %i", block => {
    const doc = buildSbsProgram({ ...setup, block });
    expect(doc.weeks).toHaveLength(7);
    for (const [index, week] of doc.weeks.entries()) {
      expect(week.days).toHaveLength(3);
      expect(week.deload).toBe(index === 6);
      for (const [dayIndex, day] of week.days.entries()) {
        expect(day.exercises.map(e => e.sets.length)).toEqual([5,3,3,3]);
        expect(day.exercises.map(e => e.supersetGroup)).toEqual(["","","A","A"]);
        const [main] = day.exercises;
        expect(main.rule?.condition.type).toBe("sbs_reps");
        expect(main.sets.filter(set => set.role === "amrap")).toHaveLength(index === 6 ? 0 : 1);
        expect(main.sets[4].load).toBe(index === 6 ? 60 : sbsWeek(block, index + 1).percent);
        expect(main.progressionKey).toBe(doc.weeks[0].days[dayIndex].exercises[0].progressionKey);
      }
    }
    expect(doc.weeks[0].days[0].exercises[3]).toMatchObject({ baseLoad: 32, rule: { condition: { type: "carry_load" } } });
    expect(doc.weeks[0].days[1].exercises[3].rule).toBeNull();
    const file = exportProgramFile(doc);
    const validate = new Ajv().compile(schema);
    expect(validate(file), JSON.stringify(validate.errors)).toBe(true);
    expect(parseProgramFile(file).document).toEqual(doc);
  });

  it("uses the 21-week waves, omitting deload rep-outs", () => {
    expect(([1,2,3] as const).map(block => Array.from({ length: 7 }, (_, i) => {
      const w = sbsWeek(block, i+1);
      return [w.percent, w.reps, w.target];
    }))).toEqual([
      [[70,5,10],[75,4,8],[80,3,6],[72.5,5,9],[77.5,4,7],[82.5,3,5],[60,7,null]],
      [[75,4,8],[80,3,6],[85,2,4],[77.5,4,7],[82.5,3,5],[87.5,2,3],[60,7,null]],
      [[80,3,6],[85,2,4],[90,1,2],[85,2,4],[90,1,2],[95,1,1],[60,7,null]],
    ]);
  });

  it("keeps custom group order across weeks and rejects incomplete setup", () => {
    const accessories = defaultAccessories();
    const [a, b, c] = accessories.squat.flat();
    accessories.squat = [[c, b], [a]];
    const program = buildSbsProgram({ ...setup, accessories });
    expect(program.weeks[5].days[0].exercises.map(e => e.supersetGroup)).toEqual(["","A","A",""]);
    expect(() => buildSbsProgram({ ...setup, maxes: {} })).toThrow(/max/i);
    expect(() => buildSbsProgram({ ...setup, weekdays: [1,1,5] })).toThrow(/day/i);
    accessories.squat = [[a,b,c]];
    expect(() => buildSbsProgram({ ...setup, accessories })).toThrow(/pair/i);
  });
});
