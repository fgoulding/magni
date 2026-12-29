import { NextResponse } from "next/server";
import { numberParam } from "@/lib/api";
import { readWorkoutBody, workoutApi } from "@/features/workouts/api";
import { adjustLoad, getLoadAdjustment, type LoadAdjustment } from "@/features/workouts/adjust-load";

type Context = { params: Promise<{ sessionId: string }> };

export async function GET(request: Request, context: Context) {
  return workoutApi(request, false, async (userId) => {
    const setId = numberParam(new URL(request.url).searchParams.get("setId") ?? "");
    return NextResponse.json(getLoadAdjustment(userId, numberParam((await context.params).sessionId), setId));
  });
}

export async function PUT(request: Request, context: Context) {
  return workoutApi(request, true, async (userId) => {
    const body = await readWorkoutBody<LoadAdjustment>(request);
    return NextResponse.json(adjustLoad(userId, numberParam((await context.params).sessionId), body));
  });
}
