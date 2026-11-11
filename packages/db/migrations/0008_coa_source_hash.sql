-- Stamped mode (spec 6.8): the service adds the QR code to the PDF and records the stamped file;
-- the original's SHA-256 is kept here and in the record as file.sourceSha256.
alter table coas add column file_source_sha256 text;
