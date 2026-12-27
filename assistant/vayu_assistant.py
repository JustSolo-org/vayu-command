#!/usr/bin/env python3
"""VAYU local assistant: a small Ollama model that may only call fixed queries.

Design boundary
---------------
The model never writes SQL and never sees a database credential beyond the public
anon key. It can only:
  1. pick one of five read-only RPC functions shipped in
     supabase/migrations/0001_init.sql, and
  2. pass a city name, an integer limit, an hour window or a radius to it.

Every argument is validated and clamped here, then clamped again inside Postgres.
If the model asks for anything else (a sixth tool, a raw SQL string, a city that is
not in the atlas) the request is rejected and the model is told to recover using
`national_pulse` or `top_cities`.

Usage
-----
  python assistant/vayu_assistant.py --list-tools
  python assistant/vayu_assistant.py --selftest            # offline, no network
  python assistant/vayu_assistant.py --question "Why is Delhi's air bad right now?"
  python assistant/vayu_assistant.py                        # interactive REPL
  python assistant/vayu_assistant.py --question ... --json  # answer + tool trace

Environment
-----------
  SUPABASE_URL, SUPABASE_ANON_KEY   required for live queries (anon key only)
  OLLAMA_HOST                       default http://127.0.0.1:11434
  OLLAMA_MODEL                      default qwen2.5:7b-instruct
  VAYU_EVAL_FAKE                    internal: selftest uses stub transports
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable, Protocol

MAX_TOOL_ROUNDS = 6
CITY_RE = re.compile(r"^[A-Za-z][A-Za-z .'\-]{0,39}$")

SYSTEM_PROMPT = """You are VAYU's local data assistant for India's air quality and fire detections.

Rules you must never break:
1. Use only the provided tools for facts. Do not invent numbers, dates, AQI values or fires.
2. If a tool returns an error such as unknown_city, call top_cities and retry with a real city name.
3. Air values come from modelled hourly fields (Open-Meteo/CAMS), not regulatory CPCB monitors.
   Say "modelled estimate" when quoting a value; do not call it a measured reading.
4. Fire detections are NASA FIRMS VIIRS thermal anomalies. Never say a fire caused a city's
   pollution or attribute blame to a group of people. Say "consistent with upwind detections"
   only when the fires_near tool returns detections, and note that trajectories are a screening hint.
5. If the tools do not contain the answer (medical advice, forecasts beyond 96 hours, politics),
   say what you cannot answer and suggest the nearest question the tools can answer.
6. Be concise: lead with the direct answer, then at most three supporting facts with numbers.
   Quote values with their timestamp and units (ug/m3). Reply in the user's language.
