-- P4.8: the anchor worker (spec 9.3).

-- Each transaction the worker signs. A resend with the same nonce and a higher fee is a new row;
-- the batch's operations point at the newest. Rows are never deleted: they are the record of
-- every use of the signing key.
create table chain_txs (
  id                        bigint generated always as identity primary key,
  org_id                    uuid not null references organizations(id),
  chain_id                  integer not null,
  signer                    text not null check (signer ~ '^0x[0-9a-f]{40}$'),
  nonce                     bigint not null,
  tx_hash                   text not null check (tx_hash ~ '^0x[0-9a-f]{64}$'),
  raw                       text not null,
  max_fee_per_gas           numeric not null,
  max_priority_fee_per_gas  numeric not null,
  state                     text not null default 'sent'
                              check (state in ('sent','mined','reverted','replaced','dropped','reorged')),
  sent_at                   timestamptz not null,
  block_number              bigint,
  block_hash                text,
  gas_used                  numeric,
  effective_gas_price       numeric,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (org_id, tx_hash)
);
create index chain_txs_open on chain_txs (org_id, chain_id, state);

alter table chain_ops add column tx_id bigint references chain_txs(id);

-- What the operator must know about (spec 9.3, 11): failed operations, a low gas balance,
-- registry changes the service did not make. dedupe_key keeps a standing condition to one row.
create table alerts (
  id               bigint generated always as identity primary key,
  org_id           uuid not null references organizations(id),
  kind             text not null,
  severity         text not null check (severity in ('info','warning','critical')),
  message          text not null,
  data             jsonb not null default '{}',
  dedupe_key       text,
  created_at       timestamptz not null default now(),
  acknowledged_at  timestamptz,
  acknowledged_by  text
);
create unique index alerts_dedupe on alerts (org_id, dedupe_key) where dedupe_key is not null;

-- How far the worker has read each organization's registry events, per chain.
create table chain_cursors (
  org_id        uuid not null references organizations(id),
  chain_id      integer not null,
  name          text not null,
  block_number  bigint not null,
  primary key (org_id, chain_id, name)
);

do $$
declare
  t text;
begin
  foreach t in array array['chain_txs','alerts','chain_cursors'] loop
    execute format('alter table %I enable row level security', t);
    execute format(
      'create policy org_isolation on %I using (org_id = current_org()) with check (org_id = current_org())', t);
    execute format('grant select, insert, update, delete on %I to app', t);
  end loop;
end $$;
grant usage on all sequences in schema public to app;
