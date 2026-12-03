import type { Context, Hono, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { bad, sha256, type Bindings } from "./lib";

type Env = { Bindings: Bindings };
type Account = { subject: string; email: string };
const googleAdminCookie = "schoolpass_google_admin";
const lifetime = 4 * 3600;

export function adminCookieOptions(c: Context<Env>) {
  const url = new URL(c.req.url);
  const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  return { path: "/api/admin", httpOnly: true, secure: !local, sameSite: "Strict" as const };
}

export async function isBootstrapClosed(db: D1Database) {
  return Boolean(await db.prepare("SELECT 1 FROM admin_bootstrap_closed WHERE id = 1").first());
}

export async function isGoogleAdmin(c: Context<Env>) {
  const token = getCookie(c, googleAdminCookie);
  if (!token) return false;
  return Boolean(await c.env.DB.prepare(`SELECT 1 FROM admin_google_session s
    JOIN admin_account a ON a.email = s.email AND a.google_subject = s.google_subject
    WHERE s.token_hash = ? AND s.expires_at > unixepoch() AND a.revoked_at IS NULL`)
    .bind(await sha256(token)).first());
}

export async function endGoogleAdminSession(c: Context<Env>) {
  const token = getCookie(c, googleAdminCookie);
  if (token) await c.env.DB.prepare("DELETE FROM admin_google_session WHERE token_hash = ?").bind(await sha256(token)).run();
  deleteCookie(c, googleAdminCookie, adminCookieOptions(c));
}

export async function activateGoogleAdmin(c: Context<Env>, account: Account) {
  const email = account.email.trim().toLowerCase();
  const db = c.env.DB;
  const token = crypto.randomUUID() + crypto.randomUUID();
  const previous = getCookie(c, googleAdminCookie);
  const active = "SELECT 1 FROM admin_account WHERE email = ? AND google_subject = ? AND revoked_at IS NULL";
  const results = await db.batch([
    db.prepare(`UPDATE admin_account SET google_subject = ?, activated_at = unixepoch()
      WHERE email = ? AND revoked_at IS NULL AND google_subject IS NULL
      AND NOT EXISTS (SELECT 1 FROM admin_account WHERE google_subject = ?)`)
      .bind(account.subject, email, account.subject),
    db.prepare(`INSERT OR IGNORE INTO admin_bootstrap_closed (id) SELECT 1 WHERE EXISTS (${active})`)
      .bind(email, account.subject),
    db.prepare("DELETE FROM admin_session WHERE EXISTS (SELECT 1 FROM admin_bootstrap_closed WHERE id = 1)"),
    db.prepare("DELETE FROM admin_google_session WHERE expires_at <= unixepoch() OR token_hash = ?").bind(previous ? await sha256(previous) : ""),
    db.prepare(
      `INSERT INTO admin_google_session (token_hash, email, google_subject, expires_at)
       SELECT ?, ?, ?, unixepoch() + ? WHERE EXISTS (${active})`,
    ).bind(await sha256(token), email, account.subject, lifetime, email, account.subject),
  ]);
  if (!results[4].meta.changes) return false;
  setCookie(c, googleAdminCookie, token, { ...adminCookieOptions(c), maxAge: lifetime });
  return true;
}

export function mountAdminAccounts(app: Hono<Env>, ownerOnly: MiddlewareHandler<Env>) {
  app.get("/admin/accounts", ownerOnly, async c => {
    const [accounts, bootstrapClosed] = await Promise.all([
      c.env.DB.prepare(`SELECT email, activated_at IS NOT NULL AS activated, revoked_at IS NOT NULL AS revoked
        FROM admin_account ORDER BY revoked_at IS NOT NULL, email`).all(),
      isBootstrapClosed(c.env.DB),
    ]);
    return c.json({ accounts: accounts.results, bootstrapClosed });
  });

  app.post("/admin/accounts", ownerOnly, async c => {
    const body = await c.req.json().catch(() => null);
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const school = c.env.SCHOOL_DOMAIN?.trim().toLowerCase();
    if (!school || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email) || email.split("@")[1] !== school) {
      return bad(c, "등록할 선생님의 학교 Google 이메일 주소를 확인해 주세요");
    }
    const result = await c.env.DB.prepare(`INSERT INTO admin_account (email) VALUES (?)
      ON CONFLICT(email) DO UPDATE SET revoked_at = NULL WHERE revoked_at IS NOT NULL`).bind(email).run();
    if (!result.meta.changes) return bad(c, "이미 등록된 관리자 이메일이에요", 409);
    return c.json({ ok: true }, 201);
  });

  app.delete("/admin/accounts/:email", ownerOnly, async c => {
    const email = c.req.param("email").toLowerCase();
    const [result] = await c.env.DB.batch([c.env.DB.prepare(`UPDATE admin_account SET revoked_at = unixepoch()
      WHERE email = ? AND revoked_at IS NULL AND (google_subject IS NULL OR EXISTS (
        SELECT 1 FROM admin_account other WHERE other.email <> admin_account.email
          AND other.google_subject IS NOT NULL AND other.revoked_at IS NULL
      ))`).bind(email), c.env.DB.prepare(
      "DELETE FROM admin_google_session WHERE email = ? AND EXISTS (SELECT 1 FROM admin_account WHERE email = ? AND revoked_at IS NOT NULL)",
    ).bind(email, email)]);
    if (!result.meta.changes) return bad(c, "마지막 활성 관리자이거나 이미 회수된 계정이에요", 409);
    return c.json({ ok: true });
  });
}
