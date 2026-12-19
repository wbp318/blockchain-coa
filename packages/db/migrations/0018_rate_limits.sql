-- Request limits shared by every API instance (spec 9.2; threat T16): one fixed window per key.
-- `key` is a SHA-256 of the limiter's name and the thing counted (an account, a client address),
-- so the table holds no email address and no IP address. Not per organization: the sign-in and
-- public-endpoint limits are counted before an organization is known.
create table rate_limits (
  key           text primary key check (key ~ '^[0-9a-f]{64}$'),
  window_start  timestamptz not null,
  count         integer not null check (count >= 1)
);
create index rate_limits_window on rate_limits (window_start);

grant select, insert, update, delete on rate_limits to app;
