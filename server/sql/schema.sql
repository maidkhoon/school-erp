-- School ERP (multi-tenant: shared database, every school-owned table carries school_id).
-- Idempotent: safe to run on a fresh database and on the older single-school install.

-- ===== Platform =====
CREATE TABLE IF NOT EXISTS plans (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  max_students  INT,            -- NULL = unlimited
  price_monthly INT             -- NULL = not set by the platform owner yet
);
INSERT INTO plans (id, name, max_students) VALUES
  ('trial','Free Trial',100), ('starter','Starter',500), ('standard','Standard',2000), ('unlimited','Unlimited',NULL)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS schools (
  id          SERIAL PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,29}$'),
  name        TEXT NOT NULL,
  plan_id     TEXT NOT NULL DEFAULT 'trial' REFERENCES plans(id),
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  valid_until TIMESTAMPTZ,      -- NULL = no expiry; otherwise access ends at this time
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         BIGSERIAL PRIMARY KEY,
  school_id  INT REFERENCES schools(id) ON DELETE CASCADE,
  user_id    INT,
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  TEXT,
  detail     JSONB,
  ip         TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_school_idx ON audit_log(school_id, created_at DESC);

-- ===== School data =====
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  school_id     INT REFERENCES schools(id) ON DELETE CASCADE, -- NULL only for platform super_admin
  name          TEXT NOT NULL,
  username      TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS classes (
  id        SERIAL PRIMARY KEY,
  school_id INT REFERENCES schools(id) ON DELETE CASCADE,
  name      TEXT NOT NULL,            -- e.g. 'Class V'
  section   TEXT NOT NULL DEFAULT ''  -- e.g. 'A' or ''
);
CREATE TABLE IF NOT EXISTS teacher_classes (
  user_id  INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  class_id INT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, class_id)
);
CREATE TABLE IF NOT EXISTS students (
  id             SERIAL PRIMARY KEY,
  school_id      INT REFERENCES schools(id) ON DELETE CASCADE,
  admission_no   TEXT NOT NULL,
  name           TEXT NOT NULL,
  class_id       INT REFERENCES classes(id) ON DELETE SET NULL,
  roll_no        INT,
  guardian_name  TEXT,
  guardian_phone TEXT,
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS attendance (
  id         SERIAL PRIMARY KEY,
  student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  date       DATE NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('P','A','L')), -- Present, Absent, Leave
  marked_by  INT REFERENCES users(id),
  marked_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, date)
);
CREATE INDEX IF NOT EXISTS attendance_date_idx ON attendance(date);
CREATE TABLE IF NOT EXISTS staff (
  id          SERIAL PRIMARY KEY,
  school_id   INT REFERENCES schools(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  designation TEXT,
  phone       TEXT,
  active      BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE IF NOT EXISTS staff_attendance (
  id        SERIAL PRIMARY KEY,
  staff_id  INT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  date      DATE NOT NULL,
  status    TEXT NOT NULL CHECK (status IN ('P','A','L')),
  marked_by INT REFERENCES users(id),
  UNIQUE (staff_id, date)
);
-- Which parents were alerted (WhatsApp link opened; SMS provider can be added later)
CREATE TABLE IF NOT EXISTS alert_log (
  id         SERIAL PRIMARY KEY,
  student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  date       DATE NOT NULL,
  channel    TEXT NOT NULL DEFAULT 'whatsapp',
  sent_by    INT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, date, channel)
);

-- ===== Upgrade path from the single-school install =====
ALTER TABLE users    ADD COLUMN IF NOT EXISTS school_id INT REFERENCES schools(id) ON DELETE CASCADE;
ALTER TABLE classes  ADD COLUMN IF NOT EXISTS school_id INT REFERENCES schools(id) ON DELETE CASCADE;
ALTER TABLE students ADD COLUMN IF NOT EXISTS school_id INT REFERENCES schools(id) ON DELETE CASCADE;
ALTER TABLE staff    ADD COLUMN IF NOT EXISTS school_id INT REFERENCES schools(id) ON DELETE CASCADE;

ALTER TABLE users    DROP CONSTRAINT IF EXISTS users_username_key;
ALTER TABLE classes  DROP CONSTRAINT IF EXISTS classes_name_section_key;
ALTER TABLE students DROP CONSTRAINT IF EXISTS students_admission_no_key;
ALTER TABLE users    DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users    DROP CONSTRAINT IF EXISTS users_school_role_check;

-- Upgrade path only: rows from before multi-school support (no school_id) are moved into one school. No effect on a fresh database.
DO $$
DECLARE sid INT;
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE school_id IS NULL AND role IN ('admin','teacher'))
     OR EXISTS (SELECT 1 FROM classes WHERE school_id IS NULL)
     OR EXISTS (SELECT 1 FROM students WHERE school_id IS NULL)
     OR EXISTS (SELECT 1 FROM staff WHERE school_id IS NULL) THEN
    INSERT INTO schools (slug, name, plan_id) VALUES ('svm-karsog','Saraswati Vidya Mandir Senior Secondary School, Karsog','unlimited')
      ON CONFLICT (slug) DO UPDATE SET slug = EXCLUDED.slug RETURNING id INTO sid;
    UPDATE users    SET school_id = sid WHERE school_id IS NULL AND role IN ('admin','teacher');
    UPDATE classes  SET school_id = sid WHERE school_id IS NULL;
    UPDATE students SET school_id = sid WHERE school_id IS NULL;
    UPDATE staff    SET school_id = sid WHERE school_id IS NULL;
  END IF;
