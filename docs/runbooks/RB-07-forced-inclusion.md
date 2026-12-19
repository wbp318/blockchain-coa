# RB-07 Forced inclusion through Ethereum

Get a lab's records onto Base when Base's sequencer will not take the service's transactions. Base, like any OP Stack chain, must include a transaction deposited through its portal contract on Ethereum within 12 hours, whatever its sequencer does ([SPEC.md 8.4](../../SPEC.md#84-why-base-and-what-it-costs-in-trust); threat T13). `chain:force` takes the worker's oldest waiting operations, builds the same registry call the worker would send, wraps it in the portal's `depositTransaction`, and with `--send` signs the deposit with the service's own key on Ethereum. A deposit from an ordinary address keeps that address on Base, so the registry sees its own signer. Once Base includes the deposit, the worker finds the records on the chain and confirms them from the chain's own log ([apps/worker/src/force.ts](../../apps/worker/src/force.ts)). Rule R4 requires this runbook, rehearsed on the test networks.

## When to use it

The service's transactions on the records chain are not being included, while Base itself produces blocks and includes other people's transactions:

- `queue-stalled` on the records chain, and the dashboard's queue keeps growing.
- The worker's log shows its transactions resent at higher fees, or `broadcast failed; will retry`, and none mined.
- A block explorer shows Base's blocks advancing with other transactions in them.

Rule out the ordinary causes first ([RB-09](RB-09-incident-response.md), "Recording stopped"): `fee-cap`, `out-of-gas`, `signer-not-authorized`, an endpoint problem. If Base has stopped producing blocks altogether, operations queue and go out when it returns; whether to force them through in a long outage is the owner's decision with the labs, since a forced deposit may itself wait up to the 12 hours.

## Who does it

