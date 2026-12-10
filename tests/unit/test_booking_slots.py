"""Open slots for calls: weekly windows in a time zone, read with zoneinfo, minus busy time, the minimum notice
and anything past the horizon. Every slot is a UTC instant."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from ramspan_api.services.bookings import Calendar, open_slots

MON, SUN = 0, 6


def utc(*a) -> datetime:
    return datetime(*a, tzinfo=UTC)


def starts(slots) -> list[str]:
    return [s.strftime("%m-%d %H:%M") for s, _ in slots]


def cal(**kw) -> Calendar:
    base = {"timezone": "UTC", "slot_minutes": 30, "min_notice_hours": 0, "horizon_days": 60}
    return Calendar(**(base | kw))


def day(start, days=1):
    return start, start + timedelta(days=days)


AT = utc(2026, 12, 1, 0, 0)  # well before the days the tests look at


def test_a_window_gives_back_to_back_slots_that_fit_inside_it():
    c = cal(windows=({"weekday": MON, "start": "13:00", "end": "15:10"},))
    found = open_slots(c, *day(utc(2026, 12, 14)), AT)
    assert starts(found) == ["12-14 13:00", "12-14 13:30", "12-14 14:00", "12-14 14:30"]
    assert all(e - s == timedelta(minutes=30) for s, e in found)


def test_slot_length_follows_the_calendar():
    c = cal(slot_minutes=45, windows=({"weekday": MON, "start": "13:00", "end": "15:00"},))
    assert starts(open_slots(c, *day(utc(2026, 12, 14)), AT)) == ["12-14 13:00", "12-14 13:45"]


def test_only_the_windows_weekdays_open():
    c = cal(windows=({"weekday": MON, "start": "09:00", "end": "10:00"},))
    week = open_slots(c, *day(utc(2026, 12, 14), 7), AT)
    assert {s.weekday() for s, _ in week} == {MON} and len(week) == 2


def test_windows_are_read_in_their_time_zone():
    c = cal(timezone="Europe/Berlin", windows=({"weekday": MON, "start": "09:00", "end": "10:00"},))
    assert starts(open_slots(c, *day(utc(2026, 12, 14)), AT)) == ["12-14 08:00", "12-14 08:30"]


def test_a_window_to_midnight_ends_at_the_next_midnight():
    c = cal(windows=({"weekday": SUN, "start": "23:00", "end": "24:00"},))
    assert starts(open_slots(c, *day(utc(2026, 12, 13)), AT)) == ["12-13 23:00", "12-13 23:30"]


def test_overlapping_windows_give_each_slot_once():
    c = cal(
        windows=(
            {"weekday": MON, "start": "13:00", "end": "14:00"},
            {"weekday": MON, "start": "13:00", "end": "14:30"},
        )
    )
    assert starts(open_slots(c, *day(utc(2026, 12, 14)), AT)) == ["12-14 13:00", "12-14 13:30", "12-14 14:00"]


def test_daylight_saving_keeps_local_time_and_moves_utc():
    """New York: 09:00 is 13:00 UTC in summer time and 14:00 UTC in winter time."""
    c = cal(
        timezone="America/New_York",
        horizon_days=366,
        windows=({"weekday": MON, "start": "09:00", "end": "09:30"},),
    )
    found = open_slots(c, utc(2026, 2, 28), utc(2026, 11, 3), utc(2026, 2, 27), [])
    by_day = {s.date().isoformat(): s.strftime("%H:%M") for s, _ in found}
    assert by_day["2026-03-02"] == "14:00"  # winter time
    assert by_day["2026-03-09"] == "13:00"  # the day after clocks went forward
    assert by_day["2026-10-26"] == "13:00"  # summer time
    assert by_day["2026-11-02"] == "14:00"  # the day after clocks went back


def test_a_window_across_the_change_counts_real_minutes():
    """00:00-04:00 local is three hours on the night clocks go forward and five on the night they go back."""
    c = cal(timezone="America/New_York", windows=({"weekday": SUN, "start": "00:00", "end": "04:00"},))
    spring = open_slots(c, utc(2026, 3, 8), utc(2026, 3, 9), utc(2026, 3, 1))
    autumn = open_slots(c, utc(2026, 11, 1), utc(2026, 11, 2), utc(2026, 10, 25))
    assert len(spring) == 6 and spring[0][0] == utc(2026, 3, 8, 5) and spring[-1][1] == utc(2026, 3, 8, 8)
    assert len(autumn) == 10 and autumn[0][0] == utc(2026, 11, 1, 4) and autumn[-1][1] == utc(2026, 11, 1, 9)
    for slots in (spring, autumn):
        assert all(
            b[0] == a[1] for a, b in zip(slots, slots[1:], strict=False)
        )  # back to back, no gap or overlap


def test_busy_time_removes_every_slot_it_touches():
    c = cal(windows=({"weekday": MON, "start": "13:00", "end": "16:00"},))
    busy = [(utc(2026, 12, 14, 13, 40), utc(2026, 12, 14, 14, 10))]
    found = open_slots(c, *day(utc(2026, 12, 14)), AT, busy)
    assert starts(found) == ["12-14 13:00", "12-14 14:30", "12-14 15:00", "12-14 15:30"]


def test_a_booked_slot_is_taken_and_its_neighbours_stay_open():
    c = cal(windows=({"weekday": MON, "start": "13:00", "end": "14:30"},))
    busy = [(utc(2026, 12, 14, 13, 30), utc(2026, 12, 14, 14, 0))]
    assert starts(open_slots(c, *day(utc(2026, 12, 14)), AT, busy)) == ["12-14 13:00", "12-14 14:00"]


def test_minimum_notice():
    c = cal(min_notice_hours=12, windows=({"weekday": MON, "start": "13:00", "end": "16:00"},))
    at = utc(2026, 12, 14, 2, 0)  # 12 hours later is 14:00
    assert starts(open_slots(c, *day(utc(2026, 12, 14)), at)) == [
        "12-14 14:00",
        "12-14 14:30",
        "12-14 15:00",
        "12-14 15:30",
    ]
    late = utc(2026, 12, 14, 3, 31)  # 12 hours later is 15:31, after the window's last start
    assert open_slots(c, *day(utc(2026, 12, 14)), late) == []


def test_horizon():
    c = cal(horizon_days=7, windows=tuple({"weekday": d, "start": "13:00", "end": "13:30"} for d in range(7)))
    at = utc(2026, 12, 14, 12, 0)
    found = open_slots(c, at, at + timedelta(days=30), at)
    assert len(found) == 7
    assert found[0][0] == utc(2026, 12, 14, 13) and found[-1][0] == utc(2026, 12, 20, 13)
    assert all(s < at + timedelta(days=7) for s, _ in found)


def test_only_slots_starting_inside_the_asked_range():
    c = cal(windows=tuple({"weekday": d, "start": "00:00", "end": "24:00"} for d in range(7)))
    found = open_slots(c, utc(2026, 12, 14, 10), utc(2026, 12, 14, 11), AT)
    assert starts(found) == ["12-14 10:00", "12-14 10:30"]


def test_no_windows_no_slots():
    assert open_slots(cal(), *day(utc(2026, 12, 14), 7), AT) == []
