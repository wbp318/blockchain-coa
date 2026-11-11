-- P7.2: VRF key rotation (spec 10.2). A new key waits as 'pending' until the issuer document
-- that lists it is on-chain; then it becomes 'active' and the key it replaces 'retired'. A lost
-- key has the time it was declared lost. At most one key of an organization is active, and at
-- most one waits.
alter table vrf_keys drop constraint vrf_keys_status_check;
alter table vrf_keys add constraint vrf_keys_status_check
  check (status in ('pending','active','retired','lost'));
alter table vrf_keys add constraint vrf_keys_lost_at
  check ((status = 'lost') = (lost_at is not null));
create unique index vrf_keys_one_active on vrf_keys (org_id) where status = 'active';
create unique index vrf_keys_one_pending on vrf_keys (org_id) where status = 'pending';
