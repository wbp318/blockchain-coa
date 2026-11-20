# RB-03 Rotate a signer

Replace the service's signing key in a planned change. The same key records on the records chain and seals on Ethereum, so the change is made in both registries ([SPEC.md 10.2](../../SPEC.md#102-keys), "One signing address, two chains"). The lab's admin ends the old key at a chosen time; the operator records that in the service and registers a new key made in the key service; the admin authorizes the new key on both registries. Ending a key voids nothing: everything it recorded stays valid ([SPEC.md 7.3](../../SPEC.md#73-signers-void-actions-and-re-attestation)). Recording pauses from the moment the service stops using the old key until the admin has authorized the new one. Issuing never waits: COAs are still issued, and their records wait in the queue.

If the key may have been misused, this is the wrong runbook: use [RB-04](RB-04-invalidate-a-signer.md).

## When to use it

- A scheduled change of key, as the operator's or the lab's key policy sets.
- A change of operator: the lab authorizes the new operator's key and ends the old one ([SPEC.md 5.1](../../SPEC.md#51-organizations-and-deployment)).
- A key whose key service or account is being retired.

## Who does it

| Who | Does | Needs |
|---|---|---|
| Lab director | Authorizes the change ([SOP-08](../validation/procedures/SOP-08-issuer-keys.md)) | |
| Lab admin | Ends the old key and authorizes the new one, from the wallet, on both chains | The console's `admin` role and an authenticator code; two key holders of the wallet, on both chains, available within the agreed window |
| Operator | Makes and registers the new key; records the old one's end in the service | The deployment ([README](README.md#where-the-operators-commands-run)) |
| Owner | Funds the new address on both chains (rule R5) | |

## Preconditions

- An agreed window, with the wallet's key holders ready. Records wait from step 4 until step 7.
- Nothing in flight: the worker's `metrics` log line for each of the lab's chains shows `inFlight` 0. The worker keeps one transaction in flight for each lab on each chain, and does not resend the old key's transaction with the new key, so a stuck one holds up the new key until it is mined or dropped.
- **A lab that moved to another chain** ([RB-08](RB-08-move-to-another-chain.md)) also uses the key on each chain it moved from, for changes to the records there. The rotation covers those chains too: the console prepares the end call for each (step 3), the operator retires the old key on each (step 4), and puts the new key on each with `signer:add-chain` (step 5). `CHAINS` must list them.

## Steps

1. **Make the new key in the key service,** under a new name. In staging, add the name to `SIGNER_KEYS` beside the old one (for example `["signer-example-lab","signer-example-lab-2"]`) and run *Deploy staging*. Never make a new version of the existing key instead: the key service signs with the version the worker first read, and on its next start the worker would read the new version, find an address other than the registered one, and stop signing for the lab (`the key for <address> does not match its address`, [apps/worker/src/signers.ts](../../apps/worker/src/signers.ts)).

2. **Note the old key's address:** **Settings > Lab and blockchain > The service's signer** in the console, or the address `signer:register-kms` printed when it was made.

3. **The lab admin ends the old key on every registry.** Under **When the signer must stop, or the admin changes**, choose **End the signer…**. The **Signer address** field holds the signer the worker last reported; check that it is the old key's address from step 2, or type it. Give an end time a little after the window's planned end (it cannot be in the past), and choose **Prepare the calls**. The console asks for a fresh code and prepares one call per registry: the records chain, the seal chain, and any chain the lab moved from ([apps/console/src/pages/admin-calls.tsx](../../apps/console/src/pages/admin-calls.tsx)). Send each from the wallet ([SOP-08](../validation/procedures/SOP-08-issuer-keys.md), "The service's signer"). With an end time in the future, the old key stays valid on the chain until the new one is authorized, and keeps recording until step 4.

4. **When the window opens, the operator records the end in the service,** once each chain shows the admin's call. On the records chain the console's signer line then reads "Authorized from <date> until <end time>"; on each registry the worker raises `signer-changed` as info. In the worker's container, once per chain, with the end time the admin chose (the admin's `settings.admin-call.prepare` audit entry has it in UTC):

   ```bash
   node --conditions=source apps/worker/src/cli.ts signer:retire --org example-lab --chain 84532 \
     --signer <old address> --from 2027-01-05T15:00:00Z
   node --conditions=source apps/worker/src/cli.ts signer:retire --org example-lab --chain 11155111 \
     --signer <old address> --from 2027-01-05T15:00:00Z
   ```

   Each prints `<address> recorded as ended on chain <id> from <time>; a new key can be registered there.` ([apps/worker/src/signers.ts](../../apps/worker/src/signers.ts), `retireSigner`). From its next tick the worker stops using the old key on that chain, and anything queued waits. Without this, `signer:register-kms` and `signer:add-chain` refuse the new key: `signer <address> is already active on chain <id>`.

5. **The operator registers the new key** on the records chain, then puts it on the seal chain. In the worker's container:

   ```bash
   node --conditions=source apps/worker/src/cli.ts signer:register-kms --org example-lab --key-id signer-example-lab-2
   node --conditions=source apps/worker/src/cli.ts signer:add-chain --org example-lab --chain 11155111
   ```

   Each prints the new address and the `setSigner` call for its chain's registry. Send the second to the lab admin; the console shows the first. For a lab that moved, run `signer:add-chain` once more for each chain it moved from (`--chain <old chain id>`): it puts the new key there and prints the `setSigner` call for the old registry, which the admin sends from the wallet on that chain. It refuses while the old key is still active there (step 4).

6. **The owner funds the new address on both chains** ([SPEC.md 8.6](../../SPEC.md#86-operating-details)). No tool moves what is left at the old address: the worker signs only registry calls.

7. **The lab admin authorizes the new key** on both registries: the call under **Authorize the service's signer** in the console (records chain), and the calls from step 5 (seal chain, and any chain the lab moved from), each from the wallet. Until both are mined, the worker raises `signer-not-authorized` and, after 15 minutes, `queue-stalled`; nothing fails.

## Check that it worked

- **The service's signer** shows the new address, "Authorized from" a date with no end date.
- The dashboard's queue drains, and the alerts `signer-not-authorized` and `queue-stalled` from the window stop recurring. An administrator acknowledges them.
- A COA approved after the switch verifies: `coa-verify <link> --rpc <endpoint 1> --rpc <endpoint 2>` gives VALID.
- The next seal is recorded on the seal chain: the `seal-lag` log line's last seal moves on, and `coa-verify seal <verification host> --rpc <records endpoint> --seal-rpc <seal endpoint> --seal-chain <seal chain id>` finds every seal honest. (Use two endpoints for each chain, as everywhere.)

## Back out

- **Before step 4,** nothing has changed in the service. The admin can take back the end time by sending `setSigner(<issuer id>, <old address>, 0, 0)` on each registry, which clears it. That is the same call `signer:register-kms` and `signer:add-chain` printed when the old key was set up.
- **After step 4,** the admin first takes back the end time on each registry as above, and the operator retires any new key registered in step 5 (`signer:retire`, after the admin has ended it on that chain). Then, per chain, in the worker's container:

  ```bash
  node --conditions=source apps/worker/src/cli.ts signer:reactivate --org example-lab --chain 84532 --signer <old address>
  ```

  It reads the registry on that chain and refuses unless it authorizes the old key now with no end time; it refuses an invalidated key, which can never sign again, and refuses while another key is active on that chain. It prints `<address> is example-lab's active signer on chain <id> again`, and the worker signs with it from its next tick. Registering the old key as if it were new (`signer:register-kms` with its key id) is refused, so one key keeps one history on each chain.

## What is recorded

- Audit log: `settings.admin-call.prepare` (the end calls, with the signer and the time); `signer.retire` per chain by `operator`, with the chain, `ended`, and the time; on a back-out, `signer.reactivate` per chain, with the end it undid; `signer.create` twice (records chain, seal chain); then the worker's `chain.send` entries from the new address.
- Alerts: `signer-changed` as info when the old key's end reaches each registry and when the new key is authorized; `signer-not-authorized` and possibly `queue-stalled` during the window. All expected.
- Outside the application: the change to `SIGNER_KEYS`, the deployment run, and the wallet's transactions, in the change record.

## References

- [SPEC.md 7.3](../../SPEC.md#73-signers-void-actions-and-re-attestation), [SPEC.md 7.4](../../SPEC.md#74-functions) (`setSigner`), [SPEC.md 9.1](../../SPEC.md#91-lab-console) (the console prepares the admin's calls), [SPEC.md 10.2](../../SPEC.md#102-keys).
- [SOP-08](../validation/procedures/SOP-08-issuer-keys.md), "The service's signer", the lab's side.
- Tests: [apps/worker/test/signers.test.ts](../../apps/worker/test/signers.test.ts), "ended, then a new key registered; the worker signs with the new one", "an abandoned rotation: the ended key made active again, once the chain authorizes it with no end", and "never while another key is active, never an invalidated key, and a used key is never registered as new"; [apps/worker/test/issuers.test.ts](../../apps/worker/test/issuers.test.ts), "a signer as the registry holds it: authorized with no end, then ended"; [apps/api/test/admin-calls.test.ts](../../apps/api/test/admin-calls.test.ts), "ending the signer normally, and handing over the admin role", "after a rotation, the old key named: the call is for it, not the one the worker reports", and "refused: an invalidation from the future, an end in the past, a non-admin, a stale second factor"; [tests/e2e/specs/console-lab.spec.ts](../../tests/e2e/specs/console-lab.spec.ts), "the admin's calls for when the signer must stop are prepared for the admin's wallet, never sent"; [packages/chain/test/admin.test.ts](../../packages/chain/test/admin.test.ts), "the signer: ended normally, or invalidated from a time (7.3)"; [apps/worker/test/kms-signer.test.ts](../../apps/worker/test/kms-signer.test.ts), the key service. No test runs a planned rotation against a chain end to end.
