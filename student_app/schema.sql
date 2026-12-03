-- 배포 때 BAZE 가 이 파일을 D1 에 적용한다. 바꿀 때는 기존 표를 지우지 말고 더하기만 한다.
CREATE TABLE IF NOT EXISTS rate_limit (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);

-- 소유자가 /admin 에서 바꾸는 값(src/content.ts 의 settings). value 는 JSON. 없으면 content.ts 의 기본값.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT
);

-- _base 의 /admin 견본이 쓰는 문의 표. 새 템플릿은 자기 표로 바꾸거나 지운다(아직 배포 전일 때만).
CREATE TABLE IF NOT EXISTS inquiry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  contact TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  assignee TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS device (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))
);
CREATE TABLE IF NOT EXISTS student_session (
  token_hash TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS loan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL REFERENCES device(id),
  student_subject TEXT NOT NULL,
  student_email TEXT NOT NULL,
  borrowed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  return_requested_at TEXT,
  returned_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS loan_active_device ON loan(device_id) WHERE returned_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS loan_active_student ON loan(student_subject) WHERE returned_at IS NULL;
CREATE INDEX IF NOT EXISTS loan_student_history ON loan(student_subject, id DESC);

CREATE TABLE IF NOT EXISTS admin_session (
  token_hash TEXT PRIMARY KEY,
  credential_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_account (
  email TEXT PRIMARY KEY,
  google_subject TEXT UNIQUE,
  activated_at INTEGER,
  revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS admin_bootstrap_closed (
  id INTEGER PRIMARY KEY CHECK (id = 1)
);

CREATE TABLE IF NOT EXISTS admin_google_session (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES admin_account(email),
  google_subject TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_google_session_email ON admin_google_session(email);

CREATE TABLE IF NOT EXISTS class_roster (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_name TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT UNIQUE
);

CREATE INDEX IF NOT EXISTS class_roster_order ON class_roster(class_name, id);

CREATE TABLE IF NOT EXISTS class_roster_number (
  roster_id INTEGER PRIMARY KEY REFERENCES class_roster(id),
  class_name TEXT NOT NULL,
  student_number INTEGER NOT NULL CHECK (student_number BETWEEN 1 AND 99),
  UNIQUE (class_name, student_number)
);
