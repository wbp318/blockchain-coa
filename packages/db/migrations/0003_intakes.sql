-- P4.5: intake revocation notices (spec 7.2), and which stored batch reference a tracking key
-- uses on-chain (spec 6.3, "Fixing a reference at first use").

alter table intakes add column revocation jsonb;

-- A tracking key has one row per VRF key that has signed it. Exactly one of those rows holds
-- the reference written on-chain: the one made by the key that was active when the tracking key
-- was first seen. The others exist so a bundle can carry a proof under every key (6.3).
alter table batches add column on_chain boolean not null default false;
create unique index batches_on_chain on batches (org_id, scheme, jurisdiction, normalized_id)
  where on_chain;
