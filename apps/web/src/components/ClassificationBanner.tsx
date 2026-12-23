import { classificationLabel, classificationTone } from "@/lib/access";
import { cn } from "@/lib/utils";

/** The classification across the top, as on any classified display: the highest of what's on screen. */
export function ClassificationBanner({ level, className }: { level: string | undefined; className?: string }) {
  return (
    <div
      data-testid="classification"
      className={cn("py-0.5 text-center text-[11px] font-bold tracking-[0.2em]", classificationTone(level), className)}
    >
      {classificationLabel(level)}
    </div>
  );
}
