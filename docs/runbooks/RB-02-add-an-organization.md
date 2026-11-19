# RB-02 Add an organization

Set up a new lab on a running deployment. An organization is one lab: one issuer on the records chain and one on the seal chain, one signing key, one batch reference (VRF) key, one verification host, and its own users ([SPEC.md 5.1](../../SPEC.md#51-organizations-and-deployment)). The lab owns its identity: its admin registers the issuer from the lab's own wallet and authorizes the service's signing key, and can remove that key at any time. The operator creates the organization and its keys, and hands over the first administrator account. The lab finishes in the console, and its qualification run proves the result.

## When to use it

A new lab joins the deployment, or a test lab is set up on staging (plan P8.5).

## Who does it

| Who | Does | Needs |
|---|---|---|
| Lab director | Authorizes each use of the admin wallet | [SOP-08](../validation/procedures/SOP-08-issuer-keys.md) |
| Lab admin | Registers the issuers, sets the lab's public details, authorizes the signer, all from the lab's multi-signature wallet; then sets up staff in the console | The wallet on both chains, with a little ETH on each for its own transactions |
| Operator | Creates the organization, its keys, and its first administrator; configures the verification host | The deployment ([README](README.md#where-the-operators-commands-run)) |
| Owner | Funds the service's signing address on both chains (rule R5) | A wallet or exchange whose terms allow it |
| Lab QA | Runs the qualification | [qualification.md](../validation/qualification.md) |

## Preconditions

- The deployment is up, with the registry on both chains ([RB-01](RB-01-deploy.md)). Its addresses are in [deployments/](../../deployments/README.md).
- `CHAINS` (the worker) and `VERIFIER_RPC` (the gateway) list both chains.
- The lab has chosen its slug (lowercase letters, digits, and hyphens), its verification host (for example `verify.examplelab.com`), its domain (that host or a parent of it, for example `examplelab.com`), its jurisdiction profile (`generic` or `us-tx-hemp`; [packages/core/src/profiles.ts](../../packages/core/src/profiles.ts)), and its first administrator's name and email.
- The admin wallet exists on both chains. The recommended form is a 2-of-3 multi-signature wallet (Safe) whose owners are hardware keys, one kept offline, set up at a written and witnessed ceremony and rehearsed on the test networks first ([SPEC.md 10.2](../../SPEC.md#102-keys); [SOP-08](../validation/procedures/SOP-08-issuer-keys.md), "Setting up the admin wallet"). For the first lab that ceremony is the owner's task P11.2.

## Steps

1. **The lab admin registers the issuer on the records chain.** The operator prints the call, in the worker's container:

   ```bash
   node --conditions=source apps/worker/src/cli.ts issuer:register-call --chain 84532 --registry <registry address>
   ```

   It checks that the address holds the registry on that chain, since a transaction to an address with no contract succeeds and registers nothing, and prints the call: `registerIssuer(metadataHash, metadataURI)` with the hash zero and the URI empty, which the lab sets in step 12. The lab admin sends it with no value from the lab's multi-signature wallet, in the wallet's transaction builder. The sender becomes the issuer's admin, so it must be the multi-signature wallet itself, never one key holder's own address ([SPEC.md 7.4](../../SPEC.md#74-functions)).

   Then the operator reads the issuer id and the block from the admin's transaction:

   ```bash
   node --conditions=source apps/worker/src/cli.ts issuer:registered --chain 84532 --tx <transaction hash> --registry <registry address>
   ```

   It prints `issuer <id> on the registry at <address>, chain 84532: admin <address>, block <n>`, and a warning if the admin is a single key rather than a wallet contract. Until the block is final it says so and exits 1, because a reorganization could still change the id; run it again then. Note the issuer id and the block.

2. **The lab admin registers the lab's issuer on the seal chain** the same way, from the wallet on Ethereum (Sepolia in staging): `issuer:register-call` and `issuer:registered` with `--chain 11155111`. Note that issuer id. The lab seals its own records under it ([SPEC.md 8.5](../../SPEC.md#85-the-ethereum-seal-normative), "Who seals"). Sealing is mandatory in production (rule R3).

3. **The operator makes the signing key** in the key service. In staging, add its name to the `SIGNER_KEYS` variable (for example `["signer-test-lab","signer-example-lab"]`). The template makes an HSM-backed P-256K key under that name that only the worker's identity can sign with. With AWS KMS instead, the key is `ECC_SECG_P256K1`, usable only by the worker's role ([apps/worker/README.md](../../apps/worker/README.md)).

4. **The operator adds the verification host.** In staging, add it to `VERIFY_HOSTS`. Run *Deploy staging* once for steps 3 and 4 together. Its summary lists two DNS records for the host: a CNAME to the gateway and a TXT record `asuid.<host>`. The lab, or whoever runs its DNS, adds them. Once they resolve, run the workflow again with *Bind the custom domains* ticked; Azure issues the certificate. A registrar lock and multi-factor access on the domain protect it from being pointed elsewhere (threat T22).

5. **The operator creates the organization.** In the worker's container (a shell there, since the name has spaces):

   ```bash
   node --conditions=source packages/db/src/cli.ts org:create --slug example-lab \
     --name "Example Lab LLC" --chain 84532 --registry <registry address> --issuer <issuer id from step 1> \
     --domain examplelab.com --base-url https://verify.examplelab.com --profile us-tx-hemp
   ```

   It prints the organization's id. It refuses a slug that is not lowercase letters, digits, and hyphens, a registry that is not an address, an issuer id below 1, and an unknown profile. Within a minute the gateway serves the lab's verifier on the verification host, with this issuer pinned.

6. **The operator makes the lab its own sealer**, from the block in which its issuer was registered on the records chain (step 1):

   ```bash
   node --conditions=source packages/db/src/cli.ts org:sealer --slug example-lab \
     --chain 11155111 --registry <registry address> --issuer <issuer id from step 2> --from-block <block from step 1>
   ```

   It prints `example-lab seals into chain 11155111`, and refuses the records chain.

7. **The operator makes the lab's first VRF key.** In the gateway's container, which holds the secret store's settings:

   ```bash
   node --conditions=source apps/api/src/cli.ts vrf-key:create --org example-lab --key-id vrf-20270105
   ```

   It prints the key id and its public key. The secret goes straight into the secret store and is never displayed ([SPEC.md 10.2](../../SPEC.md#102-keys), "VRF keys in practice"). A key id is up to 32 lowercase letters, digits, and hyphens; `vrf-` and the date matches the ids the console gives replacement keys. It refuses a second active key.

8. **The operator makes the first administrator.** In the gateway's container:

   ```bash
   node --conditions=source apps/api/src/cli.ts user:create --org example-lab \
     --email admin@examplelab.com --name "Pat Example" --roles admin
   ```

   It prints the user's id and `password (shown once): ...`. Give the password to that person by the channel agreed with the lab, apart from the organization's slug and the console's address. At first sign-in the console has them enrol an authenticator app.

9. **The operator registers the signing key** as the organization's signer on the records chain. In the worker's container:

   ```bash
   node --conditions=source apps/worker/src/cli.ts signer:register-kms --org example-lab --key-id signer-example-lab
   ```

   It prints the signer's address and the `setSigner` call that authorizes it on the records chain's registry. The address comes from the key. It refuses if the organization already has an active signer on that chain.

10. **The operator puts the same key on the seal chain** (one signing address, two chains; [SPEC.md 10.2](../../SPEC.md#102-keys)):

    ```bash
    node --conditions=source apps/worker/src/cli.ts signer:add-chain --org example-lab --chain 11155111
    ```

    It prints the same address and the `setSigner` call for the seal chain's registry. Send that call to the lab admin: the console prepares only the records chain's. It refuses any chain other than the organization's seal chain, or, for a lab that has moved, its new records chain ([RB-08](RB-08-move-to-another-chain.md)).

11. **The owner funds the signing address on both chains.** [SPEC.md 8.6](../../SPEC.md#86-operating-details) sizes it at about 90 days of spend: roughly 0.02 ETH on Base for 100 samples a day, 0.15 ETH for 1,000, and 0.005 ETH on Ethereum for seals.

12. **The lab admin sets the lab's public details.** Signed in to the console: **Settings > Lab and blockchain**, **The lab's public details**, **Set up the lab's details**. Enter the legal name, the name readers see, licences, accreditations, and contact email, then **Prepare the change**. Send the call shown under **Set the new details on the blockchain** from the wallet on the records chain ([SOP-08](../validation/procedures/SOP-08-issuer-keys.md), "Using the admin wallet"). The document lists the records registry, the seal registry, and the VRF key. When the worker sees its hash on the chain it makes it the active document, which the verification host then serves at `/.well-known/coa-issuer.json`.

13. **The lab admin authorizes the signer.** Once the worker has reported the signer, **The service's signer** shows its address and **Authorize the service's signer**. Send that call from the wallet on the records chain, and the call from step 10 from the wallet on the seal chain. The console then shows "Authorized from <date>, no end date".

14. **The lab sets up its work:** staff and roles under **Settings > Users** ([SOP-02](../validation/procedures/SOP-02-user-access.md)), API keys for the lab agent if it uses one ([SOP-06](../validation/procedures/SOP-06-raw-data-evidence-and-lab-agent.md)), and an encrypted backup of the VRF key, kept offline ([SOP-08](../validation/procedures/SOP-08-issuer-keys.md), "Batch reference keys: backups").

15. **The lab's QA runs the qualification** ([qualification.md](../validation/qualification.md)) before the first real COA.

## Check that it worked

- `https://verify.examplelab.com/.well-known/coa-issuer.json` returns the lab's document.
- The binding of domain and issuer holds, read from the chain through two endpoints of the operator's choosing:

  ```powershell
  node --conditions=source packages/cli/src/bin.ts issuer https://verify.examplelab.com --rpc <endpoint 1> --rpc <endpoint 2>
  ```

- In the console, the lab's public details are "On the blockchain", and the signer is "Authorized from" a date with no end date.
- The dashboard shows the signer's balance on both chains, and no open alert.
- The qualification run passes every step.

## Back out

No command removes an organization. Before the lab has recorded anything, leave it unused and tell the owner. The issuers stay on the chains, which is harmless: registering confers no trust, and only the lab's admin controls them ([SPEC.md 7.1](../../SPEC.md#71-design-rules)). The lab admin can end the service's signer at any time ([RB-03](RB-03-rotate-a-signer.md), "End the signer").

## What is recorded

- Audit log: nothing for steps 1 and 2, which only read the chain; then `org.create`, `org.sealer.set`, `vrf-key.create`, `user.create`, and `signer.create` twice (records chain, then seal chain), each by `operator`; then the lab's own `auth.totp.enrol`, `settings.issuer-metadata.prepare`, and the worker's `settings.issuer-metadata.activate`.
- Alerts: `signer-changed` (info) when the signer is authorized on each chain, and `metadata-changed` (info) when the document's hash matches the active one. Until the signer is authorized, anything queued waits and raises `signer-not-authorized`; the first audit-log checkpoint, an hour after the worker first sees the organization, is usually that first thing.
- Outside the application: the change to `SIGNER_KEYS` and `VERIFY_HOSTS`, the DNS records, and the deployment run.

## References

- [SPEC.md 5.1](../../SPEC.md#51-organizations-and-deployment), [SPEC.md 6.5](../../SPEC.md#65-issuer-identity), [SPEC.md 7.4](../../SPEC.md#74-functions), [SPEC.md 8.5](../../SPEC.md#85-the-ethereum-seal-normative), [SPEC.md 9.1](../../SPEC.md#91-lab-console), [SPEC.md 10.2](../../SPEC.md#102-keys); plan P8.5, P11.2, P11.5.
- [tools/infra/README.md](../../tools/infra/README.md), steps 4 to 6; [apps/gateway/README.md](../../apps/gateway/README.md).
- Tests: [apps/worker/test/issuers.test.ts](../../apps/worker/test/issuers.test.ts), "the operator's commands: the call to send, then the issuer id once its block is final", and the refusals; [tests/e2e/specs/empty-org.spec.ts](../../tests/e2e/specs/empty-org.spec.ts), "a new lab: set up, record an intake, publish a COA, and verify it", which starts from an organization as the operator leaves it (issuer registered, keys made, a first administrator) and does steps 12 and 13 in the console, on one chain without sealing; [tests/e2e/specs/console-lab.spec.ts](../../tests/e2e/specs/console-lab.spec.ts), "the signer is authorized; new details are prepared, sent from the admin's wallet, and confirmed"; [packages/contracts/test/CoaRegistry.multisig.t.sol](../../packages/contracts/test/CoaRegistry.multisig.t.sol), the issuer admin as a 2-of-3 wallet.
