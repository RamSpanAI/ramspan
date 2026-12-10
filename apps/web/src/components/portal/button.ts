import clsx from "clsx";

/** The site's button look, for links and buttons alike (the same classes as the shared Button). */
export function btn({
  variant = "secondary",
  size = "md",
  block,
  className,
}: {
  variant?: "primary" | "secondary" | "quiet" | "danger" | "ghost-band";
  size?: "sm" | "md" | "lg";
  block?: boolean;
  className?: string;
} = {}): string {
  const base =
    "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-sm)] border font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-150 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 disabled:active:translate-y-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-50";
  const variants = {
    primary:
      "border-accent bg-accent text-on-accent shadow-[inset_0_1px_0_rgb(255_255_255/0.18),0_6px_18px_-8px_var(--accent)] hover:bg-accent-strong hover:border-accent-strong",
    secondary: "border-line-strong bg-surface text-text hover:border-text/40 hover:bg-surface-2",
    quiet: "border-transparent bg-transparent text-muted hover:bg-surface-2 hover:text-text",
    danger: "border-danger/50 bg-danger-quiet text-danger hover:border-danger hover:bg-danger hover:text-surface",
    "ghost-band": "border-on-band/25 bg-transparent text-on-band hover:bg-on-band/10",
  }[variant];
  const sizes = { sm: "h-8 px-3 text-[13px]", md: "h-10 px-4 text-[14px]", lg: "h-12 px-6 text-[15px]" }[size];
  return clsx(base, variants, sizes, block && "w-full", className);
}
