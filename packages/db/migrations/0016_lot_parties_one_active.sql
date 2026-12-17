-- A lot has at most one current list of parties (spec 14.1). The API serializes the changes of one
-- lot, and replaces the old list before it records the new one; this makes the rule the
-- database's own, so two requests that raced could not leave two lists in force.
create unique index lot_parties_one_active on lot_parties (org_id, batch_ref) where state = 'active';
