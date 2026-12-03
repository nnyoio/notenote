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
    const identity = form.get("code");
    const name = identity.startsWith("teacher") ? identity : "student";
    const claims = {
      iss: "https://accounts.google.com",
      aud: "test-google-client",
      exp: Math.floor(Date.now() / 1000) + 300,
      nonce: flow.searchParams.get("nonce"),
      hd: identity === "other" ? "other.example.test" : "school.example.test",
      sub: "google-" + name,
      email: name + "@school.example.test",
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
      .bind(hash, subject, subject + "@school.example.test").run();
  }
  const student = subject => ({ cookie: "schoolpass_session=" + subject, "x-schoolpass-request": "1" });
  const request = (path, headers = {}, method = "GET", body) => runtime.dispatchFetch("http://localhost/api" + path, {
    method,
    redirect: "manual",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

  assert.equal((await request("/health")).status, 200);
  async function googleCallback(code, replaceState, adminFlow = false) {
    const start = await request("/auth/google" + (adminFlow ? "?for=admin" : ""));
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
  const login = (password, username = "schoolpass-admin") => request("/admin/login", writeHeader, "POST", { username, password });
  assert.equal((await request("/admin/login", {}, "POST", { password: adminPassword })).status, 403);
  assert.equal((await login("wrong-password")).status, 401);
  assert.equal((await login(adminPassword, "wrong-id")).status, 401);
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
  assert.equal((await borrow(students[0], "NB-01")).status, 403);
  const unlisted = await (await request("/student/loans", student(students[0]))).json();
  assert.equal(unlisted.eligible, false);
  assert.deepEqual(unlisted.devices, []);
  assert.equal((await request("/admin/roster", student(students[0]))).status, 401);
  const addRoster = rows => request("/admin/roster", admin, "POST", { className: "1학년 1반", rows });
  assert.equal((await addRoster([{ name: "외부", email: "other@example.test" }])).status, 400);
  assert.equal((await addRoster([
    { name: "학생 A", email: "STUDENT-A@school.example.test" },
    { name: "학생 B" },
  ])).status, 201);
  const { students: roster } = await (await request("/admin/roster", admin)).json();
  assert.equal(roster.length, 2);
  assert.equal(roster[1].email, null);
  await db.prepare("INSERT INTO class_roster_number VALUES (?, ?, 11)").bind(roster[0].id, roster[0].class_name).run();
  const link = (id, email) => request("/admin/roster/" + id, admin, "PATCH", { email });
  assert.equal((await link(roster[1].id, "student-a@school.example.test")).status, 409);
  assert.equal((await borrow(students[1], "NB-01")).status, 403);
  assert.equal((await link(roster[1].id, "student-b@school.example.test")).status, 200);
  const attempts = await Promise.all(students.map(subject => borrow(subject, "NB-01")));
  assert.deepEqual(attempts.map(r => r.status).sort(), [201, 409]);
  const winnerIndex = attempts.findIndex(r => r.status === 201);
  const winner = students[winnerIndex];
  const receipt = await attempts[winnerIndex].json();
  assert.deepEqual(receipt, {
    identity: { class_name: "1학년 1반", student_number: winnerIndex === 0 ? 11 : 2, name: winnerIndex === 0 ? "학생 A" : "학생 B" },
    deviceId: "NB-01",
  });
  const current = await (await request("/student/loans", student(winner))).json();
  assert.deepEqual(current.identity, receipt.identity);
  assert.equal(current.loans[0].device_id, receipt.deviceId);
  const other = students.find(subject => subject !== winner);
  assert.equal((await borrow(winner, "NB-02")).status, 409);
  const { rows: [loan] } = await (await request("/admin/loans", admin)).json();
  assert.equal(loan.status, "active");
  assert.deepEqual((await (await request("/student/loans", student(other))).json()).loans, []);

  const winnerRow = roster[students.indexOf(winner)];
  assert.equal((await link(winnerRow.id, "")).status, 200);
  assert.equal((await borrow(winner, "NB-02")).status, 403);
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
  const register = (email, headers = admin) => request("/admin/accounts", headers, "POST", { email });
  assert.equal((await register("outside@example.test")).status, 400);
  assert.equal((await register("Teacher1@school.example.test")).status, 201);
  const oldLogin = await login(adminPassword);
  const outstandingBootstrap = oldLogin.headers.getSetCookie()[0].split(";")[0];
  assert.equal((await googleCallback("school", undefined, true)).headers.get("location"), "/admin?login=denied");
  assert.equal((await request("/admin/logout", admin, "POST")).status, 200);
  assert.equal((await request("/admin/devices", admin)).status, 401);
  for (let i = 0; i < 4; i++) assert.equal((await login("wrong-password")).status, 401);
  assert.equal((await login(adminPassword)).status, 429);
  async function teacherAdmin(teacher) {
    const result = await googleCallback(teacher, undefined, true);
    assert.equal(result.headers.get("location"), "/admin");
    const cookie = result.headers.getSetCookie().find(value => value.startsWith("schoolpass_google_admin="));
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    return { ...writeHeader, cookie: cookie.split(";")[0] };
  }
  const teacher = await teacherAdmin("teacher1");
  assert.equal((await request("/admin/devices", teacher)).status, 200);
  assert.equal((await request("/student/loans", teacher)).status, 401);
  const studentTeacher = await googleCallback("teacher1");
  const studentOnlyCookie = studentTeacher.headers.getSetCookie().find(value => value.startsWith("schoolpass_session=")).split(";")[0];
  assert.equal((await request("/admin/devices", { cookie: studentOnlyCookie })).status, 401);
  assert.equal((await request("/admin/devices", { cookie: outstandingBootstrap })).status, 401);
  assert.equal((await login(adminPassword)).status, 403);
  assert.equal((await request("/admin/auth-options").then(r => r.json())).bootstrapEnabled, false);
  const revoke = (name, headers) => request("/admin/accounts/" + encodeURIComponent(name + "@school.example.test"), headers, "DELETE");
  assert.equal((await revoke("teacher1", teacher)).status, 409);
  assert.equal((await register("teacher2@school.example.test", teacher)).status, 201);
  const secondTeacher = await teacherAdmin("teacher2");
  assert.equal((await revoke("teacher2", teacher)).status, 200);
  assert.equal((await request("/admin/devices", secondTeacher)).status, 401);
  assert.equal((await googleCallback("teacher2", undefined, true)).headers.get("location"), "/admin?login=denied");
  assert.equal((await request("/admin/logout", teacher, "POST")).status, 200);
  assert.equal((await request("/admin/devices", teacher)).status, 401);
  console.log("학급 명단 등록, 이메일 연결, 미등록 대여 차단 검사 통과");
  console.log("개인 관리자 발급, 권한 회수, 초기 로그인 종료 검사 통과");
  console.log("1,000건 이상 대여 기록 조회 검사 통과");
  console.log("권한, 동시 대여, 반납 요청·확인, 기기 상태 변경, 로그아웃 검사 통과");
} finally {
  await runtime.dispose();
}
