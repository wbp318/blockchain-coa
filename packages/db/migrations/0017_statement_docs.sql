-- A document an issuer vouches for by recording its hash as a Statement (spec 14.1 to 14.3): a
-- regulator's list of licensed labs, a lab's transparency report, a brand's acknowledgment. The row
-- keeps the document the issuer serves; the chain holds only the hash. `subject` is what a
-- document is about (a period, a COA), and one subject has at most one document in force: a
-- replacement revokes the one before it.
create table statement_docs (
  org_id       uuid not null references organizations(id),
  record_hash  text not null check (record_hash ~ '^[0-9a-f]{64}$'),
  type         text not null check (type in ('licensed-labs', 'transparency-report', 'brand-ack')),
  subject      text not null,
  document     jsonb not null,
  state        text not null check (state in ('active', 'revoked')),
  created_by   text not null,
  created_at   timestamptz not null,
  revoked_at   timestamptz,
  primary key (org_id, record_hash)
);
create unique index statement_docs_one_active on statement_docs (org_id, type, subject) where state = 'active';

alter table statement_docs enable row level security;
create policy org_isolation on statement_docs
  using (org_id = current_org()) with check (org_id = current_org());
grant select, insert, update, delete on statement_docs to app;
