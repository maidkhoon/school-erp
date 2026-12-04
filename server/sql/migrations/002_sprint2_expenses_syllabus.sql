-- Sprint 2: Expense Accounting & Chapter-wise Syllabus Progress
-- Strictly tenant-isolated via school_id + app_school() RLS.

CREATE TABLE IF NOT EXISTS expenses (
  id           SERIAL PRIMARY KEY,
  school_id    INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  category     TEXT NOT NULL,
  amount       NUMERIC(10,2) NOT NULL CHECK (amount > 0),
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  vendor       TEXT,
  bill_key     TEXT,
  bill_data    TEXT,
  notes        TEXT,
  created_by   INT REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS expenses_school_date ON expenses (school_id, expense_date DESC);

CREATE TABLE IF NOT EXISTS syllabus_topics (
  id           SERIAL PRIMARY KEY,
  school_id    INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  class_id     INT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  subject      TEXT NOT NULL,
  chapter_name TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed')),
  completed_on DATE,
  updated_by   INT REFERENCES users(id) ON DELETE SET NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (class_id, subject, chapter_name)
);
CREATE INDEX IF NOT EXISTS syllabus_school_class ON syllabus_topics (school_id, class_id, subject);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['expenses', 'syllabus_topics']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_school()) WITH CHECK (school_id = app_school())', t);
  END LOOP;
END $$;
