CREATE TABLE packages (
  package_id TEXT PRIMARY KEY NOT NULL,
  carrier TEXT NOT NULL,
  tracking_number TEXT NOT NULL DEFAULT '',
  recipient_name TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  department TEXT NOT NULL,
  facility TEXT NOT NULL,
  date_received TEXT NOT NULL,
  received_by TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  purchase_order_number TEXT NOT NULL DEFAULT '',
  serial_number TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  notes TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL,
  location_details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  picked_up_by TEXT,
  picked_up_at TEXT
);

CREATE INDEX packages_status_idx ON packages(status);
CREATE INDEX packages_created_at_idx ON packages(created_at);
CREATE INDEX packages_recipient_email_idx ON packages(recipient_email);

CREATE TABLE package_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  package_id TEXT NOT NULL REFERENCES packages(package_id),
  action TEXT NOT NULL,
  detail TEXT NOT NULL,
  employee TEXT NOT NULL,
  time TEXT NOT NULL
);

CREATE INDEX package_history_package_time_idx ON package_history(package_id, time DESC);

CREATE TABLE package_photos (
  photo_id TEXT PRIMARY KEY NOT NULL,
  package_id TEXT NOT NULL REFERENCES packages(package_id),
  object_key TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size INTEGER NOT NULL CHECK (size BETWEEN 1 AND 5242880),
  uploaded_by TEXT NOT NULL,
  uploaded_at TEXT NOT NULL
);

CREATE INDEX package_photos_package_idx ON package_photos(package_id, uploaded_at DESC);
