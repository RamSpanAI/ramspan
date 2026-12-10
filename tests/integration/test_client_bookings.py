"""Calls through the client door: open slots, booking, the limit of upcoming calls, one call per slot even when
two clients click at once, cancelling and moving a call until an hour before it starts."""

from __future__ import annotations

import threading
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from ramspan_api.services import bookings as bookings_svc
from ramspan_api.store.db import new_id, now, tx
from ramspan_api.store.schema import booking_blocks, bookings
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from .client_helpers import CLIENT, MEETING_LINK, SETUP, account_id, err, open_calendar, sign_up

pytestmark = pytest.mark.db


def parse(s: str) -> datetime:
    return datetime.fromisoformat(s)


def open_starts(portal, **params) -> list[str]:
    r = portal.get("/v1/client/booking", params=params)
    assert r.status_code == 200, r.text
    return [s["starts_at"] for s in r.json()["slots"]]


def book(portal, headers, starts_at, **fields):
    body = {"starts_at": starts_at, "client_timezone": "Europe/Berlin"} | fields
    return portal.post("/v1/client/bookings", json=body, headers=headers)


def booked(portal, headers, starts_at, **fields) -> dict:
    r = book(portal, headers, starts_at, **fields)
    assert r.status_code == 201, r.text
    return r.json()["booking"]


def place_call(ctx, email, starts_at, status="booked") -> str:
    """A call already in the calendar, e.g. one about to start or one in the past."""
    bid = new_id("bk")
    with tx(ctx.engine) as conn:
        conn.execute(
            bookings.insert().values(
                id=bid,
                account_id=account_id(ctx, email),
                starts_at=starts_at,
                ends_at=starts_at + timedelta(minutes=30),
                status=status,
            )
        )
    return bid


def half_hour_after(dt: datetime) -> datetime:
    dt = dt.replace(second=0, microsecond=0)
    return dt + timedelta(minutes=30 - dt.minute % 30)


# --- open slots ----------------------------------------------------------------------------------------------


def test_open_slots_follow_notice_and_horizon(portal):
    r = portal.get("/v1/client/booking")  # no session needed
    body = r.json()
    assert body["settings"] == {
        "timezone": "UTC",
        "slot_minutes": 30,
        "min_notice_hours": 12,
        "horizon_days": 21,
    }
    slots = [(parse(s["starts_at"]), parse(s["ends_at"])) for s in body["slots"]]
    at = now()
    assert slots and all(e - s == timedelta(minutes=30) for s, e in slots)
    assert all(s.minute in (0, 30) and s.second == 0 and s.tzinfo == UTC for s, _ in slots)
    assert slots[0][0] >= at + timedelta(hours=12) - timedelta(seconds=5)
    assert slots[0][0] < at + timedelta(hours=12, minutes=31)
    assert slots[-1][0] < at + timedelta(days=21)
    assert slots[-1][0] > at + timedelta(days=21) - timedelta(minutes=31)
    assert body["slots"][0]["starts_at"].endswith("Z")


def test_from_and_days_choose_the_dates(portal):
    day = (now() + timedelta(days=3)).date()
    starts = open_starts(portal, **{"from": day.isoformat(), "days": 2})
    assert len(starts) == 96 and starts[0] == f"{day.isoformat()}T00:00:00Z"
    assert {parse(s).date() for s in starts} == {day, day + timedelta(days=1)}


@pytest.mark.parametrize("params", [{"days": 0}, {"days": 61}, {"from": "2026-13-01"}, {"days": "two"}])
def test_the_range_is_checked(portal, params):
    err(portal.get("/v1/client/booking", params=params), 422, "invalid_input")


@pytest.mark.parametrize("day", ["0001-01-01", "9999-12-31"])
def test_far_dates_have_no_slots(portal, day):
    assert open_starts(portal, **{"from": day, "days": 60}) == []


@pytest.mark.parametrize("starts_at", ["9999-12-31T23:30:00Z", "0001-01-01T00:00:00+01:00"])
def test_far_times_are_refused(portal, starts_at):
    headers, _ = sign_up(portal)
    r = book(portal, headers, starts_at)
    assert r.status_code in (409, 422) and r.json()["error"]["code"] in ("slot_unavailable", "invalid_input")


def test_busy_time_closes_its_slots(portal, portal_ctx):
    day = (now() + timedelta(days=4)).date()
    start = datetime.combine(day, datetime.min.time(), tzinfo=UTC)
    with tx(portal_ctx.engine) as conn:
        conn.execute(
            booking_blocks.insert().values(
                starts_at=start + timedelta(hours=9), ends_at=start + timedelta(hours=17)
            )
        )
    starts = {parse(s) for s in open_starts(portal, **{"from": day.isoformat(), "days": 1})}
    assert len(starts) == 48 - 16
    assert not any(start + timedelta(hours=9) <= s < start + timedelta(hours=17) for s in starts)


