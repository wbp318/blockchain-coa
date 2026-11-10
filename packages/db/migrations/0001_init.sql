-- Verified COA service schema, spec section 9.7.
--
-- Every table carries org_id. Requests run as the role `app`, which row-level security confines
-- to the organization named by the transaction setting app.org_id. Operator tasks (creating an
-- organization, the worker listing organizations) run as the owning role, which RLS does not
-- confine (RLS is enabled, not forced).

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'app') then
    create role app nologin;
  end if;
end $$;
do $$ begin
  execute format('grant app to %I', current_user);
exception when others then null; -- already a member, or a superuser that needs no grant
end $$;

create or replace function current_org() returns uuid
  language sql stable
  as $$ select nullif(current_setting('app.org_id', true), '')::uuid $$;

-- ---------------------------------------------------------------- organizations and people

create table organizations (
  id               uuid primary key,
  slug             text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  name             text not null,
  chain_id         integer not null,
  registry         text not null check (registry ~ '^0x[0-9a-f]{40}$'),
  issuer_id        bigint not null check (issuer_id >= 1),
  domain           text not null,
  verify_base_url  text not null,
  profile          text not null default 'generic',
  settings         jsonb not null default '{}',
  created_at       timestamptz not null default now()
);

create table users (
  id             uuid primary key,
  org_id         uuid not null references organizations(id),
  email          text not null,
  name           text not null,
  password_hash  text not null,
  totp_secret    text,
  disabled_at    timestamptz,
  created_at     timestamptz not null default now(),
  unique (org_id, email)
);

create table memberships (
  org_id      uuid not null references organizations(id),
  user_id     uuid not null references users(id),
  roles       text[] not null default '{}'
                check (roles <@ array['receiver','publisher','approver','admin','auditor']::text[]),
  created_at  timestamptz not null default now(),
  primary key (org_id, user_id)
);

create table sessions (
  id                uuid primary key,
  org_id            uuid not null references organizations(id),
  user_id           uuid not null references users(id),
  token_hash        text not null unique,
  second_factor_at  timestamptz,
  created_at        timestamptz not null default now(),
  expires_at        timestamptz not null,
  revoked_at        timestamptz
);

create table api_keys (
  id            uuid primary key,
  org_id        uuid not null references organizations(id),
  name          text not null,
  key_hash      text not null unique,
  scopes        text[] not null
                  check (scopes <@ array['intake:write','coa:write','coa:publish','evidence:write','read']::text[]),
  created_by    uuid references users(id),
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);

-- ---------------------------------------------------------------- keys

create table signers (
  id            uuid primary key,
  org_id        uuid not null references organizations(id),
  chain_id      integer not null,
  address       text not null check (address ~ '^0x[0-9a-f]{40}$'),
  key_ref       text not null,
  valid_from    timestamptz,
  valid_until   timestamptz,
  invalid_from  timestamptz,
  status        text not null default 'pending'
                  check (status in ('pending','active','ended','invalidated')),
  created_at    timestamptz not null default now(),
  unique (org_id, chain_id, address)
);

create table vrf_keys (
  org_id      uuid not null references organizations(id),
  key_id      text not null check (key_id ~ '^[a-z0-9-]{1,32}$'),
  public_key  text not null check (public_key ~ '^[0-9a-f]{96}$'),
  secret_ref  text not null,
  status      text not null check (status in ('active','retired','lost')),
  valid_from  timestamptz not null,
  lost_at     timestamptz,
  primary key (org_id, key_id)
);

-- ---------------------------------------------------------------- records

create table batches (
  org_id         uuid not null references organizations(id),
  scheme         text not null,
  jurisdiction   text not null,
  normalized_id  text not null,
  key_id         text not null,
  sigma          text not null check (sigma ~ '^[0-9a-f]{192}$'),
  batch_ref      text not null check (batch_ref ~ '^[0-9a-f]{64}$'),
  first_seen     timestamptz not null default now(),
  primary key (org_id, scheme, jurisdiction, normalized_id, key_id),
  foreign key (org_id, key_id) references vrf_keys(org_id, key_id)
);
create index batches_ref on batches (org_id, batch_ref);

create table intakes (
  org_id       uuid not null references organizations(id),
  intake_id    text not null,
  record       jsonb not null,
  record_hash  text not null check (record_hash ~ '^[0-9a-f]{64}$'),
  batch_ref    text,
  purpose      text not null,
  received_at  timestamptz not null,
  state        text not null default 'queued'
                 check (state in ('queued','recorded','finalized','revoked','failed')),
  created_by   text not null,
  created_at   timestamptz not null default now(),
  primary key (org_id, intake_id),
  unique (org_id, record_hash)
);

