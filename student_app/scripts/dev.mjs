import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";

mkdirSync("dist", { recursive: true });
await runInit();

const servers = [
  run(["node_modules/wrangler/bin/wrangler.js", "dev", "--ip", "127.0.0.1", "--port", "8787"]),
  run(["node_modules/vite/bin/vite.js", "--strictPort"]),
];
function stop(code) {
  for (const server of servers) server.kill();
  process.exitCode = code;
}
for (const server of servers) {
  server.on("exit", () => stop(process.exitCode ?? 1));
  server.on("error", error => {
    console.error(error);
    stop(1);
  });
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

function run(args) {
  return spawn(process.execPath, args, { stdio: "inherit" });
}

async function runInit() {
  await new Promise((resolve, reject) => {
    const init = run(["scripts/db-init.mjs"]);
    init.on("error", reject);
    init.on("exit", code => code === 0 ? resolve() : reject(new Error("로컬 D1 데이터베이스 초기화에 실패했어요.")));
  });
}
