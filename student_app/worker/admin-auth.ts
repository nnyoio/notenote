import type { Context, Hono, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { verifyAdminPassword } from "./admin-password";
import { bad, sha256, type Bindings } from "./lib";

type Env = { Bindings: Bindings };
const cookieName = "schoolpass_admin";
const lifetime = 4 * 3600;

function cookieOptions(c: Context<Env>) {
  const url = new URL(c.req.url);
  const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  return { path: "/api/admin", httpOnly: true, secure: !local, sameSite: "Strict" as const };
}

export const ownerOnly: MiddlewareHandler<Env> = async (c, next) => {
  const session = getCookie(c, cookieName);
  const verifier = c.env.ADMIN_PASSWORD_HASH;
  if (!session || !verifier) return bad(c, "관리자 로그인이 필요해요", 401);
  if (!["GET", "HEAD"].includes(c.req.method) && c.req.header("x-schoolpass-request") !== "1") {
    return bad(c, "요청을 확인해 주세요", 403);
  }
  const valid = await c.env.DB.prepare("SELECT 1 FROM admin_session WHERE token_hash = ? AND credential_hash = ? AND expires_at > unixepoch()")
    .bind(await sha256(session), await sha256(verifier)).first();
  if (!valid) return bad(c, "관리자 로그인이 필요해요", 401);
  await next();
};

export function mountAdminAuth(app: Hono<Env>) {
  app.post("/admin/login", async c => {
    if (c.req.header("x-schoolpass-request") !== "1") return bad(c, "요청을 확인해 주세요", 403);
    const verifier = c.env.ADMIN_PASSWORD_HASH;
    if (!verifier) return bad(c, "관리자 로그인을 아직 설정하지 않았어요", 403);
    const body = await c.req.json().catch(() => null);
    const password = body?.password;
    if (typeof password !== "string" || !password || password.length > 256) return bad(c, "관리자 비밀번호를 확인해 주세요");

    const ipHash = await sha256(c.req.header("cf-connecting-ip") ?? "local");
    const key = "admin-login:" + ipHash;
    const attempt = await c.env.DB.prepare(`INSERT INTO rate_limit (key, count, window_start)
      VALUES (?, 1, unixepoch()) ON CONFLICT(key) DO UPDATE SET
      count = CASE WHEN unixepoch() - window_start >= 60 THEN 1 ELSE count + 1 END,
      window_start = CASE WHEN unixepoch() - window_start >= 60 THEN unixepoch() ELSE window_start END
      RETURNING count`).bind(key).first<{ count: number }>();
    if (!attempt || attempt.count > 8) return bad(c, "잠시 뒤에 다시 시도해 주세요", 429);
    if (!await verifyAdminPassword(password, verifier)) return bad(c, "관리자 비밀번호를 확인해 주세요", 401);

    const token = crypto.randomUUID() + crypto.randomUUID();
    const previous = getCookie(c, cookieName);
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM admin_session WHERE expires_at <= unixepoch() OR token_hash = ?")
        .bind(previous ? await sha256(previous) : ""),
      c.env.DB.prepare("INSERT INTO admin_session (token_hash, credential_hash, expires_at) VALUES (?, ?, unixepoch() + ?)")
        .bind(await sha256(token), await sha256(verifier), lifetime),
    ]);
    setCookie(c, cookieName, token, { ...cookieOptions(c), maxAge: lifetime });
    return c.json({ ok: true });
  });

  app.post("/admin/logout", async c => {
    if (c.req.header("x-schoolpass-request") !== "1") return bad(c, "요청을 확인해 주세요", 403);
    const token = getCookie(c, cookieName);
    if (token) await c.env.DB.prepare("DELETE FROM admin_session WHERE token_hash = ?").bind(await sha256(token)).run();
    deleteCookie(c, cookieName, cookieOptions(c));
    return c.json({ ok: true });
  });
}
