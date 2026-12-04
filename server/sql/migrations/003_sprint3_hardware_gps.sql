-- Sprint 3: Biometric/RFID Webhook, Barcode Library Fines, and Live Bus GPS Tracking
-- Strictly tenant-isolated via school_id + app_school() RLS.

-- 1. Biometric / RFID devices & punch source
ALTER TABLE students         ADD COLUMN IF NOT EXISTS rfid_tag TEXT;
ALTER TABLE staff            ADD COLUMN IF NOT EXISTS rfid_tag TEXT;
ALTER TABLE attendance       ADD COLUMN IF NOT EXISTS source   TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE staff_attendance ADD COLUMN IF NOT EXISTS source   TEXT NOT NULL DEFAULT 'manual';

CREATE UNIQUE INDEX IF NOT EXISTS students_rfid_uq ON students (school_id, rfid_tag) WHERE rfid_tag IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS staff_rfid_uq    ON staff    (school_id, rfid_tag) WHERE rfid_tag IS NOT NULL;

CREATE TABLE IF NOT EXISTS biometric_devices (
  id           SERIAL PRIMARY KEY,
  school_id    INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  device_code  TEXT NOT NULL UNIQUE,
  key_hash     TEXT NOT NULL,
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Barcode Library + overdue fines
ALTER TABLE library_books  ADD COLUMN IF NOT EXISTS barcode     TEXT;
ALTER TABLE library_issues ADD COLUMN IF NOT EXISTS fine_amount NUMERIC(10,2) NOT NULL DEFAULT 0;
ALTER TABLE library_issues ADD COLUMN IF NOT EXISTS fine_paid   BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS library_books_barcode_uq ON library_books (school_id, barcode) WHERE barcode IS NOT NULL;

-- 3. Live Bus GPS Tracking
CREATE TABLE IF NOT EXISTS gps_pings (
  id          BIGSERIAL PRIMARY KEY,
  school_id   INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  route_id    INT NOT NULL REFERENCES transport_routes(id) ON DELETE CASCADE,
  lat         DOUBLE PRECISION NOT NULL,
  lng         DOUBLE PRECISION NOT NULL,
  speed       REAL,
  heading     REAL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gps_pings_route_idx ON gps_pings (school_id, route_id, recorded_at DESC);

-- 4. Row-Level Security
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['biometric_devices', 'gps_pings']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_school()) WITH CHECK (school_id = app_school())', t);
  END LOOP;
END $$;
