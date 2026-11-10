"""python -m pyverify bundle <bundle.json> [--file <coa.pdf>] --rpc <url> [--rpc <url>]
                       [--chain <id> --registry <address> --issuer <id>]

Without --chain, --registry, and --issuer the issuer is taken from the record itself; that is
only meaningful for a bundle you already trust the origin of (first cut, plan P3.5)."""

import argparse
import json
import sys

from .canonical import ProtocolError, parse_json_bytes
from .chain import Endpoint
from .verify import VERDICT_WORDS, verify_bundle

EXIT = {"VALID": 0, "VALID_SUPERSEDED": 10, "REVOKED": 11, "PENDING": 12, "INVALID": 20, "NOT_FOUND": 21, "ERROR": 30}


def main(argv=None):
    p = argparse.ArgumentParser(prog="pyverify", description="Independent Verified COA verifier")
    sub = p.add_subparsers(dest="command", required=True)
    b = sub.add_parser("bundle", help="verify a COA bundle")
    b.add_argument("bundle")
    b.add_argument("--file")
    b.add_argument("--rpc", action="append", required=True)
    b.add_argument("--chain", type=int)
    b.add_argument("--registry")
    b.add_argument("--issuer", type=int)
    b.add_argument("--json", action="store_true")
    a = p.parse_args(argv)

    with open(a.bundle, "rb") as f:
        raw = f.read()
    try:
        bundle = parse_json_bytes(raw)
    except ProtocolError as e:
        print(f"INVALID: {VERDICT_WORDS['INVALID']}\n  bundle.schema  {e}")
        return EXIT["INVALID"]

    if a.chain is not None and a.registry and a.issuer is not None:
        trusted = {"chainId": a.chain, "registry": a.registry, "issuerId": a.issuer}
    else:
        trusted = (bundle.get("record") or {}).get("issuer") if isinstance(bundle, dict) else None
        if not isinstance(trusted, dict):
            print("ERROR: no issuer to verify against; give --chain, --registry, --issuer", file=sys.stderr)
            return EXIT["ERROR"]

    file_bytes = None
    if a.file:
        with open(a.file, "rb") as f:
            file_bytes = f.read()

    result = verify_bundle(bundle, trusted, [Endpoint(u) for u in a.rpc], file_bytes)
    if a.json:
        print(json.dumps(result, indent=2))
    else:
        print(f"{result['verdict']}: {VERDICT_WORDS[result['verdict']]}")
        if "error" in result:
            print(f"  {result['error']}")
        for c in result["checks"]:
            mark = "pass" if c["outcome"] == "pass" else "FAIL"
            print(f"  {mark}  {c['id']}" + (f"  {c['detail']}" if c.get("detail") else ""))
    return EXIT[result["verdict"]]


if __name__ == "__main__":
    sys.exit(main())
