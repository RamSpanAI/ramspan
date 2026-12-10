import type { ReactNode } from "react";

/** Sign-up, sign-in and invite pages: the form on one side, a calm panel with context on the other. */
export function AuthLayout({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="grid lg:min-h-[calc(100dvh-64px)] lg:grid-cols-[minmax(0,1fr)_minmax(440px,0.92fr)]">
      <div className="flex justify-center px-5 pb-16 pt-10 sm:px-8 sm:pt-16 lg:items-center lg:py-16">
        <div className="rise w-full max-w-[440px]">{children}</div>
      </div>
      {aside && (
        <aside className="relative overflow-hidden border-t border-line bg-surface lg:border-l lg:border-t-0">
          <div aria-hidden className="grid-paper pointer-events-none absolute inset-0" />
          <div aria-hidden className="glow pointer-events-none absolute -right-48 -top-48 h-[620px] w-[620px]" />
          <div className="relative mx-auto flex h-full max-w-[520px] flex-col justify-center px-5 py-14 sm:px-10 lg:py-16">
            {aside}
          </div>
        </aside>
      )}
    </div>
  );
}

export function AuthHeading({ eyebrow, title, lede }: { eyebrow: string; title: ReactNode; lede?: ReactNode }) {
  return (
    <div>
      <p className="eyebrow">{eyebrow}</p>
      <h1 className="font-display text-balance mt-3 text-[34px] leading-[1.08] text-text sm:text-[40px]">{title}</h1>
      {lede && <p className="mt-3 text-[15.5px] leading-relaxed text-muted">{lede}</p>}
    </div>
  );
}

/** Three short numbered lines for the side panel. */
export function NextSteps({ title, steps }: { title: string; steps: [string, string][] }) {
  return (
    <div>
      <p className="eyebrow">{title}</p>
      <ol className="mt-5 space-y-5">
        {steps.map(([head, body], i) => (
          <li key={head} className="flex gap-4">
            <span className="num flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line-strong bg-bg font-mono text-[12px] text-accent-ink">
              {i + 1}
            </span>
            <div className="min-w-0 pt-0.5">
              <p className="text-[15px] font-semibold text-text">{head}</p>
              <p className="mt-0.5 text-[14px] leading-relaxed text-muted">{body}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
