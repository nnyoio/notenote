import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ownerApi } from "./ownerApi";

type Account = { email: string; activated: number; revoked: number };
type AccountList = { accounts: Account[]; bootstrapClosed: boolean };

export default function AdminAccounts() {
  const [list, setList] = useState<AccountList>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => setList(await ownerApi<AccountList>("/api/admin/accounts")), []);
  useEffect(() => { void load().catch(e => setError(e.message)); }, [load]);

  async function change(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = new FormData(form).get("email");
    if (await change(() => ownerApi("/api/admin/accounts", { method: "POST", body: JSON.stringify({ email }) }))) form.reset();
  }

  return <section className="grid gap-4" aria-label="관리자 계정">
    {error && <p className="text-danger" role="alert">{error}</p>}
    {list && !list.bootstrapClosed && <div className="rounded-card border border-line p-4">
      <p>담당 선생님의 학교 Google 이메일을 등록하세요. 첫 선생님이 Google로 로그인하면 초기 비밀번호가 닫혀요.</p>
      {list.accounts.some(account => !account.revoked) &&
        <a className="inline-block mt-2 text-accent" href="/api/auth/google?for=admin">등록한 Google 계정으로 로그인</a>}
    </div>}
    <form onSubmit={add} className="flex flex-wrap items-end gap-3 rounded-card border border-line p-4">
      <label className="grid gap-1">선생님 학교 이메일<input className="px-3" name="email" type="email" required maxLength={254}/></label>
      <button disabled={busy} className="h-control rounded-control bg-accent px-4 text-on-accent">관리자 등록</button>
    </form>
    {!list && !error && <p role="status">관리자 계정을 불러오는 중이에요.</p>}
    {list?.accounts.length === 0 && <p>등록된 관리자 계정이 없어요.</p>}
    {list?.accounts.map(account => <div key={account.email} className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line p-4">
      <div>
        <strong className="break-all">{account.email}</strong>
        <p>{account.revoked ? "권한 회수됨" : account.activated ? "활성" : "첫 로그인 대기 중"}</p>
      </div>
      {!account.revoked && <button className="rounded-control border border-line px-3 py-2"
        disabled={busy || (account.activated === 1 && list.accounts.filter(row => row.activated && !row.revoked).length === 1)}
        onClick={() => void change(() => ownerApi("/api/admin/accounts/" + encodeURIComponent(account.email), { method: "DELETE" }))}>
        권한 회수
      </button>}
    </div>)}
  </section>;
}
