-- P9.4: the console's evidence list (spec 9.1, "Evidence batches and leaves; search by sample").
-- Leaves newest first, a batch's leaves in order, and the leaves naming a lab sample.
create index evidence_leaves_newest on evidence_leaves (org_id, seq);
create index evidence_leaves_batch on evidence_leaves (org_id, batch_id, leaf_index);
create index evidence_leaves_samples on evidence_leaves using gin ((leaf -> 'labSampleIds'));
