ALTER TABLE packages ADD COLUMN picked_up_checkout_id TEXT;

CREATE TABLE package_pickup_signatures (
  checkout_id TEXT PRIMARY KEY NOT NULL,
  package_id TEXT NOT NULL REFERENCES packages(package_id),
  collector_email TEXT NOT NULL CHECK (length(collector_email) BETWEEN 3 AND 254),
  signature_png_base64 TEXT NOT NULL CHECK (length(signature_png_base64) BETWEEN 12 AND 87380),
  signed_at TEXT NOT NULL
);

CREATE INDEX package_pickup_signatures_package_time_idx
  ON package_pickup_signatures(package_id, signed_at DESC);
