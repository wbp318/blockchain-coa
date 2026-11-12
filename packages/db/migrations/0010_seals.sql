-- P8.6: the Ethereum seal (spec 8.5, 9.3).
--
-- An organization's sealer: the registry and issuer under which its seals are recorded on the seal
-- chain (Ethereum), set once the lab has registered there; and the block in which its issuer was
-- registered on the records chain, where its first seal starts. All four, or none.
alter table organizations
  add column seal_chain_id integer,
  add column seal_registry text,
  add column seal_issuer_id bigint,
  add column seal_from_block bigint;
alter table organizations add constraint organizations_sealer_complete check (
  (seal_chain_id is null) = (seal_registry is null)
  and (seal_chain_id is null) = (seal_issuer_id is null)
  and (seal_chain_id is null) = (seal_from_block is null));
alter table organizations add constraint organizations_seal_elsewhere
  check (seal_chain_id is null or seal_chain_id <> chain_id);

-- Each operation names the chain it is sent to: the records chain, or the seal chain.
alter table chain_ops add column chain_id integer;
update chain_ops o set chain_id = g.chain_id from organizations g where g.id = o.org_id;
alter table chain_ops alter column chain_id set not null;
create index chain_ops_chain_state on chain_ops (org_id, chain_id, state);

-- When a seal was recorded; and a seal the registry refused, which the next seal does not follow.
alter table seals add column block_number bigint, add column recorded_at timestamptz;
alter table seals drop constraint seals_state_check;
alter table seals add constraint seals_state_check
  check (state in ('queued','recorded','finalized','failed'));
create index seals_range on seals (org_id, chain_id, to_block);
