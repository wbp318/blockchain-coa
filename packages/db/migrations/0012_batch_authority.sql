-- P8.10: a shared batch authority (spec 14.1). In state mode a jurisdiction holds one VRF key for
-- every lab, so every lab derives the same reference for a batch. A lab that uses it keeps, per
-- tracking key, the authority's proof here instead of signing with its own keys (batches), and
-- its bundles carry that proof. The reference is fixed at first use, as with its own keys.
create table authority_batches (
  org_id         uuid not null references organizations(id),
  scheme         text not null,
  jurisdiction   text not null,
  normalized_id  text not null,
  authority      jsonb not null,
  key_id         text not null check (key_id ~ '^[a-z0-9-]{1,32}$'),
  sigma          text not null check (sigma ~ '^[0-9a-f]{192}$'),
  batch_ref      text not null check (batch_ref ~ '^[0-9a-f]{64}$'),
  first_seen     timestamptz not null,
  primary key (org_id, scheme, jurisdiction, normalized_id)
);
create index authority_batches_ref on authority_batches (org_id, batch_ref);

alter table authority_batches enable row level security;
create policy org_isolation on authority_batches
  using (org_id = current_org()) with check (org_id = current_org());
grant select, insert, update, delete on authority_batches to app;
