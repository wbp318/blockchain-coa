-- The signer's gas balance as the anchor worker last saw it, per organization and chain (spec 9.1,
-- 9.3). Only the worker reads the chain with the signer's address; the console's dashboard shows
-- this observation, with the time it was made, and the days it lasts at last week's spend.
create table signer_balances (
  org_id          uuid not null references organizations(id),
  chain_id        integer not null,
  address         text not null,
  balance_wei     numeric not null,
  week_spend_wei  numeric not null,
  checked_at      timestamptz not null,
  primary key (org_id, chain_id)
);

alter table signer_balances enable row level security;
create policy org_isolation on signer_balances
  using (org_id = current_org()) with check (org_id = current_org());
grant select, insert, update, delete on signer_balances to app;
