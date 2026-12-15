"use client";

import { CloseIcon } from "@/components/portal/icons";
import clsx from "clsx";
import Image from "next/image";
import { useId, useRef, useState } from "react";

const SRC = "/videos/ramspan-client-walkthrough";
const LENGTH = "2:46";
const STEPS = ["Sign up", "Your setup", "Live results", "Book a call"];

/**
 * The client portal walkthrough as a card the size of the hero's proof card. The card shows a still; pressing
 * play opens the video large in a native dialog (Escape or the backdrop closes it), so its captions stay
 * readable. Nothing downloads until play.
 */
export function WalkthroughCard({ className }: { className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);

  return (
    <>
      <div
        className={clsx("overflow-hidden rounded-[20px] border border-line bg-surface/90 backdrop-blur", className)}
        style={{ boxShadow: "var(--shadow-lift)" }}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
          <div className="min-w-0">
            <p className="eyebrow">Walkthrough</p>
            <p className="mt-1.5 text-[15px] font-semibold leading-snug tracking-[-0.01em] text-text">
              The client portal, start to finish
            </p>
          </div>
          <span className="num inline-flex shrink-0 items-center rounded-full border border-line bg-bg px-2.5 py-1 font-mono text-[12px] text-muted">
            {LENGTH}
          </span>
        </div>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`Play the walkthrough (${LENGTH})`}
          onClick={() => {
            setOpen(true);
            dialog.current?.showModal();
          }}
          className="group relative block w-full cursor-pointer focus-visible:outline-none"
        >
          {/* A light and a dark still; the stylesheet shows the one that matches the theme. */}
          {(["", "-dark"] as const).map((v) => (
            <Image
              key={v || "light"}
              src={`${SRC}-card${v}.jpg`}
              alt=""
              width={1280}
              height={800}
              priority
              sizes="(min-width: 1024px) 520px, 100vw"
              className={clsx("aspect-[8/5] w-full object-cover", v ? "only-dark" : "only-light")}
            />
          ))}
          <span
            aria-hidden
            className="absolute inset-0 transition-colors group-hover:bg-black/[0.03] group-focus-visible:bg-black/[0.05]"
          />
          <span
            aria-hidden
            className="absolute left-1/2 top-[76%] flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-accent text-white transition-transform duration-200 group-hover:scale-105 group-focus-visible:scale-105 group-focus-visible:ring-4 group-focus-visible:ring-accent/30"
            style={{ boxShadow: "0 10px 30px rgba(194, 65, 12, 0.35)" }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" className="ml-1">
              <path d="M7 4.5v15a1 1 0 0 0 1.52.85l12-7.5a1 1 0 0 0 0-1.7l-12-7.5A1 1 0 0 0 7 4.5Z" />
            </svg>
          </span>
        </button>
        <ol className="grid grid-cols-2 border-t border-line sm:grid-cols-4">
          {STEPS.map((s, i) => (
            <li
              key={s}
              className={clsx(
                "px-5 py-3.5",
                i % 2 === 0 && "border-r border-line",
                i < 2 && "border-b border-line sm:border-b-0",
                i === 1 && "sm:border-r",
              )}
            >
              <span className="eyebrow text-[10px]">0{i + 1}</span>
              <span className="mt-1 block text-[13.5px] text-text">{s}</span>
            </li>
          ))}
        </ol>
      </div>

      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-w-none overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface p-0 text-text"
        style={{ boxShadow: "var(--shadow-lift)", width: "min(1200px, calc(100vw - 2rem), calc((100vh - 8rem) * 1.6))" }}
      >
        <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-3">
          <p id={titleId} className="text-[14.5px] font-semibold tracking-[-0.01em] text-text">
            The client portal, start to finish <span className="num ml-1 font-mono text-[12.5px] font-normal text-muted">{LENGTH}</span>
          </p>
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            aria-label="Close"
            className="-mr-2 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-text"
          >
            <CloseIcon size={17} />
          </button>
        </div>
        {open && (
          <video
            className="block aspect-[8/5] w-full bg-bg"
            controls
            autoPlay
            playsInline
            poster={`${SRC}.jpg`}
            aria-label="Client portal walkthrough: create an account, describe a setup, see live results and savings, book a call and follow progress"
          >
            <source src={`${SRC}.mp4`} type="video/mp4" />
            <source src={`${SRC}.webm`} type="video/webm" />
          </video>
        )}
      </dialog>
    </>
  );
}
