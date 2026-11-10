-- P4.6: COA drafts and approval.

-- A superseding draft's reasonCode, reason, and authorization until approval (spec 6.2.4). From
-- approval the record carries them.
alter table coas add column supersession jsonb;

-- The batch reference recorded on-chain with the COA, so its bundle can find the proofs (6.3).
alter table coas add column batch_ref text check (batch_ref ~ '^[0-9a-f]{64}$');
