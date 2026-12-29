import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { SbsProgramSetup } from "@/components/SbsProgramSetup";
import { getSbsSetup } from "@/features/sbs/setup";
import { requireUser } from "@/lib/auth";

export default async function SbsPage() {
  let user;
  try {
    user = await requireUser();
  } catch {
    redirect("/login");
  }

  const setup = getSbsSetup(user.id);
  return (
    <div className="safe-x mx-auto flex w-full max-w-xl min-w-0 flex-col gap-2 pt-2 pb-4">
      <Link href="/programs" className="touch-target inline-flex items-center gap-2 self-start text-sm font-semibold text-muted">
        <ArrowLeft size={18} aria-hidden="true" />Back to programs
      </Link>
      <SbsProgramSetup key={user.id} userId={user.id} setup={setup} />
    </div>
  );
}
