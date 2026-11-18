"""Registry logs for tests, encoded by the event layouts of protocol 7.4 and Appendix A.1."""

import json
import pathlib

from pyverify.chain import ZERO, word_address, word_uint
from pyverify.registry import TOPIC

VECTORS = pathlib.Path(__file__).resolve().parents[3] / "packages" / "core" / "test-vectors"


def load(name):
    return json.loads((VECTORS / name).read_text(encoding="utf-8"))


def _log(block, ts, index, event, topics, data):
    return {"blockNumber": block, "blockTimestamp": ts, "logIndex": index, "topics": [TOPIC[event], *topics], "data": data}


def issuer_registered(block, ts, issuer_id, admin, metadata_hash, index=0):
    data = metadata_hash + word_uint(64) + word_uint(0)
    return _log(block, ts, index, "IssuerRegistered", [word_uint(issuer_id), word_address(admin)], data)


def metadata_updated(block, ts, issuer_id, metadata_hash, index=0):
    data = metadata_hash + word_uint(64) + word_uint(0)
    return _log(block, ts, index, "IssuerMetadataUpdated", [word_uint(issuer_id)], data)


def reattested(block, ts, issuer_id, record_hash, signer, index=0):
    return _log(block, ts, index, "Reattested", [word_uint(issuer_id), record_hash], word_address(signer))


def signer_set(block, ts, issuer_id, signer, valid_from, valid_until=0, index=0):
    return _log(block, ts, index, "SignerSet", [word_uint(issuer_id), word_address(signer)], word_uint(valid_from) + word_uint(valid_until))


def signer_invalidated(block, ts, issuer_id, signer, invalid_from, index=0):
    return _log(block, ts, index, "SignerInvalidated", [word_uint(issuer_id), word_address(signer)], word_uint(invalid_from))


def recorded(block, ts, issuer_id, record_hash, signer, kind, purpose=0, batch_ref=ZERO, file_hash=ZERO, supersedes=ZERO, index=0):
    data = word_uint(kind) + word_uint(purpose) + file_hash + supersedes + word_address(signer)
    return _log(block, ts, index, "Recorded", [word_uint(issuer_id), record_hash, batch_ref], data)


SEALER = {"chainId": 1, "registry": "0x2222222222222222222222222222222222222222", "issuerId": 7}
SEALER_SIGNER = "0x0707070707070707070707070707070707070707"


def seal_chain_logs(seal_hashes, invalidate_from=None, start_ts=1793000000):
    """The seal chain of the vectors' sealer (issuer 7 on chain 1, as the issuer metadata lists
    it), with each seal hash recorded with kind Seal."""
    logs = [
        issuer_registered(50, start_ts, 7, "0x" + "bb" * 20, "ee" * 32),
        signer_set(51, start_ts + 12, 7, SEALER_SIGNER, start_ts + 12),
    ]
    for i, h in enumerate(seal_hashes):
        logs.append(recorded(52 + i, start_ts + 1_240_000 + 12 * i, 7, h, SEALER_SIGNER, kind=5))
    if invalidate_from is not None:
        logs.append(signer_invalidated(52 + len(seal_hashes), start_ts + 1_250_000, 7, SEALER_SIGNER, invalidate_from))
    return logs
