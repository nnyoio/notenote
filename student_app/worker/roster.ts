import type { Hono, MiddlewareHandler } from "hono";
import { bad, type Bindings } from "./lib";

type Env = { Bindings: Bindings };

function rosterEmail(value: unknown, school: string | undefined) {
  if (typeof value !== "string") return undefined;
  const email = value.trim().toLowerCase();
  if (!email) return null;
  return email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(email) && email.split("@")[1] === school?.trim().toLowerCase()
    ? email : undefined;
}

export function mountRoster(app: Hono<Env>, ownerOnly: MiddlewareHandler<Env>) {
  app.get("/admin/roster", ownerOnly, async c => {
    const { results } = await c.env.DB.prepare(
      `SELECT r.id, r.class_name, r.name, r.email, n.student_number FROM class_roster r
       LEFT JOIN class_roster_number n ON n.roster_id = r.id AND n.class_name = r.class_name ORDER BY r.class_name, r.id`,
    ).all();
    return c.json({ students: results });
  });

  app.post("/admin/roster", ownerOnly, async c => {
    const body = await c.req.json().catch(() => null);
    const className = typeof body?.className === "string" ? body.className.trim() : "";
    const rows: unknown[] = Array.isArray(body?.rows) ? body.rows : [];
    if (!className || className.length > 40 || !rows.length || rows.length > 50) return bad(c, "학급과 1~50명의 학생을 입력해 주세요");
    const inserts = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const entry = row as { name?: unknown; email?: unknown } | null;
      const name = typeof entry?.name === "string" ? entry.name.trim() : "";
      const email = rosterEmail(entry?.email ?? "", c.env.SCHOOL_DOMAIN);
      if (!name || name.length > 60 || email === undefined) return bad(c, "학생 이름과 교육청 학교 이메일을 확인해 주세요");
      if (email && seen.has(email)) return bad(c, "명단에 같은 학교 이메일이 두 번 있어요", 409);
      if (email) seen.add(email);
      inserts.push(c.env.DB.prepare("INSERT INTO class_roster (class_name, name, email) VALUES (?, ?, ?)").bind(className, name, email));
    }
    try {
      await c.env.DB.batch(inserts);
    } catch (error) {
      if (String(error).includes("UNIQUE constraint failed: class_roster.email")) return bad(c, "이미 다른 학생에게 연결된 이메일이 있어요", 409);
      throw error;
    }
    return c.json({ saved: inserts.length }, 201);
  });

  app.patch("/admin/roster/:id", ownerOnly, async c => {
    const body = await c.req.json().catch(() => null);
    const email = rosterEmail(body?.email, c.env.SCHOOL_DOMAIN);
    if (email === undefined) return bad(c, "교육청 학교 이메일을 확인해 주세요");
    try {
      const result = await c.env.DB.prepare("UPDATE class_roster SET email = ? WHERE id = ?").bind(email, c.req.param("id")).run();
      if (!result.meta.changes) return bad(c, "등록된 학생을 찾을 수 없어요", 404);
    } catch (error) {
      if (String(error).includes("UNIQUE constraint failed: class_roster.email")) return bad(c, "이미 다른 학생에게 연결된 이메일이에요", 409);
      throw error;
    }
    return c.json({ ok: true });
  });
}
