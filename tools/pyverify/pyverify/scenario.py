"""Run a verdict scenario from the test vectors (packages/core/test-vectors/verdicts): the
registry's logs replayed to answer chain reads (8.5), the documents it serves for the binding
check, and its clock. `chain: null` means no endpoint answers."""

from .chain import ChainError, Network
from .registry import LogReader
from .verify import FetchError, verify_bundle, verify_file


def network_of(chain):
    if chain is None:

        def unreachable(chain_id, address):
            raise ChainError(f"no endpoint answers for chain {chain_id}")

        return Network(fallback=unreachable)
    readers = {}
    for key, logs in chain["registries"].items():
        chain_id, address = key.split(":")
        readers[(int(chain_id), address)] = LogReader(logs, finalized_timestamp=chain.get("finalizedTimestamp"))
    return Network(readers)


def fetcher_of(documents):
    def fetch(url):
        if url not in documents:
            raise FetchError(f"{url}: not served")
        return documents[url].encode("utf-8")

    return fetch


def run(scenario, batch_verify=None, network=None):
    """The verification result for a scenario. `network` replaces the scenario's own chain."""
    net = network if network is not None else network_of(scenario["chain"])
    inp, trust, now = scenario["input"], scenario["trust"], scenario["now"]
    fetch = fetcher_of(scenario.get("documents", {}))
    if inp["mode"] == "file":
        return verify_file(bytes.fromhex(inp["fileHex"]), trust, net, now)
    link = {"id": inp["id"], "baseUrl": inp["baseUrl"]} if inp["mode"] == "link" else None
    file = bytes.fromhex(inp["fileHex"]) if "fileHex" in inp else None
    return verify_bundle(inp["bundle"], trust, net, now, link=link, file=file, fetch=fetch, batch_verify=batch_verify)


def summary(result):
    """The parts of a result a vector's `expected` gives."""
    out = {"verdict": result["verdict"], "checks": {c["id"]: c["outcome"] for c in result["checks"]}}
    for k in ("recordHash", "status", "history"):
        if k in result:
            out[k] = result[k]
    return out
