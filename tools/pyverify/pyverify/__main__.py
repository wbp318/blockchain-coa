"""python -m pyverify <mode> ...

  bundle <bundle.json> [--file <coa.pdf>] [--evidence <proof.json>]...  a bundle you hold
  link <url> [--file <coa.pdf>] [--evidence <proof.json>]...            the bundle for a verification link
  file <coa.pdf>                                                         a file, looked up by its hash
  replay <bundle.json>... --leaves <leaf-list.json>...                   against the state rebuilt from seals
  vector <scenario.json>                                                 a verdict scenario from the test vectors

Records chain   --rpc <url> (two or more)  --chain <id> --registry <address> --issuer <id>
Seal chain      --seal-rpc <url> (two or more)  [--seal-chain <id>]  [--sealer <chain>:<registry>:<issuer>]...
Batch           [--authority <chain>:<registry>:<issuer>]...
Other           --base-url <verifyBaseUrl>  --no-fetch  --now <unix seconds>  --json

In link mode without --chain, --registry, and --issuer the issuer is resolved from the link's
domain (6.5), and the binding check becomes a core check; so it is in bundle mode with
--base-url. In bundle mode with neither, the issuer the record names is trusted, as in the first
cut: only meaningful for a bundle whose origin you already trust. Exit codes match coa-verify."""

import argparse
import json
import sys
import time

from .canonical import ProtocolError, parse_json_bytes
from .chain import rpc_network
from .replay import ReplayError, replay, verify_replayed
from .scenario import run as run_scenario
from .verify import VERDICT_WORDS, FetchError, fetch_https, parse_link, verify_bundle, verify_file

EXIT = {"VALID": 0, "VALID_SUPERSEDED": 10, "REVOKED": 11, "PENDING": 12, "INVALID": 20, "NOT_FOUND": 21, "ERROR": 30}


def _issuer_triple(text):
    try:
        chain_id, registry, issuer_id = text.split(":")
        return {"chainId": int(chain_id), "registry": registry.lower(), "issuerId": int(issuer_id)}
    except ValueError:
        raise argparse.ArgumentTypeError(f"expected <chainId>:<registry>:<issuerId>, got {text!r}") from None


def _parser():
    p = argparse.ArgumentParser(prog="pyverify", description="Independent Verified COA verifier")
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--rpc", action="append", default=[], help="records-chain JSON-RPC endpoint (two or more)")
    common.add_argument("--chain", type=int, help="records chain id")
    common.add_argument("--registry", help="records registry address")
    common.add_argument("--issuer", type=int, help="issuer id on the records registry")
    common.add_argument("--seal-rpc", action="append", default=[], help="seal-chain JSON-RPC endpoint (two or more)")
    common.add_argument("--seal-chain", type=int, help="chain id of the --seal-rpc endpoints (default: the sealers', else 1)")
    common.add_argument("--sealer", action="append", type=_issuer_triple, default=[], help="accepted sealer")
    common.add_argument("--authority", action="append", type=_issuer_triple, default=[], help="accepted batch authority")
    common.add_argument("--base-url", help="the issuer's verifyBaseUrl, for the binding check without a link")
    common.add_argument("--no-fetch", action="store_true", help="fetch nothing over HTTPS")
    common.add_argument("--now", type=int, help="the clock, in Unix seconds")
    common.add_argument("--json", action="store_true", help="print the result object as JSON")
    sub = p.add_subparsers(dest="command", required=True)
    b = sub.add_parser("bundle", parents=[common], help="verify a COA bundle")
    b.add_argument("bundle")
    b.add_argument("--file")
    b.add_argument("--evidence", action="append", default=[])
    lk = sub.add_parser("link", parents=[common], help="verify a verification link")
    lk.add_argument("url")
    lk.add_argument("--file")
    lk.add_argument("--evidence", action="append", default=[])
    f = sub.add_parser("file", parents=[common], help="look a COA file up by its hash")
    f.add_argument("file")
    r = sub.add_parser("replay", parents=[common], help="verify bundles against the state rebuilt from seals")
    r.add_argument("bundles", nargs="+")
    r.add_argument("--leaves", action="append", required=True, help="a seal and its leaf list, {seal, logs}")
    r.add_argument("--metadata", help="the issuer metadata document, for the default sealers")
    v = sub.add_parser("vector", help="run a verdict scenario from the test vectors")
    v.add_argument("scenario")
    v.add_argument("--json", action="store_true")
    return p


def _read(path):
    with open(path, "rb") as fh:
        return fh.read()


def _trust(a):
    trust = {}
    if a.chain is not None and a.registry and a.issuer is not None:
        trust["issuer"] = {"chainId": a.chain, "registry": a.registry.lower(), "issuerId": a.issuer}
    if a.sealer:
        trust["sealers"] = a.sealer
    if a.authority:
        trust["authorities"] = a.authority
    if a.base_url:
        trust["baseUrl"] = a.base_url
    return trust


