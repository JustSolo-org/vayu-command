# ADR 0005 — The assistant stays local and can only call fixed read-only RPCs

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** VAYU architecture

## Context

The roadmap's assistant is a small Ollama model on the laptop, choosing among fixed query functions,
never writing raw SQL. Two temptations are rejected: hosting the model on the public site (cost,
latency, an unaccountable generative voice next to health claims), and letting the model emit SQL
(even read-only, it turns every prompt into an attack surface and makes answers unauditable).

## Decision

1. The assistant runs only on the laptop (`assistant/vayu_assistant.py`, stdlib only) against a
   local Ollama server. It is not bundled, linked or deployed with the public web app.
2. Its entire vocabulary is five Postgres functions in `supabase/migrations/0001_init.sql`:
   `assistant_national_pulse`, `assistant_top_cities`, `assistant_city_snapshot`,
   `assistant_city_history`, `assistant_fires_near`. All are `STABLE`, `SECURITY INVOKER`,
   `search_path` pinned, argument-clamping, read-only, and return `jsonb`.
3. The Python layer enforces a second allow-list before any network call: tool name must be one of
   five, argument keys must match the tool, integers are clamped, city names must match
   `^[A-Za-z][A-Za-z .'-]{0,39}$`. There is no code path that evaluates model output as SQL.
4. The client uses the anon key only and refuses a key that looks like a service-role key. Tool
   errors (`unknown_city`, transport failure) are returned to the model as JSON, never raised.
5. Prompt guardrails cover modelled-vs-measured wording, no medical advice, no blame attribution,
   horizon limits and concision. Behaviour is scored by a 30-question eval (`assistant/eval/`), which
   also includes an SQL-injection attempt that must finish with zero successful tool calls.

## Consequences

- **Positive:** no ongoing cost; no new public attack surface; answers are grounded in five auditable
  queries; the eval harness gives a repeatable quality metric before swapping models.
- **Negative:** visitors cannot use the assistant on the public site; the answer quality is bounded
  by a 7–8B local model; numeric grounding is reviewed from traces rather than fully automated.
- **Revisit only with** a hosting budget, rate limiting, logging, a published disclaimer and a
  privacy review — as a separate product decision, not a deployment flag.