END $$;

ALTER TABLE classes  ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE students ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE staff    ALTER COLUMN school_id SET NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_school_role_check CHECK (
  (role = 'super_admin' AND school_id IS NULL) OR
  (role IN ('admin','teacher','accountant','parent','student') AND school_id IS NOT NULL));

CREATE UNIQUE INDEX IF NOT EXISTS users_uname_uq    ON users (COALESCE(school_id, 0), lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS classes_uq        ON classes (school_id, name, section);
CREATE UNIQUE INDEX IF NOT EXISTS students_adm_uq   ON students (school_id, admission_no);
CREATE INDEX IF NOT EXISTS students_class_idx       ON students (class_id);
CREATE INDEX IF NOT EXISTS students_school_idx      ON students (school_id) WHERE active;

-- ===== Fees & accounts =====
-- Ledger model: balance = sum(charges) - sum(non-voided payments). Charges may be negative (concession).
ALTER TABLE schools ADD COLUMN IF NOT EXISTS next_receipt INT NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS fee_heads (
  id        SERIAL PRIMARY KEY,
  school_id INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name      TEXT NOT NULL,
  active    BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (school_id, name)
);
CREATE TABLE IF NOT EXISTS fee_structure (
  school_id INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  class_id  INT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  head_id   INT NOT NULL REFERENCES fee_heads(id) ON DELETE CASCADE,
  amount    NUMERIC(10,2) NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (class_id, head_id)
);
CREATE TABLE IF NOT EXISTS fee_charges (
  id         SERIAL PRIMARY KEY,
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  head_id    INT REFERENCES fee_heads(id) ON DELETE SET NULL,
  label      TEXT NOT NULL,              -- e.g. 'Tuition Fee - 2026-04'
  period     TEXT,                       -- e.g. '2026-04' (NULL for manual charges)
  amount     NUMERIC(10,2) NOT NULL CHECK (amount <> 0),
  due_date   DATE,
  created_by INT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- generating the same head+period twice must not double-charge
CREATE UNIQUE INDEX IF NOT EXISTS fee_charges_once ON fee_charges (student_id, head_id, period) WHERE head_id IS NOT NULL AND period IS NOT NULL;
CREATE INDEX IF NOT EXISTS fee_charges_student ON fee_charges (student_id);

CREATE TABLE IF NOT EXISTS fee_payments (
  id          SERIAL PRIMARY KEY,
  school_id   INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  student_id  INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  receipt_no  INT NOT NULL,
  amount      NUMERIC(10,2) NOT NULL CHECK (amount > 0),
  mode        TEXT NOT NULL CHECK (mode IN ('cash','upi','cheque','bank','online')),
  paid_on     DATE NOT NULL,
  note        TEXT,
  received_by INT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  voided_at   TIMESTAMPTZ,
  void_reason TEXT,
  UNIQUE (school_id, receipt_no)
);
CREATE INDEX IF NOT EXISTS fee_payments_student ON fee_payments (student_id);
CREATE INDEX IF NOT EXISTS fee_payments_date ON fee_payments (school_id, paid_on);

-- ===== Exams & results =====
-- Default grade scale: [minimum percentage, grade], highest first. Editable per school.
ALTER TABLE schools ADD COLUMN IF NOT EXISTS grade_scale JSONB NOT NULL
  DEFAULT '[[90,"A1"],[80,"A2"],[70,"B1"],[60,"B2"],[50,"C1"],[40,"C2"],[33,"D"],[0,"E"]]';

CREATE TABLE IF NOT EXISTS exams (
  id         SERIAL PRIMARY KEY,
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  published  BOOLEAN NOT NULL DEFAULT FALSE,   -- published = marks are locked
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (school_id, name)
);
CREATE TABLE IF NOT EXISTS exam_subjects (
  id         SERIAL PRIMARY KEY,
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  exam_id    INT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  class_id   INT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  subject    TEXT NOT NULL,
  max_marks  INT NOT NULL CHECK (max_marks > 0),
  pass_marks INT NOT NULL CHECK (pass_marks >= 0),
  CHECK (pass_marks <= max_marks),
  UNIQUE (exam_id, class_id, subject)
);
CREATE TABLE IF NOT EXISTS marks (
  exam_subject_id INT NOT NULL REFERENCES exam_subjects(id) ON DELETE CASCADE,
  student_id      INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  marks           NUMERIC(6,2) CHECK (marks >= 0),
  absent          BOOLEAN NOT NULL DEFAULT FALSE,
  entered_by      INT REFERENCES users(id),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (exam_subject_id, student_id),
  CHECK ((absent AND marks IS NULL) OR (NOT absent AND marks IS NOT NULL))
);

-- Deleting a school (or user) must never be blocked by "who did it" columns: they become NULL instead.
DO $$
DECLARE t TEXT[];
BEGIN
  FOREACH t SLICE 1 IN ARRAY ARRAY[
    ['attendance','marked_by'], ['staff_attendance','marked_by'], ['alert_log','sent_by'],
    ['fee_charges','created_by'], ['fee_payments','received_by'], ['marks','entered_by']]
  LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I', t[1], t[1] || '_' || t[2] || '_fkey');
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES users(id) ON DELETE SET NULL', t[1], t[1] || '_' || t[2] || '_fkey', t[2]);
  END LOOP;
END $$;

-- ===== Parent portal & notices =====
-- A parent login (users.role='parent') sees only the students linked here.
CREATE TABLE IF NOT EXISTS parent_students (
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, student_id)
);
CREATE INDEX IF NOT EXISTS parent_students_student ON parent_students (student_id);

CREATE TABLE IF NOT EXISTS notices (
  id         SERIAL PRIMARY KEY,
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  class_id   INT REFERENCES classes(id) ON DELETE CASCADE,   -- NULL = whole school
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notices_school ON notices (school_id, created_at DESC);

-- ===== Platform billing (manual: the owner records what a school paid; Razorpay can feed this table later) =====
CREATE TABLE IF NOT EXISTS school_payments (
  id         SERIAL PRIMARY KEY,
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  amount     NUMERIC(10,2) NOT NULL CHECK (amount > 0),
  months     INT NOT NULL CHECK (months BETWEEN 1 AND 60),
  plan_id    TEXT NOT NULL REFERENCES plans(id),
  paid_on    DATE NOT NULL,
  note       TEXT,
  valid_from TIMESTAMPTZ NOT NULL,
  valid_to   TIMESTAMPTZ NOT NULL,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS school_payments_school ON school_payments (school_id, paid_on DESC);

-- Online payment (Razorpay): an order is created before Checkout; the paid order feeds school_payments exactly once
ALTER TABLE school_payments ADD COLUMN IF NOT EXISTS razorpay_payment_id TEXT UNIQUE;
CREATE TABLE IF NOT EXISTS razorpay_orders (
  order_id     TEXT PRIMARY KEY,
  school_id    INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  months       INT NOT NULL CHECK (months BETWEEN 1 AND 24),
  plan_id      TEXT NOT NULL REFERENCES plans(id),
  amount_paise INT NOT NULL CHECK (amount_paise > 0),
  status       TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created','paid')),
  payment_id   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============ Row-level security (Phase 5) ============
-- The server sets app.school_id for the whole transaction of every school request (src/db.js).
-- With no setting every policy is NULL, so a missing context sees nothing (fails closed).
-- The owner/admin role bypasses RLS (login, signup, platform routes, migrations); the restricted
-- APP_DATABASE_URL role is subject to it. Child tables without school_id follow their parent row,
-- which is itself filtered by the same policy.
CREATE OR REPLACE FUNCTION app_school() RETURNS int LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('app.school_id', true), '')::int $$;

DO $$
DECLARE r TEXT[];
BEGIN
  FOREACH r SLICE 1 IN ARRAY ARRAY[
    ['users','school_id = app_school()'], ['classes','school_id = app_school()'], ['students','school_id = app_school()'],
    ['staff','school_id = app_school()'], ['fee_heads','school_id = app_school()'], ['fee_structure','school_id = app_school()'],
    ['fee_charges','school_id = app_school()'], ['fee_payments','school_id = app_school()'], ['exams','school_id = app_school()'],
    ['exam_subjects','school_id = app_school()'], ['notices','school_id = app_school()'], ['school_payments','school_id = app_school()'],
    ['razorpay_orders','school_id = app_school()'], ['audit_log','school_id = app_school()'], ['schools','id = app_school()'],
    ['teacher_classes','EXISTS (SELECT 1 FROM classes p WHERE p.id = teacher_classes.class_id)'],
    ['attendance','EXISTS (SELECT 1 FROM students p WHERE p.id = attendance.student_id)'],
    ['alert_log','EXISTS (SELECT 1 FROM students p WHERE p.id = alert_log.student_id)'],
    ['parent_students','EXISTS (SELECT 1 FROM students p WHERE p.id = parent_students.student_id)'],
    ['staff_attendance','EXISTS (SELECT 1 FROM staff p WHERE p.id = staff_attendance.staff_id)'],
    ['marks','EXISTS (SELECT 1 FROM exam_subjects p WHERE p.id = marks.exam_subject_id)']]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r[1]);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', r[1]);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (%s) WITH CHECK (%s)', r[1], r[2], r[2]);
  END LOOP;
END $$;

-- Per-school branding (Phase 5): logo is a small data URL (png/jpeg/webp, validated and size-limited by the API)
ALTER TABLE schools ADD COLUMN IF NOT EXISTS logo        TEXT;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS brand_color TEXT;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS address     TEXT;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS phone       TEXT;

-- Password reset by email (Phase 5). Only a hash of the emailed token is stored; a used or expired row is useless.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email         TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS pw_changed_at TIMESTAMPTZ; -- sessions issued before this are rejected
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE password_resets ENABLE ROW LEVEL SECURITY; -- no policy on purpose: the restricted school role sees nothing, only the owner connection (login/reset routes) can use it

-- Error monitoring (Phase 5): one row per distinct error, with a counter. Only the platform owner reads it.
CREATE TABLE IF NOT EXISTS error_log (
  id          SERIAL PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE,
  source      TEXT NOT NULL CHECK (source IN ('server','client','process')),
  message     TEXT NOT NULL,
  stack       TEXT,
  path        TEXT,
  user_id     INT,
  school_id   INT,
  count       INT NOT NULL DEFAULT 1,
  first_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
ALTER TABLE error_log ENABLE ROW LEVEL SECURITY; -- no policy on purpose: school requests cannot read it, only the owner connection can

-- Off-site backup status (Phase 5): one row, updated by `npm run backup` after a verified upload, so a silently stopped schedule is visible
CREATE TABLE IF NOT EXISTS backup_status (
  id         INT PRIMARY KEY CHECK (id = 1),
  last_ok_at TIMESTAMPTZ NOT NULL,
  size_bytes BIGINT NOT NULL,
  location   TEXT NOT NULL
);
ALTER TABLE backup_status ENABLE ROW LEVEL SECURITY; -- no policy on purpose: only the owner connection reads or writes it

-- ===== Private teacher-parent-student chat (end-to-end encrypted) =====
-- The server only ever stores ciphertext and wrapped keys; it cannot read a message. See DEPLOY.md / chat.js header.
-- A student login (users.role='student') is linked to exactly one students row.
ALTER TABLE users ADD COLUMN IF NOT EXISTS student_id INT REFERENCES students(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS users_student_uq ON users (student_id) WHERE student_id IS NOT NULL;
-- Per-user chat identity: RSA public key, and the matching private key encrypted in the browser with a chat passphrase
-- (the server never sees the passphrase or the plain private key). All base64.
ALTER TABLE users ADD COLUMN IF NOT EXISTS chat_pub          TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS chat_priv_wrapped TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS chat_salt         TEXT;

-- One thread per (teacher, student): exactly teacher + one parent + the student.
CREATE TABLE IF NOT EXISTS chat_threads (
  id              SERIAL PRIMARY KEY,
  school_id       INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  student_id      INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  teacher_id      INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id       INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  student_user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, student_id)
);
-- The thread's AES key, encrypted (RSA-OAEP) to each member's public key. NULL = member must be re-shared the key.
CREATE TABLE IF NOT EXISTS chat_members (
  thread_id   INT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  user_id     INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  school_id   INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  wrapped_key TEXT,
  PRIMARY KEY (thread_id, user_id)
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id         BIGSERIAL PRIMARY KEY,
  thread_id  INT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  sender_id  INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  iv         TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_messages_thread ON chat_messages (thread_id, id);
-- Attachments: the browser encrypts the file (AES-GCM, thread key) before upload; this is ciphertext only. Name/type/size travel inside the encrypted message.
CREATE TABLE IF NOT EXISTS chat_files (
  id         BIGSERIAL PRIMARY KEY,
  thread_id  INT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  sender_id  INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data       BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_files_thread ON chat_files (thread_id);
CREATE INDEX IF NOT EXISTS chat_threads_student ON chat_threads (student_id);
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['chat_threads','chat_members','chat_messages','chat_files']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_school()) WITH CHECK (school_id = app_school())', t);
  END LOOP;
END $$;

-- ===== Progress card (skills scored 0-10) =====
-- 'school' skills are rated by the teacher, 'home' skills by the parent (a different list). Default skills are
-- added per school on first use by routes/progress.js. Skills are deactivated, never deleted, so old cards keep their names.
CREATE TABLE IF NOT EXISTS progress_skills (
  id         SERIAL PRIMARY KEY,
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  category   TEXT NOT NULL CHECK (category IN ('school','home')),
  sort_order INT NOT NULL DEFAULT 0,
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (school_id, category, name)
);
CREATE TABLE IF NOT EXISTS progress_ratings (
  id         SERIAL PRIMARY KEY,
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  skill_id   INT NOT NULL REFERENCES progress_skills(id) ON DELETE CASCADE,
  term       TEXT NOT NULL CHECK (length(term) BETWEEN 1 AND 40), -- period label, e.g. 'Term 1' or 'PTM Aug 2026'
  score      INT NOT NULL CHECK (score BETWEEN 0 AND 10),
  notes      TEXT,
  rated_by   INT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, skill_id, term)
);
CREATE INDEX IF NOT EXISTS progress_ratings_student ON progress_ratings (student_id, term);
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['progress_skills','progress_ratings']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_school()) WITH CHECK (school_id = app_school())', t);
  END LOOP;
END $$;

-- Assessment type of a teacher's rating set: FA = Formative, SA = Summative. Only the teacher sets it (routes/progress.js); home ratings leave it NULL.
ALTER TABLE progress_ratings ADD COLUMN IF NOT EXISTS assessment_type TEXT CHECK (assessment_type IN ('FA','SA'));

-- ===== Phase 2-5 Extensions: OTP login, exam split/remarks, parent online fees, and school operations modules =====
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT;
CREATE INDEX IF NOT EXISTS users_phone_idx ON users (school_id, phone) WHERE phone IS NOT NULL;

CREATE TABLE IF NOT EXISTS otp_codes (
  id         SERIAL PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  TEXT NOT NULL,
  attempts   INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE otp_codes ENABLE ROW LEVEL SECURITY; -- owner connection only, like password_resets

-- Exams: optional theory/internal split + remarks & co-scholastic grades
ALTER TABLE exam_subjects ADD COLUMN IF NOT EXISTS theory_max INT;
ALTER TABLE exam_subjects ADD COLUMN IF NOT EXISTS internal_max INT;
ALTER TABLE marks ADD COLUMN IF NOT EXISTS theory_marks NUMERIC(6,2);
ALTER TABLE marks ADD COLUMN IF NOT EXISTS internal_marks NUMERIC(6,2);

CREATE TABLE IF NOT EXISTS exam_student_notes (
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  exam_id    INT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  remark     TEXT,
  co_grades  JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by INT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (exam_id, student_id)
);

-- Parent online fee payments + school subscription recurring id
ALTER TABLE schools ADD COLUMN IF NOT EXISTS razorpay_subscription_id TEXT;
CREATE TABLE IF NOT EXISTS fee_razorpay_orders (
  order_id       TEXT PRIMARY KEY,
  school_id      INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  student_id     INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  user_id        INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount_paise   INT NOT NULL CHECK (amount_paise > 0),
  status         TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created','paid')),
  payment_id     TEXT,
  fee_payment_id INT REFERENCES fee_payments(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Admissions (enquiry -> applied -> admitted -> student row)
CREATE TABLE IF NOT EXISTS admissions (
  id             SERIAL PRIMARY KEY,
  school_id      INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  applicant_name TEXT NOT NULL,
  class_id       INT REFERENCES classes(id) ON DELETE SET NULL,
  guardian_name  TEXT,
  guardian_phone TEXT,
  previous_school TEXT,
  notes          TEXT,
  status         TEXT NOT NULL DEFAULT 'enquiry' CHECK (status IN ('enquiry','applied','admitted','rejected')),
  student_id     INT REFERENCES students(id) ON DELETE SET NULL,
  created_by     INT REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Weekly class timetable
CREATE TABLE IF NOT EXISTS timetable_slots (
  id           SERIAL PRIMARY KEY,
  school_id    INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  class_id     INT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  day_of_week  INT NOT NULL CHECK (day_of_week BETWEEN 1 AND 6), -- 1=Mon .. 6=Sat
  period_no    INT NOT NULL CHECK (period_no BETWEEN 1 AND 12),
  start_time   TEXT,
  end_time     TEXT,
  subject      TEXT NOT NULL,
  teacher_id   INT REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (class_id, day_of_week, period_no)
);

-- Library catalog & issue/return register
CREATE TABLE IF NOT EXISTS library_books (
  id        SERIAL PRIMARY KEY,
  school_id INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  title     TEXT NOT NULL,
  author    TEXT,
  isbn      TEXT,
  copies    INT NOT NULL DEFAULT 1 CHECK (copies >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS library_issues (
  id          SERIAL PRIMARY KEY,
  school_id   INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  book_id     INT NOT NULL REFERENCES library_books(id) ON DELETE CASCADE,
  student_id  INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  issued_on   DATE NOT NULL,
  due_on      DATE NOT NULL,
  returned_on DATE,
  issued_by   INT REFERENCES users(id) ON DELETE SET NULL
);

-- Transport routes & student assignment
CREATE TABLE IF NOT EXISTS transport_routes (
  id          SERIAL PRIMARY KEY,
  school_id   INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  vehicle_no  TEXT,
  driver_name TEXT,
  driver_phone TEXT,
  stops       TEXT,
  monthly_fee NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (monthly_fee >= 0),
  UNIQUE (school_id, name)
);
CREATE TABLE IF NOT EXISTS student_transport (
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  route_id   INT NOT NULL REFERENCES transport_routes(id) ON DELETE CASCADE,
  stop_name  TEXT,
  PRIMARY KEY (student_id)
);

-- Staff HR & Payroll
CREATE TABLE IF NOT EXISTS staff_salaries (
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  staff_id   INT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  basic      NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (basic >= 0),
  allowances NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (allowances >= 0),
  deductions NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (deductions >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (staff_id)
);
CREATE TABLE IF NOT EXISTS staff_payslips (
  id         SERIAL PRIMARY KEY,
  school_id  INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  staff_id   INT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  month      TEXT NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  basic      NUMERIC(10,2) NOT NULL,
  allowances NUMERIC(10,2) NOT NULL,
  deductions NUMERIC(10,2) NOT NULL,
  net_pay    NUMERIC(10,2) NOT NULL,
  paid_on    DATE,
  note       TEXT,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (staff_id, month)
);

-- Enable RLS on all new tenant tables
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'exam_student_notes','fee_razorpay_orders','admissions','timetable_slots',
    'library_books','library_issues','transport_routes','student_transport',
    'staff_salaries','staff_payslips'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_school()) WITH CHECK (school_id = app_school())', t);
  END LOOP;
END $$;
