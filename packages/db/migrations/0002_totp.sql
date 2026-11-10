-- TOTP enrolment and replay protection (plan P4.3).
alter table users add column totp_confirmed_at timestamptz;
alter table users add column totp_last_step bigint;
