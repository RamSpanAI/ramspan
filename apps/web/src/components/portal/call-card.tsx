"use client";

import { btn } from "@/components/portal/button";
import { ConfirmDialog } from "@/components/portal/dialog";
import { VideoIcon } from "@/components/portal/icons";
import { AddToCalendar, CalendarUpdateHint } from "@/components/portal/add-to-calendar";
import { CallWhen, DateTile } from "@/components/portal/time";
import type { Booking, FormState } from "@/lib/portal-types";
import clsx from "clsx";
import Link from "next/link";

/** One upcoming call with everything a client can do with it. */
export function UpcomingCall({
  call,
  cancel,
  changeable,
  requestTitle,
  layout = "card",
}: {
  call: Booking;
  cancel: (state: FormState, form: FormData) => Promise<FormState>;
  changeable: boolean;
  requestTitle?: string | null;
  layout?: "card" | "row";
}) {
  // in a row the notes line up with the text, past the date tile
  const note = clsx("mt-3 text-[12.5px] text-faint", layout === "row" && "sm:ml-[76px]");
  return (
    <div>
      <div className={layout === "row" ? "flex flex-col gap-5 sm:flex-row sm:items-start" : ""}>
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <DateTile at={call.starts_at} />
          <div className="min-w-0 pt-0.5">
            <CallWhen start={call.starts_at} end={call.ends_at} variant="stack" />
            {call.topic && <p className="mt-2 text-[14px] leading-snug text-text">{call.topic}</p>}
            <p className="mt-1 text-[13px] text-muted">
              {call.host_name ? <>With {call.host_name} from RamSpan</> : <>With the RamSpan team</>}
            </p>
            {requestTitle && call.request_id && (
              <Link
                href={`/portal/requests/${call.request_id}`}
                title={requestTitle}
                className="mt-2 flex max-w-full items-center gap-1.5 rounded-[8px] bg-surface-2 px-2.5 py-1.5 text-[12.5px] text-muted transition-colors hover:text-text"
              >
                <span className="shrink-0 text-faint">Request</span>
                <span className="truncate text-text">{requestTitle}</span>
              </Link>
            )}
          </div>
        </div>
        <div
          className={
            layout === "row"
              ? "flex flex-wrap items-center gap-2 sm:max-w-[300px] sm:justify-end"
              : "mt-5 flex flex-wrap items-center gap-2"
          }
        >
          {call.meeting_link ? (
            <a
              href={call.meeting_link}
              target="_blank"
              rel="noreferrer"
              className={btn({ variant: "primary", size: "sm" })}
            >
              <VideoIcon size={15} />
              Join call
            </a>
          ) : null}
          <AddToCalendar call={call} requestTitle={requestTitle} align={layout === "row" ? "end" : "start"} />
          {changeable && (
            // the two changes wrap together, so neither sits alone on a line
            <span className="flex items-center gap-1">
              <Link href={`/portal/calls/book?reschedule=${call.id}`} className={btn({ variant: "quiet", size: "sm" })}>
                Reschedule
              </Link>
              <ConfirmDialog
                trigger="Cancel"
                triggerClass={btn({ variant: "quiet", size: "sm" })}
                title="Cancel this call?"
                body={
                  <>
                    <CallWhen start={call.starts_at} end={call.ends_at} />. The time goes back on the calendar, and you
                    can book another whenever it suits you.
                  </>
                }
                confirm="Cancel call"
                pending="Cancelling…"
                cancel="Keep the call"
                action={cancel}
                reasonLabel="Anything we should know?"
                reasonPlaceholder="A short note for the team"
              />
            </span>
          )}
        </div>
      </div>
      <CalendarUpdateHint call={call} className={clsx("mt-4", layout === "row" && "sm:ml-[76px]")} />
      {!call.meeting_link && <p className={note}>The join link appears here before the call.</p>}
      {!changeable && <p className={note}>Changes close one hour before the call.</p>}
    </div>
  );
}
