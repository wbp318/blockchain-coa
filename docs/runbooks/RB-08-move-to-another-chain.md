# RB-08 Move records to another chain

Point a lab's new records at a registry on another chain, while every record it already made keeps verifying ([SPEC.md 8.7](../../SPEC.md#87-changing-chains-later)). The registry is deployed at the same address on the new chain, and the lab's admin registers a second issuer there. The two registries are then linked: each records, under the lab's issuer, a registry link naming the other, and the lab's issuer document lists both, the old one closed at a block ([SPEC.md 6.5](../../SPEC.md#65-issuer-identity), "Linked registries"). A verifier that trusts either issuer then accepts records on both. Corrections and withdrawals of old records are still made on the old registry, beside the records they change, for as long as the old chain runs. Each registry keeps its own chain of seals: the new one's starts at its registration, and the old one's goes on, so changes made there are sealed too.

## When to use it

- The records chain is being retired, its terms change, or it can no longer be relied on (threats T13 and T14).
- The owner decides to move a lab for cost or policy.

This is a decision for the owner and the lab, made well ahead. It cannot be undone (see Back out).

## Who does it

| Who | Does | Needs |
|---|---|---|
| Owner | Decides; approves deploying the contract on the new chain; funds the signer there (rule R5) | |
| Operator | Deploys and configures; moves the organization; sets up the signing key on the new chain | The deployment ([README](README.md#where-the-operators-commands-run)) |
| Lab director and lab admin | Authorize and send: the issuer's registration, the signer's authorization, and the new issuer document on both registries | The lab's multi-signature wallet on the new chain as well as the old ([SOP-08](../validation/procedures/SOP-08-issuer-keys.md)) |
| Lab QA | Qualifies the changed deployment ([SOP-01](../validation/procedures/SOP-01-validation-and-change-control.md)) | |

## Preconditions

- The new chain is an EVM chain that supports the contract's EVM version (osaka; [hardhat.config.ts](../../packages/contracts/hardhat.config.ts)) and has the deterministic deployment proxy. Two RPC providers for it from different companies, their terms read (rules R1 and R2).
- The new chain is a deployment target. Gap: [deploy-lib.ts](../../packages/contracts/scripts/deploy-lib.ts) knows five chains (local, Base Sepolia, Ethereum Sepolia, Base, Ethereum) and [hardhat.config.ts](../../packages/contracts/hardhat.config.ts) four networks, so another chain needs both changed first, in a release.
- It is neither the lab's current records chain nor its seal chain, nor a chain it moved from before: `org:move-chain` refuses each, since operations are routed by chain.
- The lab's multi-signature wallet exists on the new chain.
- A time agreed with the lab for steps 6 to 10, which are done together (spec 8.7, steps 2 to 4), with two key holders ready on both chains. Until the new document is on the new registry (step 10), the lab's own verifier, which by then reads the new registry, does not accept the old records, and new records wait.

## Steps

```mermaid
flowchart TD
  a["1-3 Operator: registry on the new chain;<br/>CHAINS, VERIFIER_RPC, EVENTS_FROM_BLOCK; fund the signer"] --> b["4 Lab admin: registerIssuer on the new chain<br/>(spec 8.7, step 1)"]
  b --> c["6 Operator: org:move-chain<br/>new records go to the new chain;<br/>a link queued on each registry"]
  c --> d["7 Operator: signer:add-chain to the new chain"]
  d --> e["8 Lab admin: setSigner on the new registry<br/>(spec 8.7, step 2)"]
  e --> f["9 Worker: both links recorded<br/>(spec 8.7, step 3)"]
  f --> g["10 Lab admin: the new document,<br/>on the new registry and on the old (spec 8.7, step 4)"]
  g --> h["11-12 The lab qualifies; check with coa-verify"]
```

1. **Deploy the registry on the new chain** ([RB-01](RB-01-deploy.md), Part A, steps 1 to 5): the same address as on the other chains, the deployment record committed, and its deployment block noted.

2. **Configure the deployment for the new chain, keeping the old one:** add it to `CHAINS` (primary and a witness) and `VERIFIER_RPC` (two or more endpoints), its deployment block to `EVENTS_FROM_BLOCK`, and its cap to `FEE_CAP_GWEI`. The worker needs the old chain to make changes to old records and to go on sealing the old registry, and readers' verifiers need it to read them. Deploy, and check that the worker's log says `worker running for chains ...` with the new chain in the list.

3. **The owner funds the lab's signing address on the new chain.** It is the same address: the same key will sign there.

4. **The lab admin registers the issuer on the new registry** (spec 8.7, step 1), from the lab's wallet on the new chain, as in [RB-02](RB-02-add-an-organization.md) step 1: the operator prints the call with `issuer:register-call --chain <new chain id> --registry <address>`, and once it is sent reads the new issuer id and its block with `issuer:registered --chain <new chain id> --tx <hash>`. The metadata may be left zero; step 10 sets it. The block is where the new registry's chain of seals starts.

5. **Note the old chain's newest block** at the agreed time, from its block explorer. It becomes the old registry's `toBlock` in the lab's document: the last block of the old chain in which the lab recorded new records. Corrections, and anything still queued for the old chain, land after it, and readers still accept them.

6. **Move the organization** (spec 8.7, step 2). In the worker's container:

   ```bash
   node --conditions=source packages/db/src/cli.ts org:move-chain --slug example-lab --chain <new chain id> \
     --registry <registry address on the new chain> --issuer <new issuer id> \
     --old-to-block <block from step 5> --from-block <block from step 4>
   ```

   It prints `example-lab now records on chain <new>; chain <old> is kept for changes to the records on it` and the two registry links it queued, one on each registry ([packages/db/src/organizations.ts](../../packages/db/src/organizations.ts), `moveRecordsChain`). For a lab that seals, `--from-block` is required: without it the command refuses with `fromBlock: the block the issuer was registered on the new chain`. From now on new records go to the new chain, and wait there until the key is authorized; changes to records made before go to the old registry. Within a minute the gateway pins the lab's verifier to the new registry and gives it the old one to look in for a dropped file.

7. **Set up the signing key on the new chain.** In the worker's container:

   ```bash
   node --conditions=source apps/worker/src/cli.ts signer:add-chain --org example-lab --chain <new chain id>
   ```

   For a lab that has moved, `signer:add-chain` given its new records chain copies the active signer from the chain it left ([apps/worker/src/cli.ts](../../apps/worker/src/cli.ts)). It prints the same address as before and the `setSigner` call for the new registry. The old chain keeps its own signer entry, which the worker uses for changes to old records there.

8. **The lab admin authorizes the signer on the new registry** (spec 8.7, step 2) with that call, from the wallet on the new chain. Until it is mined, new records and the new registry's link wait, with `signer-not-authorized`. The console shows the same call under **Authorize the service's signer** in **Settings > Lab and blockchain**: the move cleared what the chain showed of the old registry, and the worker records the new registry's signer once it sees the call mined, when the badge reads "Authorized" again.

9. **The worker records both links** (spec 8.7, step 3). The dashboard's queue empties on both chains, and the audit log has the worker's `chain.send` on each.

10. **The lab admin sets the new document on both registries** (spec 8.7, step 4). In **Settings > Lab and blockchain**, **The lab's public details**, **Change the details**, then **Prepare the change**. The document now lists the new registry (records), the old one (records, with its `toBlock`), and the seal registry. Send the call under **Set the new details on the blockchain** on the new chain, then the one shown under it, **The same on chain <old chain id>, where the lab recorded before it moved**, on the old chain. A verifier pinned to the old issuer then accepts the new records too. The worker makes the document active when it sees it on the chain.

11. **The lab's QA qualifies** the changed deployment ([qualification.md](../validation/qualification.md)), giving `--rpc` endpoints for the new records chain.

12. **The seals.** At the next seal, each registry gets its own: the new registry's first seal starts at the block from step 4, with no `prev`; the old registry's continues its own chain from its last seal, and goes on each day, so a correction or withdrawal made there after the move is sealed too ([SPEC.md 8.5](../../SPEC.md#85-the-ethereum-seal-normative)). Both need their chain in `CHAINS`.

## Check that it worked

On a development machine, `coa-verify` is `node --conditions=source packages/cli/src/bin.ts`. Plain `--rpc` is the trusted issuer's records chain; `--rpc <chain id>=<url>` is another chain's endpoint.

- A COA from before the move verifies under the lab's current details, `record.issuer` passing as linked (`--json` shows `linked: true`):

  ```powershell
  coa-verify <link of an old COA> --rpc <new chain endpoint 1> --rpc <new chain endpoint 2> `
    --rpc <old chain id>=<old endpoint 1> --rpc <old chain id>=<old endpoint 2>
  ```

- A COA made after the move verifies as VALID, recorded on the new chain.
- A verifier pinned to the old issuer accepts it too:

  ```powershell
  coa-verify <link of a new COA> --chain <old chain id> --registry <registry address> --issuer <old issuer id> `
    --rpc <old endpoint 1> --rpc <old endpoint 2> --rpc <new chain id>=<new endpoint 1> --rpc <new chain id>=<new endpoint 2>
  ```

- `coa-verify issuer https://verify.examplelab.com --rpc <new chain endpoint 1> --rpc <new chain endpoint 2>` passes.
- A correction of an old COA is recorded on the old registry, and a withdrawal goes wherever its record is.
- After the next seal, each registry's seals prove its records: for a COA made after the move, and for a correction made on the old registry after it, the same `coa-verify` command with `--seal-rpc <seal endpoint> --seal-chain <seal chain id>` added shows `seal.inclusion` passing.

## Back out

No command reverses a move, and `org:move-chain` refuses to move back to a chain that holds a past registry of the organization. What the lab can do is end the link, so that verifiers stop accepting the old registry's records as the lab's (spec 6.5: a revoked link links nothing):

```
node --conditions=source packages/db/src/cli.ts org:unlink-chain --slug example-lab --chain <old chain id>
```

It queues a revoke of the link record on each registry (reason code 255, other), marks the past registry unlinked in the organization's settings, and writes `org.records.unlink` to the audit log. The issuer document the console prepares from then on no longer lists that registry, nor sends the same document to it. The worker keeps the old chain in its rounds, so the two revocations, and any later change to a record on it, are sent there; the signer must stay authorized on that registry until the revocations are confirmed. Nothing is deleted: the links remain on both chains as revoked records. It refuses a chain that holds no past registry of the organization and a link already revoked. A lab that revokes a link loses the verifier's acceptance of every COA it recorded on the old registry, so do it only when that is meant, for instance after the old chain's issuer was compromised.

## What is recorded

- Audit log: `org.records.move` by `operator`, with the old registry and its `toBlock`, the new registry, and the two link hashes; `signer.create` for the new chain; the worker's `chain.send` on each chain; `settings.issuer-metadata.prepare` and the worker's `settings.issuer-metadata.activate`; `seal.create` for each registry's seals, on the seal chain.
- Alerts: `signer-not-authorized` until step 8; `signer-changed` (info) when the signer is authorized on the new registry; `metadata-changed` (info) on each registry when the document's hash matches.
- On the chains: the new issuer's registration, its signer, a `Statement` record on each registry (the link), the document's hash on both, and each registry's seals on the seal chain.
- Outside the application: the deployment record committed, the configuration change, and the time agreed with the lab.

## References

- [SPEC.md 6.5](../../SPEC.md#65-issuer-identity) ("Linked registries"), [SPEC.md 6.7](../../SPEC.md#67-verification-algorithm) (`record.issuer`), [SPEC.md 7.4](../../SPEC.md#74-functions) (a superseding record is on the same registry), [SPEC.md 8.5](../../SPEC.md#85-the-ethereum-seal-normative), [SPEC.md 8.7](../../SPEC.md#87-changing-chains-later).
- Rehearsed locally: [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts), "moving to another chain (spec 8.7; plan P10.7)", test "old COAs keep verifying, new records go to the new chain, and a correction of an old COA goes where it is", on three local chains with sealing: old COAs verify under the new registry, a new COA goes to the new chain, a correction of an old COA lands on the old registry, withdrawals go where each record is, and after a day each registry has its own seal (the new one's starting at its registration block), with `seal.inclusion` passing on both chains. The test authorizes the signer on the new chain when it registers the issuer, and supplies the signer to the worker directly rather than through `signer:add-chain`. Not rehearsed on test networks.
- The protocol's test vectors for linked registries: [packages/core/test-vectors/README.md](../../packages/core/test-vectors/README.md).