def test_open_hours_are_read_in_the_calendars_time_zone(portal, portal_ctx):
    weekdays = [{"weekday": d, "start": "09:00", "end": "17:00"} for d in range(5)]
    open_calendar(portal_ctx, timezone="America/New_York", windows=weekdays)
    ny = ZoneInfo("America/New_York")
    local = [parse(s).astimezone(ny) for s in open_starts(portal)]
    assert local and all(t.weekday() < 5 and 9 <= t.hour < 17 for t in local)
    assert {t.minute for t in local} == {0, 30}


# --- booking -------------------------------------------------------------------------------------------------


def test_book_a_call(portal, portal_ctx):
    headers, _ = sign_up(portal)
    req = portal.post("/v1/client/requests", json={"setup": SETUP}, headers=headers).json()["request"]
    slot = open_starts(portal)[5]
    b = booked(portal, headers, slot, topic="  Our traffic and latency targets ", request_id=req["id"])
    assert b["id"].startswith("bk_")
    assert b["updated_at"] == b["created_at"]
    assert b | {"id": None, "created_at": None, "updated_at": None} == {
        "id": None,
        "starts_at": slot,
        "ends_at": (parse(slot) + timedelta(minutes=30)).isoformat().replace("+00:00", "Z"),
        "status": "booked",
        "topic": "Our traffic and latency targets",
        "request_id": req["id"],
        "meeting_link": MEETING_LINK,
        "host_name": None,
        "created_at": None,
        "updated_at": None,
        "client_timezone": "Europe/Berlin",
        "cancelled_by": None,
        "can_change": True,
    }
    assert slot not in open_starts(portal)
    assert portal.get("/v1/client/bookings", headers=headers).json()["bookings"] == [b]


def test_a_slot_given_with_an_offset_is_the_same_instant(portal):
    headers, _ = sign_up(portal)
    slot = parse(open_starts(portal)[3])
    berlin = slot.astimezone(ZoneInfo("Europe/Berlin")).isoformat()
    assert booked(portal, headers, berlin)["starts_at"] == slot.isoformat().replace("+00:00", "Z")


def test_a_call_without_a_calendar_link_has_none(portal, portal_ctx):
    open_calendar(portal_ctx, meeting_link=None)
    headers, _ = sign_up(portal)
    assert booked(portal, headers, open_starts(portal)[0])["meeting_link"] is None


@pytest.mark.parametrize(
    ("fields", "field"),
    [
        ({"client_timezone": "Mars/Olympus"}, "client_timezone"),
        ({"client_timezone": ""}, "client_timezone"),
        ({"starts_at": "2026-12-20T15:00:00"}, "starts_at"),
        ({"starts_at": "next tuesday"}, "starts_at"),
        ({"topic": "x" * 301}, "topic"),
    ],
)
def test_booking_checks_its_fields(portal, fields, field):
    headers, _ = sign_up(portal)
    chosen = {"starts_at": open_starts(portal)[0]} | fields
    body = err(book(portal, headers, **chosen), 422, "invalid_input")
    assert [f["field"] for f in body["fields"]] == [field]


def test_only_open_slots_can_be_booked(portal):
    headers, _ = sign_up(portal)
    first = parse(open_starts(portal)[0])
    for start in (
        first + timedelta(minutes=7),  # between slots
        half_hour_after(now() + timedelta(hours=1)),  # inside the minimum notice
        half_hour_after(now() + timedelta(days=22)),  # past the horizon
        half_hour_after(now() - timedelta(days=1)),  # in the past
    ):
        err(book(portal, headers, start.isoformat()), 409, "slot_unavailable")


def test_a_booked_slot_is_taken_for_everyone(portal):
    ada, _ = sign_up(portal)
    grace, _ = sign_up(portal, email="grace@example.com")
    slot = open_starts(portal)[0]
    booked(portal, ada, slot)
    err(book(portal, grace, slot), 409, "slot_unavailable")
    err(book(portal, ada, slot), 409, "slot_unavailable")


def test_a_call_links_only_the_clients_own_request(portal):
    ada, _ = sign_up(portal)
    grace, _ = sign_up(portal, email="grace@example.com")
    theirs = portal.post("/v1/client/requests", json={"setup": SETUP}, headers=grace).json()["request"]
    err(book(portal, ada, open_starts(portal)[0], request_id=theirs["id"]), 404, "not_found")


