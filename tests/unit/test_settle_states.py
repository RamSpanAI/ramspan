"""A finished evaluation, winner or not, can settle for a short window; then it is ready for promotion or final."""

import pytest
from ramspan_protocol.state import (
    ACTIVE,
    AWAITING_PROMOTION,
    TERMINAL,
    TRANSITIONS,
    S,
    TransitionError,
    next_state,
)


def test_a_settling_result_is_active_until_the_window_ends():
    assert S.SETTLING in ACTIVE and S.SETTLING not in TERMINAL
    assert next_state(S.EVALUATING, "eval_settle") == S.SETTLING
    assert next_state(S.SETTLING, "settle_win") == S.READY_FOR_PROMOTION
    assert next_state(S.SETTLING, "settle_lose") == S.NOT_PROMOTED


def test_without_a_window_a_result_is_ready_or_final_at_once():
    assert next_state(S.EVALUATING, "eval_win") == S.READY_FOR_PROMOTION
    assert next_state(S.EVALUATING, "eval_lose") == S.NOT_PROMOTED
    assert next_state(S.REPRODUCING, "reproduce_pass") == S.READY_FOR_PROMOTION


def test_a_settling_result_can_be_withdrawn_or_requeued_but_not_promoted_directly():
    assert next_state(S.SETTLING, "withdraw") == S.WITHDRAWN
    assert next_state(S.SETTLING, "requeue") == S.EVAL_QUEUED
    with pytest.raises(TransitionError):
        next_state(S.SETTLING, "promote")


def test_a_settling_result_is_re_compared_when_its_window_ends_not_when_a_champion_is_crowned():
    assert S.SETTLING not in AWAITING_PROMOTION


def test_promotion_has_one_path_and_terminal_states_never_move():
    into_ready = sorted(e for e, table in TRANSITIONS.items() if S.READY_FOR_PROMOTION in table.values())
    assert into_ready == ["eval_win", "reproduce_pass", "settle_win"]
    for state in TERMINAL:
        for event in TRANSITIONS:
            with pytest.raises(TransitionError):
                next_state(state, event)