create table coas (
  org_id             uuid not null references organizations(id),
  coa_id             text not null,
  state              text not null default 'reserved'
                       check (state in ('reserved','draft','submitted','approved','recorded',
                                        'superseded','revoked','failed')),
  draft              jsonb,
  record             jsonb,
  record_hash        text check (record_hash ~ '^[0-9a-f]{64}$'),
  file_sha256        text check (file_sha256 ~ '^[0-9a-f]{64}$'),
  file_key           text,
  file_name          text,
  file_size          bigint,
  intake_id          text,
  no_intake_reason   text check (no_intake_reason in ('legacy','intake-not-recorded','other')),
  supersedes_coa_id  text,
  submitted_by       text,
  submitted_at       timestamptz,
  approved_by        text,
  approved_at        timestamptz,
  revocation         jsonb,
  unpublished_at     timestamptz,
  created_by         text not null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  primary key (org_id, coa_id),
  unique (org_id, record_hash)
);
create index coas_file on coas (org_id, file_sha256);

-- ---------------------------------------------------------------- chain

create table chain_ops (
  id               bigint generated always as identity primary key,
  org_id           uuid not null references organizations(id),
  op               text not null check (op in ('record','revoke')),
  record_hash      text not null check (record_hash ~ '^[0-9a-f]{64}$'),
  payload          jsonb not null,
  state            text not null default 'queued'
                     check (state in ('queued','submitted','confirmed','finalized','failed')),
  tx_hash          text,
  nonce            bigint,
  block_number     bigint,
  block_hash       text,
  attempts         integer not null default 0,
  next_attempt_at  timestamptz not null default now(),
  error            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index chain_ops_queue on chain_ops (org_id, state, next_attempt_at);

create table chain_records (
  org_id        uuid not null references organizations(id),
  record_hash   text not null check (record_hash ~ '^[0-9a-f]{64}$'),
  kind          integer not null,
  tx_hash       text not null,
  block_number  bigint not null,
  block_hash    text not null,
  recorded_at   timestamptz not null,
  finalized_at  timestamptz,
  effective     integer,
  updated_at    timestamptz not null default now(),
  primary key (org_id, record_hash)
);

create table evidence_batches (
  org_id      uuid not null references organizations(id),
  id          bigint generated always as identity,
  root        text check (root ~ '^[0-9a-f]{64}$'),
  size        integer not null default 0,
  state       text not null default 'open' check (state in ('open','closed','recorded','finalized')),
  created_at  timestamptz not null default now(),
  closed_at   timestamptz,
  primary key (org_id, id)
);

create table evidence_leaves (
  org_id      uuid not null references organizations(id),
  leaf_hash   text not null check (leaf_hash ~ '^[0-9a-f]{64}$'),
  leaf        jsonb not null,
  batch_id    bigint,
  leaf_index  integer,
  proof       jsonb,
  created_at  timestamptz not null default now(),
  primary key (org_id, leaf_hash)
);

create table seals (
  org_id         uuid not null references organizations(id),
  seal_hash      text not null check (seal_hash ~ '^[0-9a-f]{64}$'),
  document       jsonb not null,
  from_block     bigint not null,
  to_block       bigint not null,
  chain_id       integer not null,
  tx_hash        text,
  state          text not null default 'queued' check (state in ('queued','recorded','finalized')),
  created_at     timestamptz not null default now(),
  primary key (org_id, seal_hash)
);

create table seal_leaves (
  org_id      uuid not null references organizations(id),
  seal_hash   text not null,
  leaf_index  integer not null,
  log         jsonb not null,
  primary key (org_id, seal_hash, leaf_index)
);

-- ---------------------------------------------------------------- audit log and idempotency

create table audit_log (
  org_id     uuid not null references organizations(id),
  seq        bigint not null check (seq >= 1),
  at         text not null,
  actor      text not null,
  action     text not null,
  subject    text not null,
  data       jsonb not null,
  prev_hash  text not null check (prev_hash ~ '^[0-9a-f]{64}$'),
  hash       text not null check (hash ~ '^[0-9a-f]{64}$'),
  primary key (org_id, seq)
);

-- Append-only, even for the owning role.
create or replace function audit_log_append_only() returns trigger
  language plpgsql as $$
begin
  raise exception 'audit_log is append-only';
end $$;
create trigger audit_log_no_update before update or delete on audit_log
  for each row execute function audit_log_append_only();
create trigger audit_log_no_truncate before truncate on audit_log
  for each statement execute function audit_log_append_only();

create table idempotency_keys (
  org_id        uuid not null references organizations(id),
  key           text not null,
  request_hash  text not null,
  status_code   integer not null,
  response      jsonb not null,
  created_at    timestamptz not null default now(),
  primary key (org_id, key)
);

-- ---------------------------------------------------------------- row-level security

do $$
declare
  t text;
begin
  foreach t in array array[
    'users','memberships','sessions','api_keys','signers','vrf_keys','batches','intakes','coas',
    'chain_ops','chain_records','evidence_batches','evidence_leaves','seals','seal_leaves',
    'audit_log','idempotency_keys'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format(
      'create policy org_isolation on %I using (org_id = current_org()) with check (org_id = current_org())', t);
    execute format('grant select, insert, update, delete on %I to app', t);
  end loop;
end $$;

alter table organizations enable row level security;
create policy org_isolation on organizations using (id = current_org());
grant select, update on organizations to app;

-- The app role never updates or deletes audit entries.
revoke update, delete, truncate on audit_log from app;
grant usage on all sequences in schema public to app;