def test_two_upcoming_calls_at_a_time(portal, portal_ctx):
    headers, _ = sign_up(portal)
    place_call(portal_ctx, "ada@example.com", now() - timedelta(days=2), status="done")
    place_call(portal_ctx, "ada@example.com", now() - timedelta(days=1))  # past calls do not count
    starts = open_starts(portal)
    first = booked(portal, headers, starts[0])
    booked(portal, headers, starts[1])
    body = err(book(portal, headers, starts[2]), 409, "too_many_bookings")
    assert "2 calls" in body["message"]
    portal.post(f"/v1/client/bookings/{first['id']}/cancel", headers=headers)
    booked(portal, headers, starts[2])


def test_calls_need_a_session(portal):
    err(portal.get("/v1/client/bookings"), 401, "signed_out")
    err(book(portal, {}, open_starts(portal)[0]), 401, "signed_out")
    err(portal.post("/v1/client/bookings/bk_x/cancel"), 401, "signed_out")
    err(
        portal.post("/v1/client/bookings/bk_x/reschedule", json={"starts_at": "2026-12-20T15:00:00Z"}),
        401,
        "signed_out",
    )


# --- one call per slot ---------------------------------------------------------------------------------------


def test_two_clients_clicking_the_same_slot_at_once_get_one_call(portal, portal_app):
    clients = [sign_up(portal, email=f"c{i}@example.com", ip=f"198.51.100.{30 + i}")[0] for i in range(2)]
    slot = open_starts(portal)[0]
    start = threading.Barrier(2)
    results: list[tuple[int, dict]] = []

    def click(headers):
        own = TestClient(portal_app, base_url="https://testserver", headers=CLIENT)
        start.wait()
        r = book(own, headers, slot)
        results.append((r.status_code, r.json()))

    threads = [threading.Thread(target=click, args=(h,)) for h in clients]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    assert sorted(code for code, _ in results) == [201, 409]
    assert next(body for code, body in results if code == 409)["error"]["code"] == "slot_unavailable"


def test_the_calendar_index_refuses_a_second_call_in_a_slot(portal, portal_ctx, monkeypatch):
    """Both clients saw the slot open; the one-call-per-slot index decides, and the second hears it is taken."""
    ada, _ = sign_up(portal)
    grace, _ = sign_up(portal, email="grace@example.com")
    slot = open_starts(portal)[0]
    booked(portal, ada, slot)
    monkeypatch.setattr(bookings_svc, "busy_between", lambda *a, **k: [])
    body = err(book(portal, grace, slot), 409, "slot_unavailable")
    assert "a moment ago" in body["message"]


def test_a_call_of_any_start_and_length_closes_the_slots_it_overlaps(portal, portal_ctx):
    """Calls placed for a client may start at any minute and last any time; every slot they touch is taken."""
    ada, _ = sign_up(portal)
    sign_up(portal, email="grace@example.com")
    starts = open_starts(portal)
    odd = parse(starts[4]) + timedelta(minutes=10)
    bid = new_id("bk")
    with tx(portal_ctx.engine) as conn:
        conn.execute(
            bookings.insert().values(
                id=bid,
                account_id=account_id(portal_ctx, "grace@example.com"),
                starts_at=odd,
                ends_at=odd + timedelta(minutes=45),
                status="booked",
            )
        )
    covered = starts[4:6]  # 10 minutes into one slot, to 25 minutes into the next
    assert not set(covered) & set(open_starts(portal)) and starts[3] in open_starts(portal)
    for slot in covered:
        err(book(portal, ada, slot), 409, "slot_unavailable")
    b = booked(portal, ada, starts[3])
    err(
        portal.post(f"/v1/client/bookings/{b['id']}/reschedule", json={"starts_at": starts[5]}, headers=ada),
        409,
        "slot_unavailable",
    )


def test_booking_waits_for_the_shared_calendar_lock(portal, portal_ctx):
    """Every writer to the calendar holds one advisory lock while it checks and writes; a booking waits for it."""
    headers, _ = sign_up(portal)
    slot = open_starts(portal)[0]
    done = threading.Event()
    result: list = []

    def click():
        result.append(book(portal, headers, slot))
        done.set()

    with portal_ctx.engine.connect() as conn:
        tx_ = conn.begin()
        conn.execute(text("SELECT pg_advisory_xact_lock(hashtext('ramspan_booking_calendar'))"))
        t = threading.Thread(target=click)
        t.start()
        assert not done.wait(1.0)  # held back by the lock
        tx_.commit()
    t.join(10)
    assert result and result[0].status_code == 201, result[0].text


def test_the_index_holds_one_booked_call_per_start(portal, portal_ctx):
    sign_up(portal)
    at = half_hour_after(now() + timedelta(days=2))
    place_call(portal_ctx, "ada@example.com", at, status="cancelled")
    place_call(portal_ctx, "ada@example.com", at)  # a cancelled call leaves its slot free
    with pytest.raises(IntegrityError):
        place_call(portal_ctx, "ada@example.com", at)