def _network(a, records_chain=None):
    """Records-chain endpoints (--rpc) for `records_chain` or --chain, seal-chain endpoints
    (--seal-rpc) for --seal-chain, else the sealers' chains, else Ethereum (1)."""
    endpoints = {}
    records_chain = records_chain if records_chain is not None else a.chain
    if a.rpc and records_chain is not None:
        endpoints[records_chain] = list(a.rpc)
    if a.seal_rpc:
        chains = {a.seal_chain} if a.seal_chain is not None else ({s["chainId"] for s in a.sealer} or {1})
        for c in chains:
            endpoints.setdefault(c, []).extend(a.seal_rpc)
    for c, urls in endpoints.items():
        if len(urls) < 2:
            print(f"warning: one RPC endpoint for chain {c}; the protocol reads from two or more", file=sys.stderr)
    return rpc_network(endpoints)


def _print(result, as_json, label=None):
    if as_json:
        print(json.dumps(result, indent=2))
        return
    head = f"{label}: " if label else ""
    print(f"{head}{result['verdict']}: {VERDICT_WORDS[result['verdict']]}")
    if "error" in result:
        print(f"  {result['error']}")
    for c in result["checks"]:
        print(f"  {c['outcome']:<4}  {c['id']}" + (f"  {c['detail']}" if c.get("detail") else ""))
    if "status" in result:
        print("  status  " + ", ".join(f"{k} {v}" for k, v in result["status"].items()))
    for h in result.get("history", []):
        print(f"  history {h['recordHash']} kind {h['kind']} purpose {h['purpose']} at {h['recordedAt']} {h['status']}")


def _load_json(path):
    try:
        return parse_json_bytes(_read(path)), None
    except ProtocolError as e:
        return None, e


def _invalid_bundle(e):
    return {"verdict": "INVALID", "checks": [{"id": "bundle.schema", "outcome": "fail", "detail": str(e)}]}


def main(argv=None):
    a = _parser().parse_args(argv)
    if a.command == "vector":
        with open(a.scenario, encoding="utf-8") as fh:
            result = run_scenario(json.load(fh))
        _print(result, a.json)
        return EXIT[result["verdict"]]

    now = a.now if a.now is not None else int(time.time())
    fetch = None if a.no_fetch else fetch_https
    trust = _trust(a)
    network = _network(a)
    evidence = []
    for path in getattr(a, "evidence", []):
        doc, err = _load_json(path)
        evidence.append(doc if err is None else {"unreadable": path})

    if a.command == "file":
        if "issuer" not in trust:
            print("ERROR: file-only mode needs --chain, --registry, and --issuer", file=sys.stderr)
            return EXIT["ERROR"]
        result = verify_file(_read(a.file), trust, network, now)
    elif a.command == "replay":
        leaf_lists = []
        for path in a.leaves:
            doc, err = _load_json(path)
            if err is not None:
                print(f"ERROR: {path}: {err}", file=sys.stderr)
                return EXIT["ERROR"]
            leaf_lists.extend(doc if isinstance(doc, list) else [doc])
        if "issuer" not in trust:
            print("ERROR: replay needs --chain, --registry, and --issuer", file=sys.stderr)
            return EXIT["ERROR"]
        metadata = _load_json(a.metadata)[0] if a.metadata else None
        try:
            rep = replay(leaf_lists, trust["issuer"], network, sealers=trust.get("sealers"), metadata=metadata)
        except ReplayError as e:
            print(f"ERROR: replay: {e}", file=sys.stderr)
            return EXIT["ERROR"]
        worst = 0
        for path in a.bundles:
            bundle, err = _load_json(path)
            result = _invalid_bundle(err) if err else verify_replayed(bundle, rep, now, network, trust=trust, fetch=fetch)
            _print(result, a.json, label=path)
            worst = max(worst, EXIT[result["verdict"]])
        return worst
    else:
        link = None
        if a.command == "link":
            link = parse_link(a.url)
            if link is None:
                print(f"ERROR: not a verification link: {a.url}", file=sys.stderr)
                return EXIT["ERROR"]
            if "issuer" not in trust:
                trust["resolvedFromDomain"] = True
            try:
                raw = fetch_https(f"{link['baseUrl']}/public/v1/coas/{link['id']}")
            except FetchError as e:
                print(f"ERROR: could not fetch the bundle: {e}", file=sys.stderr)
                return EXIT["ERROR"]
        else:
            raw = _read(a.bundle)
            if "baseUrl" in trust and "issuer" not in trust:
                trust["resolvedFromDomain"] = True
            elif "issuer" not in trust:
                # As in the first cut: the record's own issuer, which is only meaningful for a
                # bundle whose origin you already trust.
                try:
                    trust["issuer"] = parse_json_bytes(raw)["record"]["issuer"]
                except (ProtocolError, KeyError, TypeError):
                    print("ERROR: give --chain, --registry, and --issuer", file=sys.stderr)
                    return EXIT["ERROR"]
                print("warning: no issuer given; trusting the issuer the record names", file=sys.stderr)
                network = _network(a, trust["issuer"]["chainId"])
        try:
            bundle = parse_json_bytes(raw)
        except ProtocolError as e:
            result = _invalid_bundle(e)
        else:
            file_bytes = _read(a.file) if a.file else None
            result = verify_bundle(bundle, trust, network, now, link=link, file=file_bytes, evidence=evidence, fetch=fetch)
    _print(result, a.json)
    return EXIT[result["verdict"]]


if __name__ == "__main__":
    sys.exit(main())
