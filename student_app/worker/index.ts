import { Hono } from "hono";
import { mountAdminAccounts } from "./admin-accounts";
import { mountAdminAuth, ownerOnly } from "./admin-auth";
import { mountAuth } from "./auth";
import { type Bindings, describeError } from "./lib";
import { mountRoster } from "./roster";
import { mountLoans } from "./loans";

const app = new Hono<{ Bindings: Bindings }>().basePath("/api");

app.use("*", async (c, next) => {
  await next();
  c.header("cache-control", "no-store");
  c.header("referrer-policy", "no-referrer");
  c.header("x-robots-tag", "noindex");
});

app.get("/health", c => c.json({ ok: true }));
app.get("/admin/summary", ownerOnly, c => c.json({ ok: true }));
mountAuth(app);
mountAdminAuth(app);
mountAdminAccounts(app, ownerOnly);
mountRoster(app, ownerOnly);
mountLoans(app);

app.notFound(c => c.json({ error: "not found" }, 404));
app.onError((err, c) => {
  console.error(`[api] ${c.req.method} ${c.req.path} 500\n${describeError(err)}`);
  return c.json({ error: "잠시 뒤 다시 시도해 주세요" }, 500);
});

export default app;
