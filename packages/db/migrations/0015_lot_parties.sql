-- A lot authority's list of a lot's parties (spec 14.1). The list is recorded on-chain as a
-- Statement under the lot's batch reference, and served at /public/v1/lots/<batchRef>/parties. A
-- new list for a lot replaces the old one: the old Statement is revoked, and its row says so.
create table lot_parties (
  org_id       uuid not null references organizations(id),
  batch_ref    text not null check (batch_ref ~ '^[0-9a-f]{64}$'),
  record_hash  text not null check (record_hash ~ '^[0-9a-f]{64}$'),
  document     jsonb not null,
  state        text not null check (state in ('active', 'revoked')),
  created_by   text not null,
  created_at   timestamptz not null,
  revoked_at   timestamptz,
  primary key (org_id, record_hash)
);
create index lot_parties_by_lot on lot_parties (org_id, batch_ref, state);

alter table lot_parties enable row level security;
create policy org_isolation on lot_parties
  using (org_id = current_org()) with check (org_id = current_org());
grant select, insert, update, delete on lot_parties to app;
