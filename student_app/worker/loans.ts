import { ownerOnly } from "./admin-auth";
import type { Hono } from "hono";
import { student } from "./auth";
import { bad, clean, type Bindings } from "./lib";

type RosterIdentity = { class_name: string; name: string; student_number: number | null };
type BorrowedDevice = { device_id: string };

function rosterIdentity(db: D1Database, email: string) {
  return db.prepare(`WITH identity AS (
    SELECT r.id, r.class_name, r.name, (
      SELECT COUNT(*) FROM class_roster classmate WHERE classmate.class_name = r.class_name AND classmate.id <= r.id
    ) AS roster_position FROM class_roster r WHERE r.email = ?
  )
  SELECT i.class_name, i.name, COALESCE(n.student_number, CASE WHEN NOT EXISTS (
    SELECT 1 FROM class_roster_number used WHERE used.class_name = i.class_name AND used.student_number = i.roster_position
  ) THEN i.roster_position END) AS student_number
  FROM identity i LEFT JOIN class_roster_number n ON n.roster_id = i.id AND n.class_name = i.class_name`).bind(email);
}

type AdminLoan = {
  id: number;
  device_id: string;
  name: string;
  student_email: string;
  borrowed_at: string;
  return_requested_at: string | null;
  returned_at: string | null;
};

