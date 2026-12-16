"""The client portal's routes. ramspan.com's servers call them for a client: the session token arrives in
x-ramspan-client-session and the client's own address in x-ramspan-client-ip."""

from __future__ import annotations

from datetime import date, datetime

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request

from ..services import bookings, client_mail, clients
from ..services.context import AppContext
from .deps import get_ctx

router = APIRouter(prefix="/v1/client", tags=["client"])

SESSION_HEADER = "x-ramspan-client-session"
IP_HEADER = "x-ramspan-client-ip"


def client_ip(request: Request) -> str:
    """The client's address as the site's server saw it (the first entry when it sends a list)."""
    sent = (request.headers.get(IP_HEADER) or "").split(",")[0].strip()
    return (sent or (request.client.host if request.client else "") or "unknown")[:64]


def user_agent(request: Request) -> str | None:
    return (request.headers.get("user-agent") or "")[:300] or None


def session_token(request: Request) -> str | None:
    return request.headers.get(SESSION_HEADER) or None


def signed_in(request: Request, ctx: AppContext = Depends(get_ctx)) -> clients.Client:
    return clients.client_for_session(ctx, session_token(request))


# --- account -------------------------------------------------------------------------------------------------


@router.post("/signup", status_code=201)
def signup(body: clients.SignupIn, request: Request, ctx: AppContext = Depends(get_ctx)) -> dict:
    """Open an account and sign in: {session, account}."""
    return clients.signup(ctx, body, client_ip(request), user_agent(request))


@router.post("/signin")
def signin(body: clients.SigninIn, request: Request, ctx: AppContext = Depends(get_ctx)) -> dict:
    return clients.signin(ctx, body, client_ip(request), user_agent(request))


@router.post("/signout")
def signout(request: Request, ctx: AppContext = Depends(get_ctx)) -> dict:
    return clients.signout(ctx, session_token(request))


@router.get("/me")
def me(ctx: AppContext = Depends(get_ctx), client: clients.Client = Depends(signed_in)) -> dict:
    return clients.me(ctx, client)


@router.post("/me")
def update_me(
    body: clients.ProfileIn, ctx: AppContext = Depends(get_ctx), client: clients.Client = Depends(signed_in)
) -> dict:
    return clients.update_me(ctx, client, body)


@router.post("/me/password")
def change_password(
    body: clients.PasswordChangeIn,
    request: Request,
    ctx: AppContext = Depends(get_ctx),
    client: clients.Client = Depends(signed_in),
) -> dict:
    """A new password; every other session of the account signs out."""
    return clients.change_password(ctx, client, body, client_ip(request))


@router.get("/invites/{token}")
def invite(token: str, request: Request, ctx: AppContext = Depends(get_ctx)) -> dict:
    return clients.invite_info(ctx, token, client_ip(request))


@router.post("/invites/{token}/accept")
def accept_invite(
    token: str, body: clients.InviteAcceptIn, request: Request, ctx: AppContext = Depends(get_ctx)
) -> dict:
    """Choose a password from an invitation link and sign in: {session, account}."""
    return clients.accept_invite(ctx, token, body, client_ip(request), user_agent(request))


@router.post("/password-help")
def password_help(
    body: clients.PasswordHelpIn,
    request: Request,
    background: BackgroundTasks,
    ctx: AppContext = Depends(get_ctx),
) -> dict:
    """Ask for a new sign-in link for a forgotten password: {ok, delivery}, the same whether or not the address has
    an account. ``delivery`` is ``email`` (a reset link is on its way) or ``team`` (the team sends one). The email
    goes out after the answer, so the answer takes the same time for every address."""
    out, link = clients.password_help(ctx, body, client_ip(request))
    if link is not None:
        background.add_task(client_mail.send_reset, ctx, link)
    return out


# --- profile requests ----------------------------------------------------------------------------------------


@router.get("/options")
def options(ctx: AppContext = Depends(get_ctx)) -> dict:
    """The request form's choices and the profiles that are live now."""
    return clients.options(ctx)


