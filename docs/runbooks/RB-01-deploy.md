# RB-01 Deploy

Put the system on its chains and its servers: the registry contract on each chain, the infrastructure, and the two applications (the gateway, which serves the API, the console, and the verifier, and the anchor worker). Then deploy each release the same way, after telling the labs what it changes and whether they must qualify it again. A deployment is the point where code the labs validated meets their records, so every release is announced, traceable to a commit and a CI run, and checked by its verifier build hash.

## When to use it

- **Part A**, the first deployment of an environment: staging now (plan P8.2 to P8.5), production at launch (plan P11.3 and P11.4).
- **Part B**, each release: to staging first, then to production.

## Who does it

| Who | Does | Needs |
|---|---|---|
| Owner | Approves deploying the contract to any public chain, and anything that costs money or touches a production chain | The Azure subscription; the GitHub repository's admin rights; a funded wallet for the deployer's gas (rule R5) |
| Operator | Runs the steps | Rights to run the *Deploy staging* workflow; Azure Cloud Shell; a development machine with the repository, Node 24, pnpm, and the GitHub CLI |
| Each lab | Assesses each release and qualifies it when its change log entry asks ([SOP-01](../validation/procedures/SOP-01-validation-and-change-control.md)) | The release notes and the verifier build hash |

## Where it stands

| Piece | State |
|---|---|
| The staging template, images, and workflow | Ready, not yet run: P8.2 waits for the owner's Azure subscription, domain, and RPC providers. CI builds and starts both images on every push (job *Container images* in [ci.yml](../../.github/workflows/ci.yml)), and `pnpm --filter @vcoa/infra test` compiles and checks [main.bicep](../../tools/infra/main.bicep). |
| The contract on the test networks | Waits for the owner (P8.4). Verifying its source publishes it, so the licence decision (spec O2) comes first. |
| The contract on Base and Ethereum mainnet | Launch, owner approves (P11.3) |
| Production infrastructure | Launch (P11.4). No production template parameters or workflow exist yet. |
| Releases | Two cut so far (`v0.9.0`, `v0.9.1`), both before the validation pack existed; none deployed |

## Part A: the first deployment of an environment

### Preconditions

