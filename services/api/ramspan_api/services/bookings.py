"""Calls with RamSpan: open slots and a client's bookings.

One calendar: one call per slot. Open hours are weekly windows in a time zone; a slot is open when it lies in a
window, overlaps no time off and no booked call, starts after the minimum notice and before the horizon. Windows
are read in their time zone with zoneinfo, so a call at 09:00 stays at 09:00 local time across a daylight saving
change, and every slot is answered in UTC.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, BeforeValidator, StringConstraints, field_validator
from sqlalchemy import Connection, and_, case, func, select, update
from sqlalchemy.exc import IntegrityError

from ..store.db import advisory_lock, new_id, now, tx
from ..store.schema import booking_blocks, booking_settings, bookings, profile_requests
from .clients import Client, iso
from .context import AppContext, ServiceError

# One lock for every write to the calendar, by a client or by RamSpan: the overlap check and the write that
# follows it happen while no other booking can land. The one-call-per-slot index also guards calls that start
# at the same instant; the lock covers calls of any start and length.
CALENDAR_LOCK = "ramspan_booking_calendar"
CHANGE_UNTIL = timedelta(hours=1)  # a call can be cancelled or moved until an hour before it starts
MAX_UPCOMING = 2
MAX_DAYS = 60


@dataclass(frozen=True)
class Calendar:
    timezone: str = "UTC"
    slot_minutes: int = 30
    min_notice_hours: int = 12
    horizon_days: int = 21
    windows: tuple[dict, ...] = ()
    meeting_link: str | None = None


def _clock(value: str, day: date, tz: ZoneInfo) -> datetime:
    """'HH:MM' on a day in a time zone, as a UTC instant; '24:00' is the next midnight."""
    hours, minutes = (int(x) for x in value.split(":"))
    if hours == 24 and minutes == 0:
        day, hours = day + timedelta(days=1), 0
    return datetime.combine(day, time(hours, minutes), tzinfo=tz).astimezone(UTC)


def _overlaps(start: datetime, end: datetime, busy: list[tuple[datetime, datetime]]) -> bool:
    return any(s < end and start < e for s, e in busy)


def open_slots(
    cal: Calendar,
    start: datetime,
    end: datetime,
    at: datetime,
    busy: list[tuple[datetime, datetime]] = (),
) -> list[tuple[datetime, datetime]]:
    """Open slots starting in [start, end): inside a window, at least min_notice_hours after ``at``, before
    ``at`` + horizon_days, and clear of every busy interval (time off and booked calls)."""
    tz = ZoneInfo(cal.timezone)
    step = timedelta(minutes=cal.slot_minutes)
    earliest = max(start, at + timedelta(hours=cal.min_notice_hours))
    latest = min(end, at + timedelta(days=cal.horizon_days))
    if earliest >= latest or step <= timedelta(0):
        return []
    by_weekday: dict[int, list[dict]] = {}
    for w in cal.windows:
        by_weekday.setdefault(int(w["weekday"]), []).append(w)
    found: set[tuple[datetime, datetime]] = set()
    day = earliest.astimezone(tz).date() - timedelta(days=1)
    last = latest.astimezone(tz).date() + timedelta(days=1)
    while day <= last:
        for w in by_weekday.get(day.weekday(), []):
            s, window_end = _clock(w["start"], day, tz), _clock(w["end"], day, tz)
            while s + step <= window_end:
                if earliest <= s < latest and not _overlaps(s, s + step, busy):
                    found.add((s, s + step))
                s += step
        day += timedelta(days=1)
    return sorted(found)


def calendar(conn: Connection) -> Calendar:
    row = conn.execute(select(booking_settings).where(booking_settings.c.id == 1)).first()
    if row is None:
        return Calendar()
    return Calendar(
        timezone=row.timezone,
        slot_minutes=row.slot_minutes,
        min_notice_hours=row.min_notice_hours,
        horizon_days=row.horizon_days,
        windows=tuple(row.windows or ()),
        meeting_link=row.meeting_link,
    )


def busy_between(conn: Connection, start: datetime, end: datetime, skip: str | None = None) -> list:
    """Time off and booked calls that overlap [start, end); ``skip`` leaves out one booking (the one being moved)."""
    blocks = conn.execute(
        select(booking_blocks.c.starts_at, booking_blocks.c.ends_at).where(
            booking_blocks.c.starts_at < end, booking_blocks.c.ends_at > start
        )
    ).all()
    q = select(bookings.c.starts_at, bookings.c.ends_at).where(
        bookings.c.status == "booked", bookings.c.starts_at < end, bookings.c.ends_at > start
    )
    if skip:
        q = q.where(bookings.c.id != skip)
    return [(r.starts_at, r.ends_at) for r in blocks] + [
        (r.starts_at, r.ends_at) for r in conn.execute(q).all()
    ]


def slots(ctx: AppContext, start_day: date | None, days: int | None) -> dict:
    """Open slots from ``start_day`` (a UTC date, today by default) for ``days`` days (the whole horizon by
    default)."""
    at = now()
    with tx(ctx.engine) as conn:
        cal = calendar(conn)
        first = datetime.combine(start_day or at.date(), time(0), tzinfo=UTC)
        span = days if days is not None else min(MAX_DAYS, cal.horizon_days + 1)
        if first > at + timedelta(days=cal.horizon_days + 1):
            found = []  # past the horizon
        else:
            end = first + timedelta(days=span)
            found = open_slots(cal, first, end, at, busy_between(conn, first, end))
    return {
        "settings": {
            "timezone": cal.timezone,
            "slot_minutes": cal.slot_minutes,
            "min_notice_hours": cal.min_notice_hours,
            "horizon_days": cal.horizon_days,
        },
        "slots": [{"starts_at": iso(s), "ends_at": iso(e)} for s, e in found],
    }


def _slot_at(conn: Connection, cal: Calendar, starts_at: datetime, at: datetime, skip: str | None = None):
    if at < starts_at < at + timedelta(days=cal.horizon_days + 1):
        start, end = starts_at - timedelta(days=1), starts_at + timedelta(days=1)
        for s, e in open_slots(cal, start, end, at, busy_between(conn, start, end, skip)):
            if s == starts_at:
                return s, e
    raise ServiceError(
        "slot_unavailable", "That time is taken or outside the open hours. Please choose another slot.", 409
    )


# --- a client's calls ----------------------------------------------------------------------------------------


def _blank_to_none(v):
    return (v.strip() or None) if isinstance(v, str) else v


def _optional_text(max_length: int):
    return Annotated[
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=max_length, pattern=r"^[^\x00]*$")]
        | None,
        BeforeValidator(_blank_to_none),
    ]


class _StartsAt(BaseModel):
    starts_at: datetime

    @field_validator("starts_at")
    @classmethod
    def _with_zone(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            raise ValueError("give the time with its offset, e.g. 2026-12-14T15:00:00Z")
        try:
            return v.astimezone(UTC)
        except OverflowError as e:
            raise ValueError("give a time within the booking horizon") from e


class BookingIn(_StartsAt):
    topic: _optional_text(300) = None
    request_id: _optional_text(40) = None
    client_timezone: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]

    @field_validator("client_timezone")
    @classmethod
    def _known_zone(cls, v: str) -> str:
        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError) as e:
            raise ValueError("use an IANA time zone, e.g. Europe/Berlin") from e
        return v


class RescheduleIn(_StartsAt):
    pass


class CancelIn(BaseModel):
    reason: _optional_text(500) = None


def can_change(b, at: datetime) -> bool:
    return b.status == "booked" and b.starts_at - CHANGE_UNTIL >= at


def booking_view(b, at: datetime) -> dict:
    return {
        "id": b.id,
        "starts_at": iso(b.starts_at),
        "ends_at": iso(b.ends_at),
        "status": b.status,
        "topic": b.topic,
        "request_id": b.request_id,
        "meeting_link": b.meeting_link or None,
        "host_name": b.host_name or None,
        "created_at": iso(b.created_at),
        "updated_at": iso(b.updated_at),
        "client_timezone": b.client_timezone,
        "cancelled_by": b.cancelled_by,
        "can_change": can_change(b, at),
    }


def _booking_row(conn: Connection, client: Client, booking_id: str, lock: bool = False):
    q = select(bookings).where(bookings.c.id == booking_id, bookings.c.account_id == client.id)
    row = conn.execute(q.with_for_update() if lock else q).first()
    if row is None:
        raise ServiceError("not_found", "That call was not found in your account.", 404)
    return row


def list_bookings(ctx: AppContext, client: Client) -> dict:
    """Upcoming calls first, soonest first; then the others, latest first."""
    at = now()
    upcoming = and_(bookings.c.status == "booked", bookings.c.ends_at > at)
    with tx(ctx.engine) as conn:
        rows = conn.execute(
            select(bookings)
            .where(bookings.c.account_id == client.id)
            .order_by(
                case((upcoming, 0), else_=1),
                case((upcoming, func.extract("epoch", bookings.c.starts_at)), else_=None),
                bookings.c.starts_at.desc(),
            )
        ).all()
    return {"bookings": [booking_view(b, at) for b in rows]}


def _taken() -> ServiceError:
    return ServiceError(
        "slot_unavailable", "Someone booked that time a moment ago. Please choose another slot.", 409
    )


def create_booking(ctx: AppContext, client: Client, body: BookingIn) -> dict:
    at = now()
    try:
        with tx(ctx.engine) as conn:
            advisory_lock(conn, CALENDAR_LOCK)
            if body.request_id is not None:
                owned = conn.execute(
                    select(profile_requests.c.id).where(
                        profile_requests.c.id == body.request_id, profile_requests.c.account_id == client.id
                    )
                ).first()
                if owned is None:
                    raise ServiceError("not_found", "That request was not found in your account.", 404)
            upcoming = conn.execute(
                select(func.count()).where(
                    bookings.c.account_id == client.id,
                    bookings.c.status == "booked",
                    bookings.c.starts_at > at,
                )
            ).scalar()
            if upcoming >= MAX_UPCOMING:
                raise ServiceError(
                    "too_many_bookings",
                    f"You have {MAX_UPCOMING} calls coming up, the most at one time. Cancel one to book another.",
                    409,
                )
            cal = calendar(conn)
            start, end = _slot_at(conn, cal, body.starts_at, at)
            booking_id = new_id("bk")
            conn.execute(
                bookings.insert().values(
                    id=booking_id,
                    account_id=client.id,
                    request_id=body.request_id,
                    starts_at=start,
                    ends_at=end,
                    status="booked",
                    topic=body.topic,
                    client_timezone=body.client_timezone,
                    meeting_link=cal.meeting_link,
                    created_at=at,
                    updated_at=at,
                )
            )
    except IntegrityError as e:  # the one-call-per-slot index: a second booking of the same slot
        raise _taken() from e
    with tx(ctx.engine) as conn:
        return {"booking": booking_view(_booking_row(conn, client, booking_id), at)}


def _changeable(b, at: datetime) -> None:
    if b.status != "booked":
        raise ServiceError("not_editable", "This call is closed, so it stays as it is.", 409)
    if not can_change(b, at):
        raise ServiceError(
            "not_editable",
            "Calls can be changed until an hour before they start. Please join at the booked time.",
            409,
        )


def cancel_booking(ctx: AppContext, client: Client, booking_id: str, body: CancelIn) -> dict:
    at = now()
    with tx(ctx.engine) as conn:
        b = _booking_row(conn, client, booking_id, lock=True)
        _changeable(b, at)
        conn.execute(
            update(bookings)
            .where(bookings.c.id == b.id)
            .values(
                status="cancelled",
                cancelled_by="client",
                cancel_reason=body.reason,
                cancelled_at=at,
                updated_at=at,
            )
        )
        return {"booking": booking_view(_booking_row(conn, client, b.id), at)}


def reschedule_booking(ctx: AppContext, client: Client, booking_id: str, body: RescheduleIn) -> dict:
    """Move a call to another open slot; it keeps its id, topic and link. ``moved_from`` is the earlier start, when
    the time changed."""
    at = now()
    moved_from = None
    try:
        with tx(ctx.engine) as conn:
            advisory_lock(conn, CALENDAR_LOCK)
            b = _booking_row(conn, client, booking_id, lock=True)
            _changeable(b, at)
            if body.starts_at != b.starts_at:
                start, end = _slot_at(conn, calendar(conn), body.starts_at, at, skip=b.id)
                conn.execute(
                    update(bookings)
                    .where(bookings.c.id == b.id)
                    .values(starts_at=start, ends_at=end, updated_at=at)
                )
                moved_from = b.starts_at
    except IntegrityError as e:
        raise _taken() from e
    with tx(ctx.engine) as conn:
        out = {"booking": booking_view(_booking_row(conn, client, booking_id), at)}
    if moved_from is not None:
        out["moved_from"] = iso(moved_from)
    return out
