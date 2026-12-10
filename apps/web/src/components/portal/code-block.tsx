"use client";

import { CheckIcon, CopyIcon } from "@/components/portal/icons";
import clsx from "clsx";
import { useState } from "react";

export function CopyButton({ value, label = "Copy", className }: { value: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1800);
        } catch {
          setDone(false);
        }
      }}
      className={clsx(
        "inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[12.5px] font-medium transition-colors",
        className ?? "text-muted hover:bg-surface-2 hover:text-text",
      )}
    >
      {done ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
      <span aria-live="polite">{done ? "Copied" : label}</span>
    </button>
  );
}

/** A code sample with a title bar and a copy button. Long lines scroll inside the block. */
export function CodeBlock({ title, code, language }: { title: string; code: string; language?: string }) {
  return (
    <figure className="min-w-0 overflow-hidden rounded-[var(--radius-sm)] border border-line bg-band">
      <figcaption className="flex items-center justify-between gap-3 border-b border-on-band/10 py-1 pl-4 pr-1.5">
        <span className="font-mono text-[11.5px] tracking-[0.04em] text-on-band/70">
          {title}
          {language && <span className="ml-2 text-on-band/40">{language}</span>}
        </span>
        <CopyButton
          value={code}
          label={`Copy`}
          className="text-on-band/70 hover:bg-on-band/10 hover:text-on-band"
        />
      </figcaption>
      <pre className="table-scroll overflow-x-auto px-4 py-3.5 font-mono text-[12.5px] leading-[1.7] text-on-band">
        <code>{code}</code>
      </pre>
    </figure>
  );
}
