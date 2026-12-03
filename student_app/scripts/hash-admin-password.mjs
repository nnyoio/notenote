import { pbkdf2Sync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const password = readFileSync(0, "utf8").replace(/\r?\n$/, "");
if (password.length < 20 || password.length > 256) {
  console.error("관리자 비밀번호는 20~256자로 입력해 주세요.");
  process.exit(1);
}
const salt = randomBytes(16);
const digest = pbkdf2Sync(password, salt, 100_000, 32, "sha256");
console.log(`pbkdf2-sha256$100000$${salt.toString("hex")}$${digest.toString("hex")}`);
