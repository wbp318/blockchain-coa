-- P4.7: public endpoints are found by the verification host (spec 9.2: <verifyBaseUrl>/public/v1),
-- so each organization has its own. Version 1 serves one organization per host; a proxy in front
-- strips any base path.
create function verify_host(url text) returns text language sql immutable
  as $$ select lower(substring(url from '^https?://([^/]+)')) $$;
create unique index organizations_verify_host on organizations (verify_host(verify_base_url));
