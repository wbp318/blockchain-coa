-- P8.7: alerts reach the operator (spec 9.3, 11). The worker writes each new alert once to the
-- structured log, where the deployment's log alert rules pick it up and notify the operator;
-- reported_at marks it written. Alerts raised before this are not sent again.
alter table alerts add column reported_at timestamptz;
update alerts set reported_at = created_at;
create index alerts_unreported on alerts (id) where reported_at is null;
