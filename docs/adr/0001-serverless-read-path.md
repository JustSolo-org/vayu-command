# ADR 0001 — Serverless read path: static app + PostgREST under RLS

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** VAYU architecture

## Context

The roadmap's serving path is a static React app on Vercel reading Supabase directly with a public
read-only key. The alternative — FastAPI or Supabase Edge Functions in front of Postgres — would add
a service to deploy, monitor and pay for, and would put a second place for authorisation bugs to live.
The data is public, read-heavy, and written once per hour by a batch job.

## Decision

The browser talks to Supabase PostgREST with the `anon` key. Row level security on every table
grants `SELECT` to `anon` and `authenticated`, no write policies exist, and table grants are
explicitly limited to `SELECT`. Writes happen only from GitHub Actions using the service-role key.
The web app assembles the national series and merges the latest forecast batch client-side; there is
no `api_dashboard` RPC and no custom server. If live reads fail, the app falls back to the committed
real-feeds snapshot and labels the fallback.

## Consequences

- **Positive:** no server to run; zero marginal cost; RLS is the single authorisation boundary;
  data freshness is a pure function of the last successful hourly run; the same REST contract is
  consumed by the QA scripts and local tooling.
- **Negative:** read volume and egress scale with visitors (mitigated by the small window and CDN
  caching of static assets); changing the payload shape means changing the client adapter.
- **Revisit when:** reads exceed a few million rows per day, the payload needs per-user shaping, or
  egress costs appear. Then insert Edge Functions or pre-built static snapshots behind the same
  `loadData.ts` interface.
