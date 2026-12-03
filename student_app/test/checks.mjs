import assert from "node:assert/strict";
import { createHash, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";

const result = await build({ entryPoints: ["worker/index.ts"], bundle: true, format: "esm", write: false });
let flow;
const adminPassword = "test-admin-password-only";
const salt = randomBytes(16);
const digest = pbkdf2Sync(adminPassword, salt, 100_000, 32, "sha256");
const verifier = ["pbkdf2-sha256", 100000, salt.toString("hex"), digest.toString("hex")].join("$");
const runtime = new Miniflare(convertV4MiniflareOptions({
  modules: true,
  script: result.outputFiles[0].text,
  compatibilityDate: "2025-10-01",
  d1Databases: ["DB"],
  bindings: {
    ADMIN_PASSWORD_HASH: verifier,
    APP_ORIGIN: "https://schoolpass.example.test",
    GOOGLE_CLIENT_ID: "test-google-client",
    GOOGLE_CLIENT_SECRET: "test-google-secret",
    SCHOOL_DOMAIN: "school.example.test",
  },
  outboundService: async request => {
    assert.equal(request.url, "https://oauth2.googleapis.com/token");
    const form = new URLSearchParams(await request.text());
    assert.equal(createHash("sha256").update(form.get("code_verifier")).digest("base64url"), flow.searchParams.get("code_challenge"));
    const claims = {
      iss: "https://accounts.google.com",
      aud: "test-google-client",
      exp: Math.floor(Date.now() / 1000) + 300,
      nonce: flow.searchParams.get("nonce"),
      hd: form.get("code") === "school" ? "school.example.test" : "other.example.test",
      sub: "google-student",
      email: "student@school.example.test",
      email_verified: true,
    };
    const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
    return Response.json({ id_token: "mock." + payload + ".mock" });
  },
}));

try {
  const db = await runtime.getD1Database("DB");
  const schema = await readFile("schema.sql", "utf8");
  const statements = schema.replace(/^--.*$/gm, "").split(";").map(s => s.trim()).filter(Boolean);
  await db.batch(statements.map(sql => db.prepare(sql)));
  const students = ["student-a", "student-b"];
  for (const subject of students) {
    const hash = createHash("sha256").update(subject).digest("hex");
    await db.prepare("INSERT INTO student_session VALUES (?, ?, ?, unixepoch() + 3600)")
      .bind(hash, subject, subject + "@example.test").run();
  }
  const student = subject => ({ cookie: "schoolpass_session=" + subject, "x-schoolpass-request": "1" });
  const request = (path, headers = {}, method = "GET", body) => runtime.dispatchFetch("http://localhost/api" + path, {
    method,
    redirect: "manual",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

  assert.equal((await request("/health")).status, 200);
  async function googleCallback(code, replaceState) {
    const start = await request("/auth/google");
    assert.equal(start.status, 302);
    flow = new URL(start.headers.get("location"));
    assert.equal(flow.origin, "https://accounts.google.com");
    assert.equal(flow.searchParams.has("login_hint"), false);
    assert.equal(flow.searchParams.get("code_challenge_method"), "S256");
    const cookie = start.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    const state = replaceState ?? flow.searchParams.get("state");
    return request("/auth/google/callback?" + new URLSearchParams({ code, state }), { cookie });
  }
  assert.equal((await googleCallback("school", "wrong-state")).headers.get("location"), "/?login=failed");
  assert.equal((await googleCallback("other")).headers.get("location"), "/?login=school");
  const signedIn = await googleCallback("school");
  assert.equal(signedIn.headers.get("location"), "/");
  const session = signedIn.headers.getSetCookie().find(value => value.startsWith("schoolpass_session="));
  assert.ok(session.includes("HttpOnly") && session.includes("Secure"));
  const me = await request("/auth/session", { cookie: session.split(";")[0] });
  assert.deepEqual(await me.json(), { student: { email: "student@school.example.test" }, googleEnabled: true });
  assert.equal((await request("/admin/devices")).status, 401);
  const writeHeader = { "x-schoolpass-request": "1" };
  const login = password => request("/admin/login", writeHeader, "POST", { password });
  assert.equal((await request("/admin/login", {}, "POST", { password: adminPassword })).status, 403);
  assert.equal((await login("wrong-password")).status, 401);
  const adminLogin = await login(adminPassword);
  assert.equal(adminLogin.status, 200, await adminLogin.text());
  const adminCookie = adminLogin.headers.getSetCookie()[0];
  assert.match(adminCookie, /HttpOnly/);
  assert.match(adminCookie, /SameSite=Strict/);
  const admin = { ...writeHeader, cookie: adminCookie.split(";")[0] };
  assert.equal((await request("/admin/devices", { cookie: admin.cookie }, "POST", {})).status, 403);
  assert.equal((await request("/student/loans")).status, 401);
  assert.equal((await request("/student/loans", {}, "POST", {})).status, 403);

  for (const id of ["NB-01", "NB-02"]) {
    assert.equal((await request("/admin/devices", admin, "POST", { id, name: id })).status, 201);
  }

  const borrow = (subject, deviceId) => request("/student/loans", student(subject), "POST", { deviceId });
  const attempts = await Promise.all(students.map(subject => borrow(subject, "NB-01")));
  assert.deepEqual(attempts.map(r => r.status).sort(), [201, 409]);
  const winner = students[attempts.findIndex(r => r.status === 201)];
  const other = students.find(subject => subject !== winner);
  assert.equal((await borrow(winner, "NB-02")).status, 409);
  const { rows: [loan] } = await (await request("/admin/loans", admin)).json();
  assert.equal(loan.status, "active");
  assert.deepEqual((await (await request("/student/loans", student(other))).json()).loans, []);

  const returnPath = `/student/loans/${loan.id}/return`;
  assert.equal((await request(returnPath, student(other), "POST")).status, 404);
  assert.equal((await request(returnPath, student(winner), "POST")).status, 200);
  assert.equal((await borrow(other, "NB-01")).status, 409);
  const confirm = () => request(`/admin/loans/${loan.id}`, admin, "PATCH", { status: "returned" });
  const { row: returned } = await (await confirm()).json();
  assert.equal(returned.status, "returned");
  assert.equal((await (await confirm()).json()).row.returned_at, returned.returned_at);

  assert.equal((await request("/admin/devices/NB-01", admin, "PATCH", { enabled: false })).status, 200);
  assert.equal((await borrow(other, "NB-01")).status, 409);
  assert.equal((await request("/admin/devices/NB-01", admin, "PATCH", { enabled: true })).status, 200);
  assert.equal((await borrow(other, "NB-01")).status, 201);

  assert.equal((await request("/auth/logout", student(winner), "POST")).status, 200);
  assert.equal((await request("/student/loans", student(winner))).status, 401);
  await db.prepare(`WITH RECURSIVE numbers(n) AS (
    SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < 1001
  )
  INSERT INTO loan (device_id, student_subject, student_email, returned_at)
  SELECT 'NB-01', 'historical', 'historical@example.test', '2026-01-01T00:00:00Z' FROM numbers`).run();
  assert.equal((await request("/admin/loans?before=0", admin)).status, 400);
  const { count } = await db.prepare("SELECT COUNT(*) AS count FROM loan").first();
  let nextBefore = null;
  const ids = [];
  do {
    const path = nextBefore === null ? "/admin/loans" : "/admin/loans?before=" + nextBefore;
    const response = await request(path, admin);
    assert.equal(response.status, 200);
    const page = await response.json();
    assert.ok(page.rows.length <= 200);
    ids.push(...page.rows.map(row => row.id));
    nextBefore = page.nextBefore;
  } while (nextBefore !== null && ids.length <= count);
  assert.equal(ids.length, count);
  assert.equal(new Set(ids).size, count);
  assert.equal(ids.at(-1), loan.id);
  assert.equal((await request("/admin/logout", admin, "POST")).status, 200);
  assert.equal((await request("/admin/devices", admin)).status, 401);
  for (let i = 0; i < 6; i++) assert.equal((await login("wrong-password")).status, 401);
  assert.equal((await login(adminPassword)).status, 429);
  console.log("1,000건 이상 대여 기록 조회 검사 통과");
  console.log("권한, 동시 대여, 반납 요청·확인, 기기 상태 변경, 로그아웃 검사 통과");
} finally {
  await runtime.dispose();
}
