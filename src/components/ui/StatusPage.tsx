import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

const toneClasses = {
  primary: "text-primary",
  warning: "text-warning",
  destructive: "text-destructive",
};

export default function StatusPage({
  code,
  title,
  description,
  icon: Icon,
  tone = "primary",
  children,
}: {
  code: string;
  title: string;
  description: string;
  icon: LucideIcon;
  tone?: keyof typeof toneClasses;
  children: ReactNode;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-5 py-12">
      <section
        aria-labelledby="status-page-title"
        className="w-full max-w-xl text-center"
      >
        <div className="mx-auto grid size-14 place-items-center rounded-2xl border border-border bg-card">
          <Icon aria-hidden="true" className={`size-6 ${toneClasses[tone]}`} />
        </div>
        <p
          aria-label={`Error ${code}`}
          className={`mt-7 font-mono text-5xl font-semibold tracking-tight ${toneClasses[tone]}`}
        >
          {code}
        </p>
        <h1
          id="status-page-title"
          className="mt-4 text-2xl font-semibold tracking-tight text-foreground"
        >
          {title}
        </h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-muted-foreground">
          {description}
        </p>
        <div aria-hidden="true" className="mx-auto mt-7 h-px w-16 bg-border" />
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          {children}
        </div>
      </section>
    </main>
  );
}
