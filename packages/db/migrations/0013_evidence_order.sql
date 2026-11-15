-- P9.1: evidence batches (spec 6.4). A batch takes the waiting leaves "in creation order", and two
-- leaves can be made in the same millisecond, so each leaf gets a sequence number as it is stored.
-- The batcher reads the waiting leaves by it, and the worker finds a batch by its root.
alter table evidence_leaves add column seq bigint generated always as identity;
create index evidence_leaves_waiting on evidence_leaves (org_id, seq) where batch_id is null;
create index evidence_batches_root on evidence_batches (org_id, root);
