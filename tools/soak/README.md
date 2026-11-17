# Soak test

Plan task P8.9: run a lab at 10,000 records a day for three days, and replace the cost and latency
estimates in [SPEC.md](../../SPEC.md) sections 8.3 and 8.6 with measured figures.

The harness drives a lab's API the way a LIMS would, with an API key, and reads what happened from
the chain itself. It does not trust the lab's own database for any figure in the report.

## What it does

- **Load.** Records arrive at random at a steady average rate (a Poisson process), as from a busy
  lab. Each arrival is one record: a new sample's intake, or the COA for a sample whose intake was
  recorded at least 10 minutes earlier (`--coa-delay`), so intakes and COAs come in equal numbers and
  each COA's intake is already on the chain. About three samples share a lot, so the batch index
  fills as it would with retests. Every write carries an `Idempotency-Key`, so a retried request
  never acts twice (spec 9.2).
- **Chain.** Every transaction that recorded the issuer's records, read from **finalized** blocks
  only, so a reorganization cannot put a dropped transaction in the report. A record's time to the
  chain is from the request that queued it to its block's timestamp. Its cost is its share of the
  transaction's fee: gas at the effective price, plus the layer-1 data fee and operator fee that an
  OP Stack receipt reports.
- **Balance check.** The signer's balance is read now and then. Between two readings, the fall in the
  balance must equal the sum of the fees in the receipts; the report shows any difference to the wei,
  which would mean a fee the receipts do not show.
- **Seals.** With `--seal-rpc`, the lab's published seals (spec 8.5) recorded during the run, and
  what each cost on the seal chain.
- **Resuming.** Everything goes into `events.jsonl` as it happens. Start the same command again with
  the same `--out` and the run carries on. `soak report <dir>` rebuilds the report from the log at
  any time, mid-run included.

## The report

`report.md` and `report.json` in the output directory:

- records queued, on the chain, still pending, and refused, and the evidence roots the service
  recorded itself (the hourly audit-log checkpoint, spec 9.3);
- time to the chain (median, 95th and 99th percentiles, maximum) and the share within 60 seconds,
  against the target of 95% (spec 9.3 and 11);
- time to a finalized block, as the run saw it (an upper bound, to within the poll interval);
- gas and fee a record, records a transaction, the layer-1 fee's share, a day-by-day table;
- the balance check;
- seal costs, and checkpoint costs: transactions that carried only evidence roots are in the totals
  and the balance check, but not in the figures a record, since one comes each hour whatever the
  volume;
- a month at 200, 2,000, and 10,000 records a day: the worker's batching at each volume (up to 50
  records, or whatever waits once the oldest is 5 seconds old) gives a mix of transaction sizes,
  weighed against the run's own transactions of those sizes at the run's median gas price, plus a
  month of daily seals and hourly checkpoints. A volume whose common sizes the run did not see at
  least 3 times each is not projected: nothing is extrapolated.

Dollar figures use `--eth-usd` (default 2130, the price spec 8.3's estimates assume, so the two compare
directly).

## On this computer

```powershell
pnpm soak local                       # 2,000 records at 10,000 a day, 100 times faster than real time
pnpm soak local --records 10000 --speed 50 --block-seconds 2
```

A Hardhat chain mining a block every 2 seconds (as Base does), the API over HTTP, and the worker on a
real clock. The gas figures and the API's and worker's timings are real; the fees are the local
chain's and mean nothing. Compressing time also fills transactions faster than a real day would, so
the run shows the system's headroom more than its real batching. Output goes to `soak-output/`
(not committed).

## On staging, for the three-day run (the owner's part)

Staging must be up (P8.2) and the registry on Base Sepolia and Ethereum Sepolia (P8.4, P8.5).

1. **A soak organization**, separate from the demonstration lab so its batch index stays clean:
   its own issuer on Base Sepolia, profile `generic`, and its own signer key (add `signer-soak-lab`
   to `SIGNER_KEYS`). Fund the signer from a faucet. At Base mainnet's fee floor (spec 8.6) three days
   of 10,000 records would take about 0.03 ETH; Base Sepolia's fees differ, so start with 0.1 and let
   the balance alert (spec 9.3) say when to top up. The report says what the run really took.
2. **Automatic publishing on**, and an **API key** with `intake:write`, `coa:write`, `coa:publish`,
   and `read`, both in the console's settings, by an administrator.
3. **Run it** from any computer that stays on for three days (or resume it after a restart):

   ```powershell
   $env:VCOA_SOAK_KEY = "<the API key>"
   pnpm soak run --api https://console.staging.<domain> --verify https://verify.soak.staging.<domain> `
     --rpc <a Base Sepolia endpoint> --seal-rpc <an Ethereum Sepolia endpoint> `
     --records-per-day 10000 --hours 72 --eth-usd <today's price> --out soak-output/staging
   ```

   Use RPC endpoints from P8.3. Every 15 seconds the run asks for the finalized block and the new
   blocks' logs, then a receipt and a block for each transaction found: about 25,000 requests a day
   at this volume.
4. **Afterwards**: copy the measured figures into spec 8.3 (cost a record) and 8.6 (the budget table),
   with the date, the network, and the ETH price, and commit the report under `docs/soak/`.

Ctrl-C stops the arrivals and writes the report for what happened so far; a second Ctrl-C quits at
once.
