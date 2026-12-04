-- Sprint 1: Printable Certificates (TC, Bonafide, Character), ID Card profile fields, and PTM Scheduler.
-- Idempotent and strictly tenant-isolated via school_id + app_school() RLS.

-- 1. ID card profile fields (photo stored as small data URL like schools.logo, zero external bucket dependency)
ALTER TABLE students ADD COLUMN IF NOT EXISTS blood_group TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS dob         DATE;
ALTER TABLE students ADD COLUMN IF NOT EXISTS photo       TEXT;

ALTER TABLE staff    ADD COLUMN IF NOT EXISTS blood_group TEXT;
ALTER TABLE staff    ADD COLUMN IF NOT EXISTS photo       TEXT;

-- Gap-free per-school certificate serial counter (mirrors schools.next_receipt)
ALTER TABLE schools  ADD COLUMN IF NOT EXISTS next_cert_no INT NOT NULL DEFAULT 1;

-- 2. Certificates table
CREATE TABLE IF NOT EXISTS certificates (
  id           SERIAL PRIMARY KEY,
  school_id    INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  student_id   INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  type         TEXT NOT NULL CHECK (type IN ('TC', 'BONAFIDE', 'CHARACTER')),
  serial_no    TEXT NOT NULL,
  issued_on    DATE NOT NULL DEFAULT CURRENT_DATE,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  qr_hash      TEXT NOT NULL UNIQUE,
  issued_by    INT REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (school_id, serial_no)
);
CREATE INDEX IF NOT EXISTS certificates_school_student ON certificates (school_id, student_id, id DESC);

-- 3. Parent-Teacher Meeting (PTM) slots
CREATE TABLE IF NOT EXISTS ptm_slots (
  id         SERIAL PRIMARY KEY,
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  teacher_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date       DATE NOT NULL,
  start_time TEXT NOT NULL,
  end_time   TEXT NOT NULL,
  parent_id  INT REFERENCES users(id) ON DELETE SET NULL,
  student_id INT REFERENCES students(id) ON DELETE SET NULL,
  status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'booked', 'cancelled')),
  notes      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (school_id, teacher_id, date, start_time),
  CHECK (status <> 'booked' OR (parent_id IS NOT NULL AND student_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ptm_slots_school_date   ON ptm_slots (school_id, date, teacher_id);
CREATE INDEX IF NOT EXISTS ptm_slots_school_parent ON ptm_slots (school_id, parent_id) WHERE parent_id IS NOT NULL;

-- 4. Row-Level Security (tenant isolation)
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['certificates', 'ptm_slots']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_school()) WITH CHECK (school_id = app_school())', t);
  END LOOP;
END $$;
