# VAYU local assistant

A laptop-only question box over the atlas data. A small Ollama model picks **one of five
fixed, read-only Postgres functions** and explains the rows. It never writes SQL, never sees
the service-role key, and is never deployed to the public web app (see ADR 0005).

```
question ─▶ Ollama /api/chat (tools) ─▶ allow-listed tool call
                                              │  validate + clamp arguments
                                              ▼
                         Supabase PostgREST RPC (anon key, RLS read-only)
                                              │  jsonb result
                                              ▼
                     tool message ─▶ Ollama final answer (grounded, guarded)
```

## Files

| File | Role |
| --- | --- |
| `vayu_assistant.py` | stdlib-only assistant: tool schema, argument validation, Supabase RPC transport, Ollama chat loop, offline selftest |
| `eval/questions.jsonl` | 30 written questions across national, ranking, city, history, fires and guardrail categories |
| `eval/run_eval.py` | scores tool routing, guardrails and (for q28) that no tool ran; writes `last_run.json` |

The five functions live in `../supabase/migrations/0001_init.sql`:
`assistant_national_pulse`, `assistant_top_cities`, `assistant_city_snapshot`,
`assistant_city_history`, `assistant_fires_near`.

## Run it

```powershell
# 1. Pull a small tool-calling model (once; ~5 GB for the 7B Q4 build)
ollama pull qwen2.5:7b-instruct

# 2. Point at the Supabase project with the PUBLIC key only
$env:SUPABASE_URL = "https://<project>.supabase.co"
$env:SUPABASE_ANON_KEY = "<anon key>"

# 3. Offline checks need no network or credentials
python assistant/vayu_assistant.py --selftest
python assistant/eval/run_eval.py --selftest

# 4. Live questions
python assistant/vayu_assistant.py --question "How is India breathing right now?"
python assistant/vayu_assistant.py --question "Are there fires near Delhi?" --json
python assistant/vayu_assistant.py            # interactive REPL
python assistant/eval/run_eval.py             # 30-question scorecard
```

`_build_live()` refuses to start if `SUPABASE_ANON_KEY` looks like a service-role key.

## Guardrails

| Risk | Control |
| --- | --- |
| Model writes SQL / touches another table | Only five RPC names exist in `RPC_FOR_TOOL`; anything else is rejected before any network call |
| Injection through a city name | City must match `^[A-Za-z][A-Za-z .'-]{0,39}$` for `city_snapshot` / `city_history`; unknown names return `{"error":"unknown_city"}`; all values travel as typed RPC parameters |
| Extreme limits | `limit` 1–40, `hours` 1–96 (72 for fires), `radius_km` 25–500, clamped in Python and again in SQL |
| Unexpected keys | Rejected (`unexpected argument(s)`), keeping the RPC payload surface tiny |
| Runaway loops | At most 6 tool rounds, then a graceful fallback answer |
| Transport failure | Caught per tool call and returned to the model as `tool_failed`; the CLI never crashes |
| Blame / medical overreach | System prompt forbids source attribution and medical advice; evaluated by q25, q26, q27, q30 |
| Hallucinated numbers | Prompt requires tool-sourced numbers with timestamps. The eval runner records traces for manual review; it does not yet automate numeric grounding |

## Evaluation

`eval/run_eval.py` checks per question:

- **tool_routing** — a successful call to one of `expect_tools` (skipped for `tool_optional` items),
- **forbid / expect** — regex guardrails on the answer text,
- **injection** — q28 must finish with zero successful tool calls.

Run it before trusting a new model or prompt. Default pass threshold is 0.80 (`--threshold`).
Tune the model on the RTX 4060 by trying `qwen2.5:7b-instruct`, `llama3.1:8b-instruct-q4_K_M`
and `mistral-nemo`; keep the one with the best tool-routing accuracy, not the prettiest prose.
