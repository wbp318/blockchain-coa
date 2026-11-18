"""The consistency checks of protocol 6.7 (`results.consistency`), informational only.

Each runs only when the values it needs are present:
- totalDelta9Thc = delta9Thc + 0.877 x thca, and totalCbd = cbd + 0.877 x cbda, within rounding
  of the reported precision: the difference may be up to half a unit in the last reported place
  of each of the three values (the acid's scaled by 0.877), all three in one unit;
- an analyte with a limit and a numeric value (qualifier eq or gt, in the limit's unit) has a
  status consistent with it, a limit being the most allowed;
- a panel's status is fail if any of its analytes fails;
- report.result is fail if any panel fails.
totalThc is not checked, because states define it differently. The last check always has what
it needs, so the outcome is pass or warn."""

from decimal import Decimal

FACTOR = Decimal("0.877")
PAIRS = (("totalDelta9Thc", "delta9Thc", "thca"), ("totalCbd", "cbd", "cbda"))


def _half_unit(text):
    places = len(text.split(".")[1]) if "." in text else 0
    return Decimal(5).scaleb(-(places + 1))


def check(record):
    """(outcome, problems): pass, or warn with the problems found."""
    results = record["results"]
    summary = results.get("summary", {})
    problems = []

    for total, neutral, acid in PAIRS:
        q = [summary.get(k) for k in (total, neutral, acid)]
        if not all(q) or len({x["unit"] for x in q}) != 1:
            continue
        t, n, a = (x["value"] for x in q)
        expected = Decimal(n) + FACTOR * Decimal(a)
        tolerance = _half_unit(t) + _half_unit(n) + FACTOR * _half_unit(a)
        if abs(Decimal(t) - expected) > tolerance:
            problems.append(f"{total} {t} is not {neutral} + 0.877 x {acid} = {expected}")

    for p in results["panels"]:
        analytes = p.get("analytes", [])
        for a in analytes:
            limit = a.get("limit")
            if not limit or a["qualifier"] not in ("eq", "gt") or "status" not in a or a.get("unit") != limit["unit"]:
                continue
            over = Decimal(a["value"]) > Decimal(limit["value"])
            at_or_over = Decimal(a["value"]) >= Decimal(limit["value"])
            if a["qualifier"] == "eq" and a["status"] != ("fail" if over else "pass"):
                problems.append(f"{p['code']}: {a['name']} {a['value']} against limit {limit['value']} is not {a['status']}")
            if a["qualifier"] == "gt" and at_or_over and a["status"] != "fail":
                problems.append(f"{p['code']}: {a['name']} above {a['value']} exceeds limit {limit['value']} but is not fail")
        if any(a.get("status") == "fail" for a in analytes) and p["status"] != "fail":
            problems.append(f"{p['code']}: an analyte fails but the panel is {p['status']}")

    if any(p["status"] == "fail" for p in results["panels"]) and record["report"]["result"] != "fail":
        problems.append(f"a panel fails but report.result is {record['report']['result']}")

    return ("warn" if problems else "pass"), problems