export function mountLoans(app: Hono<{ Bindings: Bindings }>) {
  app.get("/student/loans", async c => {
    const account = await student(c);
    if (!account) return bad(c, "학교 계정으로 로그인해 주세요", 401);
    const email = account.email.trim().toLowerCase();
    const [devices, loans, roster] = await c.env.DB.batch([
      c.env.DB.prepare(`SELECT d.id, d.name FROM device d WHERE d.enabled = 1
        AND EXISTS (SELECT 1 FROM class_roster WHERE email = ?)
        AND NOT EXISTS (SELECT 1 FROM loan WHERE device_id = d.id AND returned_at IS NULL) ORDER BY d.id`).bind(email),
      c.env.DB.prepare(`SELECT l.id, l.device_id, d.name, l.borrowed_at, l.return_requested_at, l.returned_at
        FROM loan l JOIN device d ON d.id = l.device_id WHERE l.student_subject = ?
        ORDER BY l.id DESC LIMIT 50`).bind(account.subject),
      rosterIdentity(c.env.DB, email),
    ]);
    return c.json({ eligible: roster.results.length === 1, identity: roster.results[0] ?? null, devices: devices.results, loans: loans.results });
  });

  app.post("/student/loans", async c => {
    if (c.req.header("x-schoolpass-request") !== "1") return bad(c, "요청을 확인해 주세요", 403);
    const account = await student(c);
    if (!account) return bad(c, "학교 계정으로 로그인해 주세요", 401);
    const body = await c.req.json().catch(() => null);
    const id = clean(body?.deviceId, 40);
    if (!id) return bad(c, "노트북을 선택해 주세요");
    const email = account.email.trim().toLowerCase();
    const [borrowed, roster] = await c.env.DB.batch<RosterIdentity | BorrowedDevice>([
      c.env.DB.prepare(`INSERT OR IGNORE INTO loan (device_id, student_subject, student_email)
        SELECT id, ?, ? FROM device WHERE id = ? AND enabled = 1
        AND EXISTS (SELECT 1 FROM class_roster WHERE email = ?)
        RETURNING device_id`).bind(account.subject, account.email, id, email),
      rosterIdentity(c.env.DB, email),
    ]);
    const identity = roster.results[0];
    if (!identity || !("name" in identity)) return bad(c, "학급 명단에 등록된 학교 계정만 대여할 수 있어요", 403);
    const loan = borrowed.results[0];
    if (!loan || !("device_id" in loan)) return bad(c, "이미 대여 중인 노트북이 있거나 선택한 기기를 대여할 수 없어요", 409);
    return c.json({ identity, deviceId: loan.device_id }, 201);
  });

  app.post("/student/loans/:id/return", async c => {
    if (c.req.header("x-schoolpass-request") !== "1") return bad(c, "요청을 확인해 주세요", 403);
    const account = await student(c);
    if (!account) return bad(c, "학교 계정으로 로그인해 주세요", 401);
    const result = await c.env.DB.prepare(`UPDATE loan SET return_requested_at = COALESCE(return_requested_at, strftime('%Y-%m-%dT%H:%M:%SZ','now'))
      WHERE id = ? AND student_subject = ? AND returned_at IS NULL`)
      .bind(c.req.param("id"), account.subject).run();
    if (!result.meta.changes) return bad(c, "진행 중인 대여를 찾을 수 없어요", 404);
    return c.json({ ok: true });
  });

  app.get("/admin/devices", ownerOnly, async c => {
    const { results } = await c.env.DB.prepare(`SELECT d.*, EXISTS (
      SELECT 1 FROM loan WHERE device_id = d.id AND returned_at IS NULL
    ) AS borrowed FROM device d ORDER BY id`).all();
    return c.json({ devices: results });
  });

  app.post("/admin/devices", ownerOnly, async c => {
    const body = await c.req.json().catch(() => null);
    const id = clean(body?.id, 40).toUpperCase();
    const name = clean(body?.name, 80);
    if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(id) || !name) return bad(c, "기기 번호는 영문·숫자·하이픈·밑줄로 입력하고, 기기 이름도 적어 주세요");
    const result = await c.env.DB.prepare("INSERT OR IGNORE INTO device (id, name) VALUES (?, ?)").bind(id, name).run();
    if (!result.meta.changes) return bad(c, "이미 등록된 기기 번호예요", 409);
    return c.json({ ok: true }, 201);
  });

  app.patch("/admin/devices/:id", ownerOnly, async c => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.enabled !== "boolean") return bad(c, "대여 허용 상태를 선택해 주세요");
    const result = await c.env.DB.prepare("UPDATE device SET enabled = ? WHERE id = ?")
      .bind(Number(body.enabled), c.req.param("id")).run();
    if (!result.meta.changes) return bad(c, "등록된 기기를 찾을 수 없어요", 404);
    return c.json({ ok: true });
  });

  app.get("/admin/loans", ownerOnly, async c => {
    const before = c.req.query("before");
    if (before !== undefined && (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before)))) {
      return bad(c, "대여 기록 페이지 번호를 확인해 주세요");
    }
    const pageSize = 200;
    const cursor = before ? Number(before) : null;
    const { results } = await c.env.DB.prepare(`SELECT l.id, l.device_id, d.name, l.student_email, l.borrowed_at,
      l.return_requested_at, l.returned_at FROM loan l JOIN device d ON d.id = l.device_id
      WHERE l.id < COALESCE(?, (SELECT COALESCE(MAX(id), 0) + 1 FROM loan))
      ORDER BY l.id DESC LIMIT ?`).bind(cursor, pageSize + 1).all<AdminLoan>();
    const rows = results.slice(0, pageSize).map(r => ({
      ...r, status: r.returned_at ? "returned" : r.return_requested_at ? "requested" : "active",
    }));
    const nextBefore = results.length > pageSize ? rows[rows.length - 1].id : null;
    return c.json({ rows, nextBefore });
  });

  app.patch("/admin/loans/:id", ownerOnly, async c => {
    const body = await c.req.json().catch(() => null);
    if (body?.status !== "returned") return bad(c, "반납 완료 상태를 선택해 주세요");
    const row = await c.env.DB.prepare(`UPDATE loan SET returned_at = COALESCE(returned_at, strftime('%Y-%m-%dT%H:%M:%SZ','now'))
      WHERE id = ? RETURNING *`).bind(c.req.param("id")).first();
    if (!row) return bad(c, "대여 기록을 찾을 수 없어요", 404);
    const device = await c.env.DB.prepare("SELECT name FROM device WHERE id = ?").bind(row.device_id).first();
    return c.json({ row: { ...row, name: device?.name, status: "returned" } });
  });
}