@router.post("/requests", status_code=201)
def create_request(
    body: clients.RequestIn, ctx: AppContext = Depends(get_ctx), client: clients.Client = Depends(signed_in)
) -> dict:
    return clients.create_request(ctx, client, body)


@router.get("/requests")
def list_requests(ctx: AppContext = Depends(get_ctx), client: clients.Client = Depends(signed_in)) -> dict:
    return clients.list_requests(ctx, client)


@router.get("/requests/{request_id}")
def get_request(
    request_id: str, ctx: AppContext = Depends(get_ctx), client: clients.Client = Depends(signed_in)
) -> dict:
    return clients.get_request(ctx, client, request_id)


@router.post("/requests/{request_id}")
def edit_request(
    request_id: str,
    body: clients.RequestEditIn,
    ctx: AppContext = Depends(get_ctx),
    client: clients.Client = Depends(signed_in),
) -> dict:
    """Change the setup or the notes while the request's status is Received or Checking."""
    return clients.edit_request(ctx, client, request_id, body)


@router.post("/requests/{request_id}/withdraw")
def withdraw_request(
    request_id: str,
    body: clients.WithdrawIn | None = None,
    ctx: AppContext = Depends(get_ctx),
    client: clients.Client = Depends(signed_in),
) -> dict:
    return clients.withdraw_request(ctx, client, request_id, body or clients.WithdrawIn())


# --- calls ---------------------------------------------------------------------------------------------------


@router.get("/booking")
def booking(
    start_day: date | None = Query(
        None, alias="from", description="first UTC date, YYYY-MM-DD; today by default"
    ),
    days: int | None = Query(None, ge=1, le=bookings.MAX_DAYS, description="the whole horizon by default"),
    ctx: AppContext = Depends(get_ctx),
) -> dict:
    """Open slots for a call, in UTC, with the calendar's settings."""
    return bookings.slots(ctx, start_day, days)


@router.get("/bookings")
def list_bookings(ctx: AppContext = Depends(get_ctx), client: clients.Client = Depends(signed_in)) -> dict:
    return bookings.list_bookings(ctx, client)


def _emailed(
    ctx: AppContext, background: BackgroundTasks, client: clients.Client, out: dict, change: str
) -> dict:
    """The answer with its ``email`` result: the call's invite goes to the client once the answer has left."""
    moved_from = out.get("moved_from")
    if change == "moved" and moved_from is None:
        return out | {"email": {"status": "unchanged", "to": client.account.email}}
    previous = datetime.fromisoformat(moved_from.replace("Z", "+00:00")) if moved_from else None
    email = client_mail.call_changed(
        ctx, background, client.id, client.account.email, out["booking"]["id"], change, previous
    )
    return out | {"email": email}


@router.post("/bookings", status_code=201)
def create_booking(
    body: bookings.BookingIn,
    background: BackgroundTasks,
    ctx: AppContext = Depends(get_ctx),
    client: clients.Client = Depends(signed_in),
) -> dict:
    """Book an open slot: {booking, email}. ``email.status`` is ``sending`` when the invite is on its way."""
    return _emailed(ctx, background, client, bookings.create_booking(ctx, client, body), "booked")


@router.post("/bookings/{booking_id}/cancel")
def cancel_booking(
    booking_id: str,
    background: BackgroundTasks,
    body: bookings.CancelIn | None = None,
    ctx: AppContext = Depends(get_ctx),
    client: clients.Client = Depends(signed_in),
) -> dict:
    out = bookings.cancel_booking(ctx, client, booking_id, body or bookings.CancelIn())
    return _emailed(ctx, background, client, out, "cancelled")


@router.post("/bookings/{booking_id}/reschedule")
def reschedule_booking(
    booking_id: str,
    body: bookings.RescheduleIn,
    background: BackgroundTasks,
    ctx: AppContext = Depends(get_ctx),
    client: clients.Client = Depends(signed_in),
) -> dict:
    """Move a call: {booking, moved_from, email}; ``moved_from`` is the earlier start when the time changed."""
    out = bookings.reschedule_booking(ctx, client, booking_id, body)
    return _emailed(ctx, background, client, out, "moved")
