# Client guide

You serve a model on your own GPUs and want each GPU to serve more requests at the same latency. On RamSpan,
miners compete to make a serving engine faster for one pinned setup, called a profile: one GPU model, one LLM,
one engine version and its arguments, one workload and its latency rules. Every winning change is measured on
the profile's own hardware, and the champion's code is public.

The client portal at `ramspan.com/portal` is where you describe your setup, follow your request, see the live
results for your profile, get the steps to run the faster engine and book calls with us.

## Your account

- **Create an account** with your name, work email, company and a password (10 to 200 characters, different
  from your email). Your job title is optional.
- **Invitation link.** If you received a link from us, open it, check the name, company and email it shows,
  and choose a password. Each link works once and for a limited time; ask us for a new one when it has expired.
- **Sign in** with your email and password. After several wrong passwords in a row, sign-in pauses for a few
  minutes; the page says how long.
- **Forgot your password?** Choose "Forgot password?" on the sign-in page and enter your email. A link to choose
  a new password arrives by email within a minute; it works once, for 60 minutes. Nothing in your inbox? Check
  the spam folder. When an email can't reach you, we send you a sign-in link ourselves, usually within one working
  day. A new password signs out every other browser signed in to your account.
- **Your email address** is the one you sign in with. To change it, ask us on a call or by email.
- **Account page:** change your name, company, job title and phone number, change your password (your other
  signed-in devices sign out) or sign out.

## Describe your setup

Choose **New request** and answer four short steps. We ask about the shape of your serving only: your prompts
and data stay with you.

1. **GPUs** — the GPU model and how many you run.
2. **Model and engine** — the model id (e.g. `Qwen/Qwen3.8-27B-FP8`), its quantization, and the engine you
   serve it with and its version.
3. **Traffic** — what the traffic is for (chat, search and RAG, agents, code, batch jobs), typical prompt and
   output lengths in tokens, peak requests per second if you know it, and whether conversations run over
   several turns.
4. **Goals** — what matters most (more requests per GPU, faster responses or lower cost per request),
   optional latency targets (time to first token, tokens per second per stream) and any notes.

When your GPU, model and engine are those of a live profile, the request matches it and you see that
profile's results as soon as you send it.

## Follow your request

Each request moves through these steps:

| Step | What it means |
|---|---|
| Received | We have your request and will review it shortly. |
| In review | We're reviewing your setup. |
| Accepted | Accepted. We're preparing your profile. |
| Miners competing | Your profile is live. Miners are competing to make it faster. |
| Faster engine ready | A verified faster engine is ready for your setup. |
| Deployed | The faster engine is running on your GPUs. |

A request can also be **Closed** (with a message from us) or **Withdrawn** (by you). Messages from us appear
on the request's page.

- **Edit** the setup and notes while the request is Received or In review.
- **Withdraw** a request until it is deployed; you can add a reason.

## Live results

For a request with a live profile, the request's page shows the profile's results as the public pages do:
the capacity of the tuned baseline (champion v0) and of the current champion in requests per second on the
profile's GPU, the gain between them, the champion's version and since when it holds the title, and how many
submissions miners have sent.

## Savings estimate

**Savings** in the portal works out what the faster engine saves on your own GPUs. Choose your GPU, how many you run,
the model and the engine, and optionally your own price per GPU-hour and the hours they serve each month (24/7 is
730 hours).

- When your GPU, model and engine are those of a live profile with a measured gain, the page shows that gain and
  what it saves: serving the same traffic takes `1 ÷ (1 + gain)` of the GPU time, so the saving is
  `GPUs × price × hours × (1 − 1 ÷ (1 + gain))` a month, and twelve times that a year. Without a price it shows
  the GPU-hours saved. The page names the measured profile it is based on, with its tuned baseline and champion.
- The gain is the profile's: requests per second on one GPU of the profile's type, within the profile's latency
  limits and quality checks, with the profile's traffic. The estimate assumes your traffic is like it and your
  fleet is sized to your traffic.
- For any other setup the page offers to measure it: one click opens a new request with your GPUs, model and
  engine filled in.

Your inputs stay in your browser and in the page's address, so you can bookmark or share an estimate. A request
with a measured result links to its estimate.

## Run the faster engine

Once a request with a live profile is accepted, its page shows how to run the current champion on your GPUs:

- the engine's public image at the profile's version (for example `vllm/vllm-openai:v0.34.0`);
- the champion's code: its patches, downloaded from RamSpan, applied in order inside a short Dockerfile;
- the profile's engine arguments and a `docker run` command.

The engine keeps the same OpenAI-compatible API, so your applications call it exactly as before. Add your usual
serving options, such as the port, an API key or your own model path.

## Calls with us

Book a 30-minute call from the portal: pick a day and a time shown in your own time zone, add a topic and,
if you like, the request it is about. The booking page shows every open time, from a few hours ahead to a few
weeks ahead. You can have two calls coming up at a time, and you can cancel or move a call until an hour before it starts. The join link
appears on the call once it is set.

Every booking, move and cancellation, and every new join link, also comes to your email with a calendar invite.
Add the invite once and your calendar entry follows each change; the calendar file on your calls page updates
the same entry.

Pricing and terms are agreed on a call.