- The owner's Azure subscription, the app registration that lets GitHub deploy, and a domain ([tools/infra/README.md](../../tools/infra/README.md), "Setting it up", steps 1 to 3).
- Two RPC providers per chain from different companies, each provider's acceptable-use terms read for cannabis exclusions, and no Coinbase account or paid Coinbase service (rules R1 and R2; plan P8.3).
- For staging: Base Sepolia (84532) records, Ethereum Sepolia (11155111) seals. For production: Base (8453) and Ethereum (1).
- A fresh deployer account for each chain, funded with enough for one contract deployment. It pays for the deployment and nothing else: the contract has no owner, so the deployer gains no power over it ([SPEC.md 7.1](../../SPEC.md#71-design-rules)).

### Steps

1. **Deploy the contract to each chain** (owner approves). On the development machine, in PowerShell, from the repository's root, once per chain. The network names and their URL variables are in [hardhat.config.ts](../../packages/contracts/hardhat.config.ts): `baseSepolia` (`BASE_SEPOLIA_RPC_URL`), `sepolia` (`SEPOLIA_RPC_URL`), `base` (`BASE_RPC_URL`), `mainnet` (`MAINNET_RPC_URL`). Hardhat reads them, and `DEPLOYER_PRIVATE_KEY`, from the environment.

   ```powershell
   cd packages/contracts
   $env:BASE_SEPOLIA_RPC_URL = "<an RPC URL for Base Sepolia>"
   $env:DEPLOYER_PRIVATE_KEY = Read-Host -MaskInput "Deployer key"   # PowerShell 7; not echoed, not in history
   $env:DEPLOY_CONFIRM = "84532"                                      # the chain id, or the script refuses
   pnpm exec hardhat run scripts/deploy.ts --network baseSepolia
   Remove-Item Env:DEPLOYER_PRIVATE_KEY, Env:DEPLOY_CONFIRM
   ```

   [scripts/deploy.ts](../../packages/contracts/scripts/deploy.ts) deploys with CREATE2 through the deterministic deployment proxy and prints `<chain>: CoaRegistry at <address> (tx <hash>)`, or `(already deployed)` if the contract is already at that address. It writes [deployments/](../../deployments/README.md)`<chain id>.json`: the address, deployer, salt, transaction, block, the init-code and runtime-bytecode hashes, and the compiler settings. It refuses a chain whose proxy is missing, and any chain it does not list ([deploy-lib.ts](../../packages/contracts/scripts/deploy-lib.ts)).

2. **Check the address.** It must be the address [deployments/README.md](../../deployments/README.md) gives for version 1, and the same on both chains. Another address means other bytecode than the reviewed contract: stop and find out why.

3. **Commit each deployment record** (spec 7.6), with a message naming the plan task.

4. **Verify the source** on each chain's block explorer and on Sourcify (spec 7.6). Gap: nothing in the repository does this yet; the compiler settings to use are in the deployment record. It publishes the source, so it waits for the licence decision (P8.4).

5. **Note each chain's deployment block** (`blockNumber` in the record) for `EVENTS_FROM_BLOCK`. When the record says the contract was already deployed (no transaction), find the deployment block on a block explorer.

6. **Set up and deploy the infrastructure.** Follow [tools/infra/README.md](../../tools/infra/README.md), "Setting it up", steps 4 and 5. In the `staging` environment:
   - `WORKER_CHAINS`: both chains, the records chain and the seal chain, each with a witness from another provider, for example `84532=<provider one>|<provider two>,11155111=<provider one>|<provider two>`.
   - `VERIFIER_RPC`: both chains, two or more providers each.
   - `EVENTS_FROM_BLOCK`: `84532=<block>,11155111=<block>` from step 5. Without it the worker reads every new organization's events from block 0, 5,000 blocks a tick.
   - `FEE_CAP_GWEI`, `OPERATOR_EMAIL`, and the rest as the table there says.

   Then run the workflow (or use the Actions page):

   ```powershell
   gh workflow run deploy-staging.yml --ref main
   ```

   Add the DNS records its summary lists, wait for them to resolve, and run it again with the domains bound:

   ```powershell
   gh workflow run deploy-staging.yml --ref main -f bind_domains=true
   ```

7. **The database.** The apps create the schema the first time they open the database: every process applies the migrations not yet applied ([packages/db/migrations](../../packages/db/migrations)), under a lock. Nothing to run by hand.

8. **Add each lab** with [RB-02](RB-02-add-an-organization.md).

### Check that it worked

- `https://<console host>/healthz` and each verification host's `/healthz` answer.
- The worker's log in Log Analytics starts with `worker running for chains 84532, 11155111`, and once an organization exists, has a `metrics` line for it every minute and no `organization failed this tick`.
- Each lab's first qualification run passes ([qualification.md](../validation/qualification.md)). It is the end-to-end check of the deployment: identity, recording, both verifiers, and the audit trail, read from the chain.
- Nothing sends a test alert. The first real alert email is the check that alerts reach the operator.

### Production, when it comes

Production follows Part A with the mainnet chains and adds what [tools/infra/README.md](../../tools/infra/README.md), "Before production", and the open items of [docs/security.md](../security.md#open-items) list: files locked for 7 years (`retentionDays` 2557) and the immutability policy locked, which is irreversible and the owner's decision; at least one gateway replica; private networking for the database and Key Vault; the database's high availability; a database login with only the application role's rights, and migrations run apart from the apps. The admin key ceremony (P11.2) and funding the signer on both chains (P11.4, rule R5) are the owner's. Gap: there is no production workflow; the staging one deploys only to the `staging` environment.

## Part B: deploying a release

### Preconditions

- The release's commit is on `main`, and its CI run passed, including the *Reproducible verifier build* job, which checks that Windows and Linux give the same verifier build hash. A run in which that job did not run does not give a hash to publish.
- The Security workflow passed on that commit, and the checklist in [docs/security.md](../security.md#before-a-release) is done.

### Steps

1. **Write the change log entry.** In [CHANGELOG.md](../../CHANGELOG.md), move what is under Unreleased into the version's entry, `0.<phase>.<n>` until launch and `1.0.0` at launch, with its validation impact: Re-qualify, Assess, or None. Commit and push it, and let CI pass on that commit.

2. **Tag the commit** (an annotated tag, as `v0.9.0` and `v0.9.1` are):

   ```powershell
   git tag -a v0.10.0 -m "v0.10.0: <one line on what it is>"
   git push origin v0.10.0
   ```

3. **Collect the release's facts** from that commit's CI run:

   ```powershell
   gh run list --workflow ci.yml --branch main --limit 5        # the run of the tagged commit
   gh run download <run id> --name verifier-build-linux --dir release\verifier
   (Get-Content release\verifier\build.json | ConvertFrom-Json).hash   # the verifier build hash
   gh run download <run id> --name coa-agent-windows --dir release\agent
   Get-FileHash release\agent\coa-agent.exe -Algorithm SHA256
   gh run download <run id> --name validation-pack --dir release\validation-pack
   Compress-Archive release\validation-pack release\validation-pack-v0.10.0.zip
   ```

   The `coa-agent-windows` artifact is kept for 30 days, so collect it soon after the run.

4. **Publish the release.** The notes say what changed since the last release, what waits for the owner, the verifier build hash, the SHA-256 of `coa-agent.exe`, and the CI run.

   ```powershell
   gh release create v0.10.0 --verify-tag --title "v0.10.0" --notes-file release\notes.md `
     release\validation-pack-v0.10.0.zip release\agent\coa-agent.exe
   ```

5. **Tell each lab before deploying:** the change log entry, its validation impact, the verifier build hash, and the date. Each lab assesses the release ([SOP-01](../validation/procedures/SOP-01-validation-and-change-control.md), "Accepting a new release"). A release that reaches a lab's deployment before the lab approved it is a deviation the lab must record, so agree the date with every lab the deployment serves. When the impact is Re-qualify, each lab runs `coa-agent qualify --verifier-hash <hash>` right after the deployment and issues no COA until it passes.

6. **See whether the release changes the database:**

   ```powershell
   git diff --stat v0.9.1 v0.10.0 -- packages/db/migrations
   ```

   A new migration is applied when the new images first start, and deploying older images does not undo it. That decides how to back out (below).

7. **Note the time** just before deploying, for a point-in-time restore if one is ever needed ([RB-06](RB-06-restore.md)).

8. **Deploy the tag:**

   ```powershell
   gh workflow run deploy-staging.yml --ref v0.10.0
   ```

   The workflow builds both images from the tag's commit, tags them with the commit (`vcoa-gateway:<commit>`, `vcoa-worker:<commit>`), and deploys them.

### Check that it worked

- The workflow's image build log prints `verifier build hash <hash>` ([Dockerfile](../../tools/infra/Dockerfile)). It equals the hash in the release notes.
- `/healthz` answers on the console host and each verification host.
- The worker's log shows `worker running for chains ...`, then `metrics` lines, and no `organization failed this tick`.
- In each lab's console the dashboard's queue drains and no new alert appears.
- A recent COA still verifies: `coa-verify <link> --rpc <endpoint 1> --rpc <endpoint 2>` (on a development machine, `node --conditions=source packages/cli/src/bin.ts` in place of `coa-verify`).
- Each lab that must qualify does so. Step Q7 fetches every file of the deployed verifier, recomputes its build hash, and compares it with the release's ([qualification.md](../validation/qualification.md)).

### Back out

- **No migration since the previous release:** deploy the previous tag again (`gh workflow run deploy-staging.yml --ref v0.9.1`). Or point each app at the previous images, which stay in the registry under their commit, and are replaced again by the next workflow run:

  ```bash
  az containerapp update -g vcoa-staging -n vcoa-stg-gateway --image <registry>.azurecr.io/vcoa-gateway:<previous commit>
  az containerapp update -g vcoa-staging -n vcoa-stg-worker  --image <registry>.azurecr.io/vcoa-worker:<previous commit>
  ```

- **A migration was added:** older code on the newer schema is untested. Fix forward with a new release. Restoring the database to the time noted in step 7 ([RB-06](RB-06-restore.md)) is the last resort: the database then loses everything since, which the chain cross-check reports.
- Either way, tell the labs. A lab that qualified the new release is now running the old one, and records it under SOP-01.

## What is recorded

- The tag, the GitHub release with its notes and files, the CI run, and the *Deploy staging* run, which the GitHub repository keeps.
- The change log entry, in the repository.
- The images in the registry, each named by its commit.
- The `schema_migrations` table: each migration applied, with its time.
- The labs' assessments and qualification reports, in their own records.
- A deployment writes nothing to the application's audit log.

## References

- [SPEC.md 7.6](../../SPEC.md#76-build-and-deployment), [SPEC.md 8.4](../../SPEC.md#84-why-base-and-what-it-costs-in-trust) (rules R1, R2, R5), [SPEC.md 9.4](../../SPEC.md#94-public-verifier), [SPEC.md 12](../../SPEC.md#12-technology-and-repository-layout) (Hosting), [SPEC.md 13](../../SPEC.md#13-testing-and-validation).
- [CLAUDE.md](../../CLAUDE.md), "Releases"; [tools/infra/README.md](../../tools/infra/README.md); [docs/validation/README.md](../validation/README.md).
- Plan P5.9 (reproducible build), P8.2 (staging), P8.4 (test networks), P11.3 and P11.4 (production).
- Tests: [tools/infra/test/main.test.ts](../../tools/infra/test/main.test.ts) (the template), [packages/contracts/test/deploy.ts](../../packages/contracts/test/deploy.ts) (the deterministic deployment and its record), [tests/e2e/qualify.test.ts](../../tests/e2e/qualify.test.ts) (the qualification run against a whole local deployment), and CI's *Container images* and *Reproducible verifier build* jobs.