| Who | Does | Needs |
|---|---|---|
| Operator | Plans and sends each deposit; stops and starts the worker | The worker's container or an equivalent with the worker's settings and identity ([README](README.md#where-the-operators-commands-run)) |
| Owner | Is told; funds the signer on Ethereum if needed (rule R5) | |
| Labs | Are told that records verify late ([SOP-09](../validation/procedures/SOP-09-incidents.md), "Recording delayed or failed") | |

## Preconditions

- `CHAINS` gives both the records chain and Ethereum. A lab that seals already has both: Ethereum is its seal chain (1 in production, 11155111 for Base Sepolia).
- The lab's signer is set up on Ethereum too (`signer:add-chain`, done for sealing). `--send` refuses otherwise: `<slug>'s signer is not set up on chain <id>: signer:add-chain`.
- The signer's ETH balance on Ethereum pays for the deposit. A deposit costs more Ethereum gas than a seal, and the balance there is sized for seals ([SPEC.md 8.6](../../SPEC.md#86-operating-details)), so check it first. `chain:force` does not apply `FEE_CAP_GWEI`: it offers at most twice the current base fee plus the priority fee.
- **The portal's address.** Take the `OptimismPortal` proxy address for the chain from Base's official documentation of its contract addresses (docs.base.org), under the Ethereum (L1) contracts: Base mainnet's on Ethereum, Base Sepolia's on Ethereum Sepolia. Check it on that chain's block explorer: a contract, a proxy, receiving Base's recent deposits. Record it in the incident record. Never take it from memory or from this repository: none is written here on purpose.

## Steps

1. **Record the evidence:** the alert, the worker's log lines, the hashes of transactions not included, and a block explorer's view of Base advancing. Tell the labs and the owner ([RB-09](RB-09-incident-response.md)).

2. **Plan the first deposit.** The worker may keep running for this. In the worker's container:

   ```bash
   node --conditions=source apps/worker/src/cli.ts chain:force --org example-lab --l1 1 --portal <portal address>
   ```

   It prints what it would send, and sends nothing:

   ```
   <n> operation(s): <id> record <record hash>, <id> record <record hash>, ...
   on chain 8453: to <registry>, gas limit <gas>
   deposit on chain 1: from <signer>, to <portal>, value 0
   data <the deposit's calldata>

   Nothing sent: stop the worker, then run again with --send.
   ```

   - The operations are the oldest waiting on the records chain, batched as the worker would: one `recordBatch` of up to `--limit` records (50 by default), or one revocation alone. A COA never goes in the same deposit as its own intake, so it waits for the next one.
   - Anything already on the chain, from an earlier deposit or a late transaction, is left out.
   - The gas on Base is the estimate and half again, never under the portal's floor.
   - `to` on Base must be the lab's registry; the deposit's `to` the portal; `from` the lab's signer.
   - `<slug>: nothing waits to be recorded on chain <id>` means there is nothing to force.

3. **Stop the worker.** It also sends seals on Ethereum from the same key, and a seal sent at the same moment could take the deposit's nonce. The command does not check that the worker is stopped.

   In staging, scale the worker to nothing, and run the command in the **operator job** ([tools/infra/main.bicep](../../tools/infra/main.bicep), `operatorJob`): a job nobody starts but the operator, with the worker's image, identity, and settings, so the command signs as the worker would. Plan with `chain:force` in the worker's container as before; for `--send`:

   ```bash
   az containerapp update -g vcoa-staging -n vcoa-stg-worker --min-replicas 0 --max-replicas 0
   az containerapp job start -g vcoa-staging -n vcoa-stg-operator --command node \
     --args "--conditions=source" "apps/worker/src/cli.ts" "chain:force" "--org" "example-lab" "--l1" "1" "--portal" "<portal address>" "--send"
   ```

   The job's output is in the environment's log workspace (`ContainerAppConsoleLogs_CL`, `ContainerAppName_s` starting `vcoa-stg-operator`). When it has sent, scale the worker back (`--min-replicas 1 --max-replicas 1`), which is also what the next deployment sets. The job's start command is as `az` documents it at the time of writing and has not been run against a real environment; the rehearsal below is where it is first run, and any change it needs is written here. Do not run `--send` while the worker runs.

4. **Send it:**

   ```bash
   node --conditions=source apps/worker/src/cli.ts chain:force --org example-lab --l1 1 --portal <portal address> --send
   ```

   It prints the plan again, then `Sent <transaction hash> on chain 1. The records chain must include the deposit within 12 hours; start the worker again, and it confirms each record when it sees it.` It is in the audit log as `chain.force`.

5. **Start the worker again.** While the sequencer still refuses it, its own attempts change nothing. When Base includes the deposit, the worker finds the records on the chain and confirms them, sending nothing.

6. **Repeat for what still waits.** Run step 2 again once the previous deposit's records are on Base: until then the plan offers the same operations again, since they are not yet on the chain. A second deposit of the same records does no harm (the registry ignores an identical record and a repeated identical revocation) but costs gas. A COA can go only once its intake is on Base. Each round may take up to 12 hours.

7. **When the sequencer takes the service's transactions again,** nothing more is needed: the worker carries on.

## Check that it worked

- On Base's block explorer, the deposit's transaction on Base, from the lab's signer address, calling the registry; and the registry's `Recorded` events for the operations planned.
- The console shows each intake and COA as recorded; the dashboard's queue shrinks.
- `coa-verify <link> --rpc <endpoint 1> --rpc <endpoint 2>` gives VALID for a forced COA, and its intake check passes, since the intake landed in an earlier block.
- The audit log has one `chain.force` per deposit, with the Ethereum transaction, the portal, the gas limit on Base, and the operations.
- After a deposit lands, the worker may raise `nonce-used-elsewhere` for a transaction it had signed that the sequencer never took, if the deposit used that nonce on Base. Check that the transaction at that nonce is the deposit, then acknowledge it. Any other `nonce-used-elsewhere` is [RB-04](RB-04-invalidate-a-signer.md).

## Back out

A deposit on Ethereum cannot be withdrawn; Base will include it. It can carry only the lab's own waiting operations, built as the worker would have sent them.

## What is recorded

- Audit log: `chain.force` for each deposit, by `operator`, with `l1ChainId`, `l1TxHash`, `portal`, `l2ChainId`, `gasLimit`, and the operations; then the worker's confirmations.
- Alerts: `queue-stalled` while records wait; possibly `nonce-used-elsewhere`, as above.
- Outside the application: the portal address and where it came from, the evidence of refusal, and how the worker was stopped, in the incident record.

## Rehearsals

**Locally**, automated: [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts), "forced inclusion through Ethereum (spec 8.4, rule R4; runbook RB-07), rehearsed locally", test "T13: while the sequencer refuses the service, deposits carry the waiting records; the worker then confirms them from the chain". The worker is cut off from the records chain; an intake and its COA are approved; two deposits are sent to a stand-in portal on a second local chain (the intake, then its COA); since nothing on local chains derives deposits, the test runs what Base would, the same call from the same address with the deposit's gas; then the worker comes back, confirms both without sending anything, and the COA verifies as VALID. Two `chain.force` entries are in the audit log.

**On the test networks**, as rule R4 requires: not yet done. It waits for the registry and a test issuer on Base Sepolia and Ethereum Sepolia (plan P8.4, P8.5), with the test lab sealing into Sepolia. The checklist to run then:

1. Run `--send` through the operator job with the worker scaled to nothing (step 3), and record any change the `az` commands need.
2. Find Base Sepolia's `OptimismPortal` proxy on Ethereum Sepolia in Base's documentation; check it on a Sepolia block explorer. Record the address and the page it came from.
3. Check the test lab's signer has Sepolia ETH and that `CHAINS` lists 84532 and 11155111.
4. Stop the worker. Record the time.
5. In the console, record an intake with a tracking ID, and publish its COA, both with the purpose QA. Both wait.
6. Plan: `chain:force --org test-lab --l1 11155111 --portal <address>`. Expect one operation, the intake. Keep the output.
7. Send it with `--send`. Record the Sepolia transaction, its time, its gas used, and its cost.
8. Wait for Base Sepolia to include it. Record the Base Sepolia transaction and block, the time from the Sepolia transaction to inclusion, that its sender is the signer's own address, and the registry's `Recorded` event with the signer as the service's.
9. Plan and send again: expect one operation, the COA. Record the same.
10. Start the worker. Check that it confirms both without a `chain.send` for them, and record any alert it raises, with its explanation.
11. `coa-verify` the COA with two Base Sepolia endpoints: VALID, the intake check passing.
12. Note what the rehearsal does not show: the sequencer was not refusing, so the 12-hour bound was not exercised; inclusion took as long as the sequencer took.
13. Write it up with the date, who took part, each recorded value, and any deviation, and keep it with plan P10.7's notes.

## References

- [SPEC.md 8.4](../../SPEC.md#84-why-base-and-what-it-costs-in-trust) (rule R4), [SPEC.md 9.3](../../SPEC.md#93-anchor-worker) (batching, the pre-check), [SPEC.md 10.1](../../SPEC.md#101-threat-model) (T13).
- [apps/worker/src/force.ts](../../apps/worker/src/force.ts), [apps/worker/src/cli.ts](../../apps/worker/src/cli.ts).
