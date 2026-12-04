-- Homework: a teacher (or admin) posts it for one class; that class's students and their parents read it.
CREATE TABLE IF NOT EXISTS homework (
  id         SERIAL PRIMARY KEY,
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  class_id   INT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  subject    TEXT NOT NULL,
  title      TEXT NOT NULL,
  details    TEXT,
  due_date   DATE,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS homework_school_class ON homework (school_id, class_id, created_at DESC);

ALTER TABLE homework ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON homework;
CREATE POLICY tenant_isolation ON homework
  USING (school_id = app_school())
  WITH CHECK (school_id = app_school());