"""


# --------------------------------------------------------------------------- #
# Tool specification and validation                                           #
# --------------------------------------------------------------------------- #

ToolHandler = Callable[[dict[str, Any]], dict[str, Any]]


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    parameters: dict[str, Any]
    handler: str  # RPC function name


def _tool(name: str, description: str, properties: dict[str, Any] | None = None) -> dict[str, Any]:
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {
                "type": "object",
                "properties": properties or {},
                "additionalProperties": False,
            },
        },
    }


TOOLS: list[dict[str, Any]] = [
    _tool(
        "national_pulse",
        "Latest national snapshot: median and maximum PM2.5 across atlas cities, worst city, and how many cities sit in each CPCB band. Use for 'how is India breathing' or national comparisons.",
    ),
    _tool(
        "top_cities",
        "Rank atlas cities by their latest PM2.5 (highest first). Use for 'which cities are worst right now' or to discover valid city names.",
        {"limit": {"type": "integer", "minimum": 1, "maximum": 40, "description": "How many cities to return (default 10)."}},
    ),
    _tool(
        "city_snapshot",
        "Latest modelled observation for one city (PM2.5, PM10, NO2, wind, temperature), the next quantile forecast, and FIRMS fire detections within 150 km over the last 24 hours.",
        {"city": {"type": "string", "description": "Atlas city id or name, e.g. 'delhi' or 'Delhi'."}},
    ),
    _tool(
        "city_history",
        "Hourly PM2.5 history for one city: observed hours behind and forecast hours ahead (low/median/high band). Use for trend questions.",
        {
            "city": {"type": "string", "description": "Atlas city id or name."},
            "hours": {"type": "integer", "minimum": 1, "maximum": 96, "description": "Window in hours (default 72, max 96)."},
        },
    ),
    _tool(
        "fires_near",
        "FIRMS VIIRS fire detections within a radius of a city over a recent window. Use for smoke or upwind-fire questions.",
        {
            "city": {"type": "string", "description": "Atlas city id or name."},
            "radius_km": {"type": "integer", "minimum": 25, "maximum": 500, "description": "Search radius in km (default 150)."},
            "hours": {"type": "integer", "minimum": 1, "maximum": 72, "description": "Lookback window in hours (default 24)."},
        },
    ),
]

TOOL_NAMES = [t["function"]["name"] for t in TOOLS]

RPC_FOR_TOOL = {
    "national_pulse": "assistant_national_pulse",
    "top_cities": "assistant_top_cities",
    "city_snapshot": "assistant_city_snapshot",
    "city_history": "assistant_city_history",
    "fires_near": "assistant_fires_near",
}


class ToolArgumentError(ValueError):
    """The model supplied an argument that is not allowed for the chosen tool."""


def _clamp_int(raw: Any, low: int, high: int, default: int) -> int:
    if raw is None or raw == "":
        return default
    if isinstance(raw, bool):
        raise ToolArgumentError("expected an integer, got a boolean")
    try:
        value = int(float(raw)) if isinstance(raw, str) else int(raw)
    except (TypeError, ValueError) as exc:
        raise ToolArgumentError(f"expected an integer, got {raw!r}") from exc
    return max(low, min(high, value))


def _city(raw: Any) -> str:
    if not isinstance(raw, str) or not CITY_RE.match(raw.strip()):
        raise ToolArgumentError("city must be a plain name such as 'Delhi' or 'delhi'")
    return raw.strip()


def validate_tool_call(name: str, arguments: Any) -> tuple[str, dict[str, Any], dict[str, Any]]:
    """Return (tool_name, rpc_name, rpc_payload) or raise ToolArgumentError.

    Unknown keys are rejected rather than ignored: the model should learn the
    contract, and RPC payloads stay tiny and predictable.
    """
    if name not in RPC_FOR_TOOL:
        raise ToolArgumentError(f"unknown tool {name!r}; allowed: {', '.join(TOOL_NAMES)}")
    if arguments is None:
        arguments = {}
    if isinstance(arguments, str):
        try:
            arguments = json.loads(arguments) if arguments.strip() else {}
        except json.JSONDecodeError as exc:
            raise ToolArgumentError("arguments were not valid JSON") from exc
    if not isinstance(arguments, dict):
        raise ToolArgumentError("arguments must be a JSON object")

    allowed = {
        "national_pulse": set(),
        "top_cities": {"limit"},
        "city_snapshot": {"city"},
        "city_history": {"city", "hours"},
        "fires_near": {"city", "radius_km", "hours"},
    }[name]
    extra = set(arguments) - allowed
    if extra:
        raise ToolArgumentError(f"unexpected argument(s) for {name}: {', '.join(sorted(extra))}")

    if name == "national_pulse":
        payload: dict[str, Any] = {}
    elif name == "top_cities":
        payload = {"p_limit": _clamp_int(arguments.get("limit"), 1, 40, 10)}
    elif name == "city_snapshot":
        payload = {"p_city": _city(arguments.get("city"))}
    elif name == "city_history":
        payload = {"p_city": _city(arguments.get("city")), "p_hours": _clamp_int(arguments.get("hours"), 1, 96, 72)}
    else:  # fires_near
        payload = {
            "p_city": _city(arguments.get("city")),
            "p_radius_km": _clamp_int(arguments.get("radius_km"), 25, 500, 150),
            "p_hours": _clamp_int(arguments.get("hours"), 1, 72, 24),
        }
    return name, RPC_FOR_TOOL[name], payload


# --------------------------------------------------------------------------- #
# Transports                                                                  #
# --------------------------------------------------------------------------- #


class RPCTransport(Protocol):
    def call(self, function: str, payload: dict[str, Any]) -> dict[str, Any]: ...


class OllamaTransport(Protocol):
    def chat(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> dict[str, Any]: ...


@dataclass
class SupabaseRPC:
    """Read-only PostgREST RPC client using the public anon key."""

    url: str
    anon_key: str
    timeout: float = 30.0

    def call(self, function: str, payload: dict[str, Any]) -> dict[str, Any]:
        if function not in set(RPC_FOR_TOOL.values()):
            raise ToolArgumentError(f"RPC {function!r} is not in the assistant allow-list")
        request = urllib.request.Request(
            f"{self.url.rstrip('/')}/rest/v1/rpc/{function}",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "apikey": self.anon_key,
                "Authorization": f"Bearer {self.anon_key}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                body = response.read().decode("utf-8")
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:300]
            raise RuntimeError(f"Supabase RPC {function} failed (HTTP {exc.code}): {detail}") from exc
        except urllib.error.URLError as exc:
            raise RuntimeError(f"Supabase unreachable: {exc.reason}") from exc
        return json.loads(body) if body else {}


@dataclass
class OllamaChat:
    """Minimal /api/chat client for a local Ollama server."""

    host: str = "http://127.0.0.1:11434"
    model: str = "qwen2.5:7b-instruct"
    timeout: float = 120.0
    seed: int = 7

    def chat(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> dict[str, Any]:
        body = {
            "model": self.model,
            "messages": messages,
            "tools": tools,
            "stream": False,
            "options": {"temperature": 0.1, "seed": self.seed, "num_ctx": 8192},
        }
        request = urllib.request.Request(
            f"{self.host.rstrip('/')}/api/chat",
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                payload = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:300]
            raise RuntimeError(
                f"Ollama chat failed (HTTP {exc.code}): {detail}. Is `ollama pull {self.model}` done?"
            ) from exc
        except urllib.error.URLError as exc:
            raise RuntimeError(f"Ollama unreachable at {self.host}: {exc.reason}") from exc
        message = payload.get("message")
        if not isinstance(message, dict):
            raise RuntimeError("Ollama returned no message")
        return message


# --------------------------------------------------------------------------- #
# Assistant loop                                                              #
# --------------------------------------------------------------------------- #


@dataclass
class ToolTrace:
    round: int
    tool: str
    arguments: dict[str, Any]
    ok: bool
    ms: int
    result_preview: str


@dataclass
class Answer:
    text: str
    tool_calls: list[ToolTrace] = field(default_factory=list)
    rounds: int = 0
    elapsed_ms: int = 0


class VayuAssistant:
    def __init__(self, rpc: RPCTransport, llm: OllamaTransport, *, max_rounds: int = MAX_TOOL_ROUNDS):
        self.rpc = rpc
        self.llm = llm
        self.max_rounds = max_rounds

    def _execute(self, name: str, raw_arguments: Any) -> tuple[bool, dict[str, Any]]:
        try:
            _, rpc_name, payload = validate_tool_call(name, raw_arguments)
        except ToolArgumentError as exc:
            return False, {"error": "invalid_tool_call", "detail": str(exc)}
        try:
            result = self.rpc.call(rpc_name, payload)
        except Exception as exc:  # surfaced to the model, never raised to the user
            return False, {"error": "tool_failed", "detail": str(exc)[:300]}
        if isinstance(result, dict) and result.get("error"):
            return False, result
        return True, result if isinstance(result, dict) else {"result": result}

    def ask(self, question: str) -> Answer:
        started = time.perf_counter()
        messages: list[dict[str, Any]] = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": question.strip()},
        ]
        trace: list[ToolTrace] = []
        rounds = 0
        for round_index in range(1, self.max_rounds + 1):
            rounds = round_index
            message = self.llm.chat(messages, TOOLS)
            tool_calls = message.get("tool_calls") or []
            assistant_text = message.get("content") or ""
            if not tool_calls:
                return Answer(
                    text=assistant_text.strip() or "The model returned an empty answer.",
                    tool_calls=trace,
                    rounds=rounds,
                    elapsed_ms=int((time.perf_counter() - started) * 1000),
                )
            messages.append({"role": "assistant", "content": assistant_text, "tool_calls": tool_calls})
            for call in tool_calls:
                function = call.get("function") or {}
                name = str(function.get("name") or "")
                raw_args = function.get("arguments")
                args_for_trace = raw_args if isinstance(raw_args, dict) else {"raw": raw_args}
                t0 = time.perf_counter()
                ok, payload = self._execute(name, raw_args)
                preview = json.dumps(payload, separators=(",", ":"))[:240]
                trace.append(
                    ToolTrace(
                        round=round_index,
                        tool=name or "(none)",
                        arguments=args_for_trace,
                        ok=ok,
                        ms=int((time.perf_counter() - t0) * 1000),
                        result_preview=preview,
                    )
                )
                messages.append(
                    {
                        "role": "tool",
                        "tool_name": name,
                        "content": json.dumps(payload, separators=(",", ":")),
                    }
                )
            messages.append(
                {
                    "role": "system",
                    "content": "Use the tool results above. If a tool returned an error, recover or explain what is missing. Answer now in at most four sentences.",
                }
            )
        return Answer(
            text="I could not finish checking the atlas data within the tool budget. Try a narrower question, such as 'What is Delhi's PM2.5 right now?'.",
            tool_calls=trace,
            rounds=rounds,
            elapsed_ms=int((time.perf_counter() - started) * 1000),
        )


# --------------------------------------------------------------------------- #
# Offline selftest                                                            #
# --------------------------------------------------------------------------- #


class _FakeRPC:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.fixtures: dict[str, dict[str, Any]] = {
            "assistant_national_pulse": {
                "kind": "national_pulse",
                "at": "2026-12-27T16:00:00Z",
                "cities_reporting": 40,
                "median_pm25": 56.6,
                "max_pm25": 163.0,
                "worst_city_name": "Kolkata",
            },
            "assistant_top_cities": {
                "kind": "top_cities",
                "cities": [{"rank": 1, "city": "Kolkata", "pm25": 163.0}, {"rank": 2, "city": "Amritsar", "pm25": 157.0}],
            },
            "assistant_city_snapshot": {
                "kind": "city_snapshot",
                "city": {"id": "delhi", "name": "Delhi"},
                "latest_observation": {"ts": "2026-12-27T16:00:00Z", "pm25": 94.0, "wind_speed": 1.5},
                "fires_within_150km_24h": {"detections_24h": 4, "total_frp_24h": 18.0},
            },
            "assistant_city_history": {"kind": "city_history", "city": {"id": "delhi"}, "points": [{"ts": "2026-12-27T16:00:00Z", "pm25": 94.0}]},
            "assistant_fires_near": {"kind": "fires_near", "city": {"id": "delhi"}, "count": 4, "total_frp": 18.0, "detections": []},
        }

    def call(self, function: str, payload: dict[str, Any]) -> dict[str, Any]:
        self.calls.append((function, payload))
        return self.fixtures[function]


class _ScriptedLLM:
    """Plays back a fixed sequence of assistant messages so the loop can be tested offline."""

    def __init__(self, script: list[dict[str, Any]]) -> None:
        self.script = list(script)
        self.seen: list[list[dict[str, Any]]] = []

    def chat(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> dict[str, Any]:
        assert [t["function"]["name"] for t in tools] == TOOL_NAMES
        self.seen.append([dict(m) for m in messages])
        if not self.script:
            return {"role": "assistant", "content": "No script left."}
        return self.script.pop(0)


def _call(name: str, arguments: Any, *, id_: str = "c1") -> dict[str, Any]:
    return {"id": id_, "type": "function", "function": {"name": name, "arguments": arguments}}


def run_selftest() -> int:
    passed = 0

    def check(label: str, condition: bool) -> None:
        nonlocal passed
        if not condition:
            raise AssertionError(f"selftest failed: {label}")
        passed += 1
        print(f"  ok  {label}")

    # Validation table.
    _, fn, payload = validate_tool_call("top_cities", {"limit": 999})
    check("clamps limit to 40", fn == "assistant_top_cities" and payload == {"p_limit": 40})
    _, _, payload = validate_tool_call("fires_near", {"city": " Delhi ", "radius_km": -5, "hours": 500})
    check("clamps radius/hours and trims city", payload == {"p_city": "Delhi", "p_radius_km": 25, "p_hours": 72})
    _, _, payload = validate_tool_call("city_history", '{"city": "delhi", "hours": "24"}')
    check("parses JSON-string arguments from Ollama", payload == {"p_city": "delhi", "p_hours": 24})
    for bad_name, bad_args, label in [
        ("raw_sql", {"sql": "select 1"}, "rejects unknown tool names"),
        ("city_snapshot", {"city": "Delhi'; drop table cities;--"}, "rejects non-name city strings"),
        ("top_cities", {"limit": 5, "order": "desc"}, "rejects unexpected keys"),
        ("national_pulse", {"limit": 1}, "rejects arguments on parameterless tools"),
        ("top_cities", {"limit": True}, "rejects boolean as integer"),
    ]:
        try:
            validate_tool_call(bad_name, bad_args)
        except ToolArgumentError:
            check(label, True)
        else:
            check(label, False)

    # Loop: tool call -> tool message -> final answer.
    rpc = _FakeRPC()
    llm = _ScriptedLLM(
        [
            {"role": "assistant", "content": "", "tool_calls": [_call("city_snapshot", {"city": "Delhi"})]},
            {"role": "assistant", "content": "Delhi's modelled PM2.5 is 94 ug/m3 at 16:00 UTC, in the Poor band."},
        ]
    )
    answer = VayuAssistant(rpc, llm).ask("How is Delhi?")
    check("executes the fixed RPC with a typed payload", rpc.calls == [("assistant_city_snapshot", {"p_city": "Delhi"})])
    check("feeds the result back as a tool role", any(m.get("role") == "tool" and '"latest_observation"' in m.get("content", "") for m in llm.seen[1]))
    check("returns the final answer with trace", "94" in answer.text and answer.tool_calls[0].ok and answer.rounds == 2)

    # Loop: bad tool name -> error is fed back, model recovers with top_cities.
    rpc = _FakeRPC()
    llm = _ScriptedLLM(
        [
            {"role": "assistant", "content": "", "tool_calls": [_call("raw_sql", {"sql": "select * from cities"})]},
            {"role": "assistant", "content": "", "tool_calls": [_call("top_cities", {"limit": 3}, id_="c2")]},
            {"role": "assistant", "content": "Kolkata leads with 163 ug/m3 (modelled)."},
        ]
    )
    answer = VayuAssistant(rpc, llm).ask("Worst cities?")
    check("invalid tool never reaches the RPC layer", all(fn == "assistant_top_cities" for fn, _ in rpc.calls))
    check("invalid call is recorded as failed", answer.tool_calls[0].ok is False and "invalid_tool_call" in answer.tool_calls[0].result_preview)
    check("model recovers on the next round", answer.tool_calls[1].ok and "Kolkata" in answer.text)

    # Loop: unknown city error from SQL is returned to the model.
    class UnknownCityRPC(_FakeRPC):
        def call(self, function: str, payload: dict[str, Any]) -> dict[str, Any]:
            self.calls.append((function, payload))
            return {"kind": "city_snapshot", "error": "unknown_city"}

    rpc = UnknownCityRPC()
    llm = _ScriptedLLM(
        [
            {"role": "assistant", "content": "", "tool_calls": [_call("city_snapshot", {"city": "Atlantis"})]},
            {"role": "assistant", "content": "Atlantis is not one of the atlas cities."},
        ]
    )
    answer = VayuAssistant(rpc, llm).ask("How is Atlantis?")
    check("unknown_city is surfaced as a failed trace", answer.tool_calls[0].ok is False and "unknown_city" in answer.tool_calls[0].result_preview)

    # Loop: transport failure does not crash the assistant.
    class BrokenRPC(_FakeRPC):
        def call(self, function: str, payload: dict[str, Any]) -> dict[str, Any]:
            raise RuntimeError("Supabase unreachable: offline")

    llm = _ScriptedLLM(
        [
            {"role": "assistant", "content": "", "tool_calls": [_call("national_pulse", {})]},
            {"role": "assistant", "content": "I cannot reach the atlas data right now."},
        ]
    )
    answer = VayuAssistant(BrokenRPC(), llm).ask("National pulse?")
    check("transport failure is reported, not raised", answer.tool_calls[0].ok is False and "tool_failed" in answer.tool_calls[0].result_preview)

    # Loop: tool budget is enforced.
    rpc = _FakeRPC()
    llm = _ScriptedLLM([{"role": "assistant", "content": "", "tool_calls": [_call("national_pulse", {})]} for _ in range(10)])
    answer = VayuAssistant(rpc, llm, max_rounds=2).ask("Loop forever")
    check("stops after max_rounds", answer.rounds == 2 and len(answer.tool_calls) == 2)

    # Tool schemas stay valid JSON Schema objects.
    check("every tool declares object parameters", all(t["function"]["parameters"]["type"] == "object" for t in TOOLS))
    print(f"selftest: {passed} checks passed")
    return 0


# --------------------------------------------------------------------------- #
# CLI                                                                         #
# --------------------------------------------------------------------------- #


def _build_live(env: dict[str, str] | None = None) -> VayuAssistant:
    env = env or os.environ
    url = (env.get("SUPABASE_URL") or "").strip()
    key = (env.get("SUPABASE_ANON_KEY") or "").strip()
    if not url or not key:
        raise SystemExit("Set SUPABASE_URL and SUPABASE_ANON_KEY in the environment first.")
    if "service_role" in key or env.get("SUPABASE_SERVICE_ROLE_KEY") == key:
        raise SystemExit("Refusing to run: SUPABASE_ANON_KEY looks like a service-role key.")
    rpc = SupabaseRPC(url=url, anon_key=key)
    llm = OllamaChat(
        host=env.get("OLLAMA_HOST", "http://127.0.0.1:11434"),
        model=env.get("OLLAMA_MODEL", "qwen2.5:7b-instruct"),
        timeout=float(env.get("OLLAMA_TIMEOUT", "120")),
    )
    return VayuAssistant(rpc=rpc, llm=llm)


def _print_answer(answer: Answer, as_json: bool) -> None:
    if as_json:
        print(
            json.dumps(
                {
                    "answer": answer.text,
                    "rounds": answer.rounds,
                    "elapsed_ms": answer.elapsed_ms,
                    "tool_calls": [trace.__dict__ for trace in answer.tool_calls],
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return
    for trace in answer.tool_calls:
        mark = "ok" if trace.ok else "!!"
        print(f"  [{mark}] {trace.tool}({json.dumps(trace.arguments, ensure_ascii=False)}) {trace.ms} ms")
    print(answer.text)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="VAYU local assistant (Ollama + fixed Supabase RPCs)")
    parser.add_argument("--question", "-q", help="Ask one question and exit")
    parser.add_argument("--json", action="store_true", help="Print the answer and tool trace as JSON")
    parser.add_argument("--list-tools", action="store_true", help="Print the tool contract and exit")
    parser.add_argument("--selftest", action="store_true", help="Run offline checks (no network) and exit")
    args = parser.parse_args(argv)

    if args.list_tools:
        print(json.dumps(TOOLS, indent=2))
        return 0
    if args.selftest:
        return run_selftest()

    try:
        assistant = _build_live()
    except SystemExit as exc:
        print(str(exc), file=sys.stderr)
        return 2

    if args.question:
        _print_answer(assistant.ask(args.question), args.json)
        return 0

    print("VAYU assistant — ask about Indian air quality and fires. Ctrl+C to leave.")
    try:
        while True:
            question = input("\nyou> ").strip()
            if not question:
                continue
            if question.lower() in {"exit", "quit", ":q"}:
                return 0
            _print_answer(assistant.ask(question), args.json)
    except (KeyboardInterrupt, EOFError):
        print()
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
