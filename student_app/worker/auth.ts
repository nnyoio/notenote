import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Context, Hono } from "hono";
import { activateGoogleAdmin } from "./admin-accounts";
import { bad, sameToken, sha256, type Bindings } from "./lib";

type Env = { Bindings: Bindings };
type Student = { subject: string; email: string };
const sessionCookie = "schoolpass_session";
const stateCookie = "schoolpass_oauth";
const adminFlowCookie = "schoolpass_oauth_admin";
const verifierCookie = "schoolpass_oauth_verifier";

export function config(env: Bindings) {
  if (!env.APP_ORIGIN || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.SCHOOL_DOMAIN) return null;
  const origin = URL.parse(env.APP_ORIGIN);
  if (!origin || origin.href !== origin.origin + "/") return null;
  if (origin.protocol !== "https:" && origin.origin !== "http://localhost:5173") return null;
  return {
    secure: origin.protocol === "https:",
    redirect: origin.origin + "/api/auth/google/callback",
    id: env.GOOGLE_CLIENT_ID,
    secret: env.GOOGLE_CLIENT_SECRET,
    domain: env.SCHOOL_DOMAIN.trim().toLowerCase(),
  };
}

function cookieOptions(secure: boolean, maxAge: number) {
  return { path: "/api", httpOnly: true, sameSite: "Lax" as const, secure, maxAge };
}

async function startSession(c: Context<Env>, account: Student, secure: boolean, lifetime: number) {
  const token = crypto.randomUUID();
  const previous = getCookie(c, sessionCookie);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM student_session WHERE expires_at <= unixepoch() OR token_hash = ?")
      .bind(previous ? await sha256(previous) : ""),
    c.env.DB.prepare("INSERT INTO student_session (token_hash, subject, email, expires_at) VALUES (?, ?, ?, unixepoch() + ?)")
      .bind(await sha256(token), account.subject, account.email, lifetime),
  ]);
  setCookie(c, sessionCookie, token, cookieOptions(secure, lifetime));
}

export async function student(c: Context<Env>) {
  const token = getCookie(c, sessionCookie);
  if (!token) return null;
  return c.env.DB.prepare("SELECT subject, email FROM student_session WHERE token_hash = ? AND expires_at > unixepoch()")
    .bind(await sha256(token)).first<Student>();
}

async function endGoogleSession(c: Context<Env>) {
  const token = getCookie(c, sessionCookie);
  if (token) await c.env.DB.prepare("DELETE FROM student_session WHERE token_hash = ?").bind(await sha256(token)).run();
  deleteCookie(c, sessionCookie, cookieOptions(config(c.env)?.secure ?? true, 0));
}

export function mountAuth(app: Hono<Env>) {
  app.get("/auth/session", async c => {
    const account = await student(c);
    return c.json({ student: account ? { email: account.email } : null, googleEnabled: Boolean(config(c.env)) });
  });

  app.get("/auth/google", async c => {
    const toAdmin = c.req.query("for") === "admin";
    const setup = config(c.env);
    if (!setup) return c.redirect((toAdmin ? "/admin" : "/") + "?login=unavailable");
    const state = crypto.randomUUID();
    const verifier = crypto.randomUUID() + crypto.randomUUID();
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(hash))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    setCookie(c, verifierCookie, verifier, cookieOptions(setup.secure, 600));
    setCookie(c, stateCookie, state, cookieOptions(setup.secure, 600));
    if (toAdmin) setCookie(c, adminFlowCookie, state, cookieOptions(setup.secure, 600));
    const params = new URLSearchParams({
      client_id: setup.id,
      redirect_uri: setup.redirect,
      response_type: "code",
      scope: "openid email",
      state,
      nonce: state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      hd: setup.domain,
      prompt: "select_account",
    });
    return c.redirect("https://accounts.google.com/o/oauth2/v2/auth?" + params.toString());
  });

  app.get("/auth/google/callback", async c => {
    const setup = config(c.env);
    if (!setup) return c.redirect("/?login=unavailable");
    const state = getCookie(c, stateCookie);
    const verifier = getCookie(c, verifierCookie);
    const toAdmin = Boolean(state && getCookie(c, adminFlowCookie) === state);
    const destination = toAdmin ? "/admin" : "/";
    deleteCookie(c, adminFlowCookie, cookieOptions(setup.secure, 0));
    deleteCookie(c, verifierCookie, cookieOptions(setup.secure, 0));
    deleteCookie(c, stateCookie, cookieOptions(setup.secure, 0));
    const code = c.req.query("code");
    if (!state || !verifier || !code || !sameToken(c.req.query("state") ?? "", state)) return c.redirect(destination + "?login=failed");
    try {
      const response = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        body: new URLSearchParams({
          code,
          code_verifier: verifier,
          client_id: setup.id,
          client_secret: setup.secret,
          redirect_uri: setup.redirect,
          grant_type: "authorization_code",
        }),
        redirect: "manual",
      });
      if (!response.ok) return c.redirect(destination + "?login=failed");
      const { id_token } = await response.json<{ id_token?: string }>();
      if (!id_token) return c.redirect(destination + "?login=failed");
      // This ID token comes directly from Google's token endpoint over HTTPS.
      const payload = id_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(payload), char => char.charCodeAt(0)))) as {
        iss?: string; aud?: string; exp?: number; nonce?: string;
        hd?: string; email_verified?: boolean; email?: string; sub?: string;
      };
      if ((claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") ||
        claims.aud !== setup.id || !claims.exp || claims.exp <= Date.now() / 1000 ||
        claims.nonce !== state || !claims.sub || !claims.email || claims.email_verified !== true) {
        return c.redirect(destination + "?login=failed");
      }
      if (!setup.domain || claims.hd?.toLowerCase() !== setup.domain) return c.redirect(destination + "?login=school");
      const account = { subject: claims.sub, email: claims.email };
      if (toAdmin) {
        return c.redirect(await activateGoogleAdmin(c, account) ? destination : "/admin?login=denied");
      }
      await startSession(c, account, setup.secure, 8 * 3600);
      return c.redirect(destination);
    } catch {
      return c.redirect(destination + "?login=failed");
    }
  });

  app.post("/auth/logout", async c => {
    if (c.req.header("x-schoolpass-request") !== "1") return bad(c, "요청을 확인해 주세요", 403);
    await endGoogleSession(c);
    return c.json({ ok: true });
  });
}
