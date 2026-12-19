-- Passkeys (spec 9.1): a second factor beside TOTP. The row keeps the public half only: the
-- credential id and the key (an ES256 public key, SPKI, both base64url), and the authenticator's
-- signature counter, which only ever rises. A challenge for the next passkey ceremony waits on the
-- session it was made for, for five minutes, and is used once.
create table passkeys (
  id            uuid primary key,
  org_id        uuid not null references organizations(id),
  user_id       uuid not null references users(id),
  credential_id text not null,
  public_key    text not null,
  sign_count    bigint not null default 0 check (sign_count >= 0),
  name          text not null check (length(name) between 1 and 80),
  created_at    timestamptz not null,
  last_used_at  timestamptz
);
create unique index passkeys_credential on passkeys (credential_id);
create index passkeys_user on passkeys (user_id);

alter table passkeys enable row level security;
create policy org_isolation on passkeys
  using (org_id = current_org()) with check (org_id = current_org());
grant select, insert, update, delete on passkeys to app;

alter table sessions add column webauthn_challenge text;
alter table sessions add column webauthn_challenge_at timestamptz;
