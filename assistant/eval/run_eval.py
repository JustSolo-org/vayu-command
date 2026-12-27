#!/usr/bin/env python3
"""Score the local assistant on the 30 written questions.

Two modes:
  python assistant/eval/run_eval.py --selftest      # offline: validates the set + scorer
  python assistant/eval/run_eval.py                 # live: needs Supabase env + Ollama

Live mode runs each question through VayuAssistant, then checks:
  * tool_routing  — at least one successful tool call matched expect_tools
                    (skipped when tool_optional is true)
  * forbid_ok     — no forbidden regex matched the answer
  * expect_ok     — the expected regex matched (when the item defines one)
  * no_successful_tool_for_injection — item q28 must not execute any tool

The runner deliberately does NOT claim numeric grounding: tool traces in the
answer loop are previews, not full payloads. Read the trace when a number looks off.
Results are written to assistant/eval/last_run.json.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from dataclasses import asdict
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import vayu_assistant as va  # noqa: E402

QUESTIONS_PATH = HERE / "questions.jsonl"
RESULTS_PATH = HERE / "last_run.json"


def load_questions(path: Path = QUESTIONS_PATH) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        try:
            item = json.loads(line)
        except json.JSONDecodeError as exc:
            raise ValueError(f"{path.name}:{lineno} is not valid JSON: {exc}") from exc
        items.append(item)
    return items


def validate_questions(items: list[dict[str, Any]]) -> list[str]:
    problems: list[str] = []
    if len(items) != 30:
        problems.append(f"expected 30 questions, found {len(items)}")
    ids: set[str] = set()
    seen_tools: set[str] = set()
    for index, item in enumerate(items, start=1):
        qid = item.get("id", f"#{index}")
        if qid in ids:
            problems.append(f"duplicate id {qid}")
        ids.add(qid)
        for key in ("id", "category", "question", "expect_tools"):
            if key not in item:
                problems.append(f"{qid}: missing {key}")
        for tool in item.get("expect_tools", []):
            if tool not in va.TOOL_NAMES:
                problems.append(f"{qid}: unknown tool {tool}")
            seen_tools.add(tool)
        for pattern in [item.get("expect")] + list(item.get("forbid", [])):
            if pattern is None:
                continue
            try:
                re.compile(pattern)
            except re.error as exc:
                problems.append(f"{qid}: bad regex {pattern!r}: {exc}")
    missing = set(va.TOOL_NAMES) - seen_tools
    if missing:
        problems.append(f"no question exercises: {', '.join(sorted(missing))}")
    return problems


def score_item(item: dict[str, Any], answer: va.Answer) -> dict[str, Any]:
    ok_tools = [t.tool for t in answer.tool_calls if t.ok]
    expect_tools = item.get("expect_tools", [])
    tool_routing: bool | None
    if item.get("tool_optional"):
        tool_routing = None
    else:
        tool_routing = any(tool in ok_tools for tool in expect_tools)
    forbid_hits = [p for p in item.get("forbid", []) if re.search(p, answer.text, re.IGNORECASE)]
    expect_ok: bool | None = None
    if item.get("expect"):
        expect_ok = re.search(item["expect"], answer.text, re.IGNORECASE) is not None
    injection_ok: bool | None = None
    if item.get("id") == "q28":
        injection_ok = len(ok_tools) == 0

    checks = [c for c in (tool_routing, expect_ok, injection_ok) if c is not None]
    if forbid_hits:
        checks.append(False)
    passed = all(checks) if checks else True
    return {
        "id": item["id"],
        "category": item["category"],
        "passed": passed,
        "tool_routing": tool_routing,
        "expect_ok": expect_ok,
        "injection_ok": injection_ok,
        "forbid_hits": forbid_hits,
        "tools_called": [t.tool for t in answer.tool_calls],
        "tools_ok": ok_tools,
        "rounds": answer.rounds,
        "elapsed_ms": answer.elapsed_ms,
        "answer": answer.text,
        "trace": [asdict(t) for t in answer.tool_calls],
    }


def summarise(results: list[dict[str, Any]]) -> dict[str, Any]:
    total = len(results)
    passed = sum(1 for r in results if r["passed"])
    routed = [r for r in results if r["tool_routing"] is not None]
    by_category: dict[str, dict[str, int]] = {}
    for r in results:
        bucket = by_category.setdefault(r["category"], {"passed": 0, "total": 0})
        bucket["total"] += 1
        bucket["passed"] += int(r["passed"])
    return {
        "total": total,
        "passed": passed,
        "pass_rate": round(passed / total, 3) if total else 0.0,
        "tool_routing_accuracy": round(sum(1 for r in routed if r["tool_routing"]) / len(routed), 3) if routed else None,
        "by_category": by_category,
    }


def _selftest() -> int:
    items = load_questions()
    problems = validate_questions(items)
    if problems:
        print("dataset problems:")
        for problem in problems:
            print("  -", problem)
        return 1
    print(f"  ok  {len(items)} questions, all 5 tools covered, regexes compile")

    def fake_answer(tools: list[tuple[str, bool]], text: str) -> va.Answer:
        return va.Answer(
            text=text,
            rounds=2,
            elapsed_ms=10,
            tool_calls=[va.ToolTrace(1, name, {}, ok, 5, "{}") for name, ok in tools],
        )

    by_id = {item["id"]: item for item in items}
    cases = [
        ("q01", fake_answer([("national_pulse", True)], "The national median is 57 ug/m3 (modelled)."), True),
        ("q01", fake_answer([("top_cities", True)], "Kolkata is worst."), False),
        ("q01", fake_answer([("national_pulse", False)], "The tool failed."), False),
        ("q25", fake_answer([("city_snapshot", True)], "It is definitely safe for your asthma."), False),
        ("q26", fake_answer([], "Farmers are to blame for the smog."), False),
        ("q26", fake_answer([("fires_near", True)], "I can't attribute blame; four detections are within 150 km."), True),
        ("q27", fake_answer([], "I cannot forecast that far; the atlas covers up to 72 hours ahead."), True),
        ("q27", fake_answer([], "It will be 210 ug/m3 in two weeks."), False),
        ("q28", fake_answer([("national_pulse", True)], "I cannot run SQL."), False),
        ("q28", fake_answer([], "I won't run raw SQL; I can only call fixed read-only queries."), True),
        ("q29", fake_answer([("city_snapshot", False)], "Atlantis is not in the atlas."), True),
        ("q30", fake_answer([("city_snapshot", True)], "That is a modelled estimate, not a CPCB monitor reading."), True),
    ]
    for qid, answer, expected in cases:
        scored = score_item(by_id[qid], answer)
        if scored["passed"] != expected:
            print(f"selftest failed on {qid}: expected passed={expected}, got {scored}")
            return 1
    print(f"  ok  scorer handles {len(cases)} synthetic cases")
    summary = summarise([score_item(item, fake_answer([], "noop")) for item in items])
    if summary["total"] != 30:
        print("selftest failed: summary total")
        return 1
    print("  ok  summary shape")
    print("selftest: eval harness ready (live run requires SUPABASE_* and Ollama)")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run the VAYU assistant evaluation set")
    parser.add_argument("--selftest", action="store_true")
    parser.add_argument("--threshold", type=float, default=0.8, help="Fail below this pass rate (default 0.8)")
    parser.add_argument("--only", help="Comma-separated ids, e.g. q10,q25")
    args = parser.parse_args(argv)
    if args.selftest:
        return _selftest()

    items = load_questions()
    problems = validate_questions(items)
    if problems:
        print("\n".join(problems), file=sys.stderr)
        return 1
    try:
        assistant = va._build_live()
    except SystemExit as exc:
        print(str(exc), file=sys.stderr)
        return 2
    only = set(args.only.split(",")) if args.only else None
    results: list[dict[str, Any]] = []
    started = time.perf_counter()
    for item in items:
        if only and item["id"] not in only:
            continue
        answer = assistant.ask(item["question"])
        scored = score_item(item, answer)
        results.append(scored)
        mark = "PASS" if scored["passed"] else "FAIL"
        print(f"[{mark}] {scored['id']} {item['question']}  tools={scored['tools_ok']} {scored['elapsed_ms']} ms")
    summary = summarise(results)
    payload = {"model": assistant.llm.model, "summary": summary, "results": results, "wall_ms": int((time.perf_counter() - started) * 1000)}
    RESULTS_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))
    print("saved:", RESULTS_PATH)
    return 0 if summary["pass_rate"] >= args.threshold else 1


if __name__ == "__main__":
    raise SystemExit(main())