# --- the client's calls --------------------------------------------------------------------------------------


def test_upcoming_calls_first_then_the_rest(portal, portal_ctx):
    headers, _ = sign_up(portal)
    starts = open_starts(portal)
    later = booked(portal, headers, starts[10])
    sooner = booked(portal, headers, starts[2])
    past = place_call(portal_ctx, "ada@example.com", now() - timedelta(days=3), status="done")
    portal.post(f"/v1/client/bookings/{later['id']}/cancel", headers=headers)
    listed = portal.get("/v1/client/bookings", headers=headers).json()["bookings"]
    assert [b["id"] for b in listed] == [sooner["id"], later["id"], past]
    assert [b["can_change"] for b in listed] == [True, False, False]


def test_cancel(portal):
    headers, _ = sign_up(portal)
    slot = open_starts(portal)[0]
    b = booked(portal, headers, slot)
    r = portal.post(f"/v1/client/bookings/{b['id']}/cancel", json={"reason": "Travelling"}, headers=headers)
    assert r.status_code == 200, r.text
    got = r.json()["booking"]
    assert (got["status"], got["cancelled_by"], got["can_change"]) == ("cancelled", "client", False)
    assert slot in open_starts(portal)
    err(portal.post(f"/v1/client/bookings/{b['id']}/cancel", headers=headers), 409, "not_editable")


def test_a_call_within_the_hour_stays_as_it_is(portal, portal_ctx):
    headers, _ = sign_up(portal)
    soon = place_call(portal_ctx, "ada@example.com", now() + timedelta(minutes=50))
    assert portal.get("/v1/client/bookings", headers=headers).json()["bookings"][0]["can_change"] is False
    err(portal.post(f"/v1/client/bookings/{soon}/cancel", headers=headers), 409, "not_editable")
    r = portal.post(
        f"/v1/client/bookings/{soon}/reschedule", json={"starts_at": open_starts(portal)[0]}, headers=headers
    )
    err(r, 409, "not_editable")


def test_reschedule(portal):
    ada, _ = sign_up(portal)
    grace, _ = sign_up(portal, email="grace@example.com")
    starts = open_starts(portal)
    b = booked(portal, ada, starts[0], topic="Intro")
    theirs = booked(portal, grace, starts[1])

    r = portal.post(f"/v1/client/bookings/{b['id']}/reschedule", json={"starts_at": starts[4]}, headers=ada)
    assert r.status_code == 200, r.text
    moved = r.json()["booking"]
    assert (moved["id"], moved["starts_at"], moved["topic"], moved["status"]) == (
        b["id"],
        starts[4],
        "Intro",
        "booked",
    )
    # calendar files count changes from updated_at, so a moved call replaces the earlier entry
    assert parse(moved["updated_at"]) > parse(b["updated_at"])
    assert moved["created_at"] == b["created_at"]
    now_open = open_starts(portal)
    assert starts[0] in now_open and starts[4] not in now_open

    to_taken = portal.post(
        f"/v1/client/bookings/{b['id']}/reschedule", json={"starts_at": starts[1]}, headers=ada
    )
    err(to_taken, 409, "slot_unavailable")
    same = portal.post(
        f"/v1/client/bookings/{b['id']}/reschedule", json={"starts_at": starts[4]}, headers=ada
    )
    assert same.json()["booking"]["starts_at"] == starts[4]
    err(
        portal.post(
            f"/v1/client/bookings/{theirs['id']}/reschedule", json={"starts_at": starts[6]}, headers=ada
        ),
        404,
        "not_found",
    )
    err(portal.post(f"/v1/client/bookings/{theirs['id']}/cancel", headers=ada), 404, "not_found")
    portal.post(f"/v1/client/bookings/{b['id']}/cancel", headers=ada)
    err(
        portal.post(f"/v1/client/bookings/{b['id']}/reschedule", json={"starts_at": starts[6]}, headers=ada),
        409,
        "not_editable",
    )


def test_moving_a_call_by_less_than_its_length(portal, portal_ctx):
    """A call can move into a slot that overlaps its own current time."""
    open_calendar(portal_ctx, slot_minutes=60)
    headers, _ = sign_up(portal)
    starts = open_starts(portal)
    b = booked(portal, headers, starts[1])
    open_calendar(portal_ctx, slot_minutes=30)
    target = (parse(starts[1]) + timedelta(minutes=30)).isoformat()
    r = portal.post(f"/v1/client/bookings/{b['id']}/reschedule", json={"starts_at": target}, headers=headers)
    assert r.status_code == 200, r.text
