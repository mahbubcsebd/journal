import { T } from "@/components/i18n/t";
import { FadeIn } from "@/components/motion/fade-in";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <FadeIn className="mb-4 flex flex-wrap items-end justify-between gap-3 sm:mb-6 sm:gap-4 print:hidden">
      <div className="grid min-w-0 gap-1">
        <h1 className="text-[22px] font-semibold tracking-tight sm:text-2xl">
          <T>{title}</T>
        </h1>
        {description && (
          <p className="text-[13px] text-muted-foreground sm:text-sm">
            <T>{description}</T>
          </p>
        )}
      </div>
      {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </FadeIn>
  );
}
