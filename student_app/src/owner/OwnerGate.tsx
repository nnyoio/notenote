import { createContext, useCallback, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ApiError, isDemo } from "../lib/api";
import { live, type OwnerData } from "../lib/data";
import { ownerApi } from "./ownerApi";

type Owner = { data: OwnerData; leave: () => void };
const Ctx = createContext<Owner | null>(null);

/** OwnerGate 안에서 지금 공급자(live / sample)와 나가기. */
export function useOwner(): Owner {
  const v = useContext(Ctx);
  if (!v) throw new Error("useOwner 는 <OwnerGate> 안에서만 써요");
  return v;
}

const MODE = "owner.mode";
const getMode = () => { try { return sessionStorage.getItem(MODE); } catch { return null; } };
const putMode = (m: string | null) => { try { if (m) sessionStorage.setItem(MODE, m); else sessionStorage.removeItem(MODE); } catch { /* 없음 */ } };

type Options = { googleEnabled: boolean; bootstrapEnabled: boolean };

const loginMessages: Record<string, string> = {
  denied: "등록된 관리자 계정으로 로그인해 주세요.",
  school: "학교 Google 계정을 선택해 주세요.",
  failed: "Google 로그인을 완료하지 못했어요. 다시 시도해 주세요.",
  unavailable: "Google 로그인을 아직 연결하지 않았어요.",
};

type State = { kind: "checking" } | { kind: "ask"; error?: string; noServer?: boolean } | { kind: "in"; data: OwnerData };

export function OwnerGate({ title, sample, children }: { title: string; sample?: OwnerData; children: ReactNode }) {
  const [state, setState] = useState<State>({ kind: "checking" });

  const [options, setOptions] = useState<Options>();
  const [googleError] = useState(() => loginMessages[new URLSearchParams(location.search).get("login") ?? ""]);
  const [logoutError, setLogoutError] = useState("");
  const tryLive = useCallback(async (credentials?: { username: string; password: string }) => {
    setState({ kind: "checking" });
    try {
      if (credentials) {
        await ownerApi("/api/admin/login", { method: "POST", body: JSON.stringify(credentials) });
      } else {
        await ownerApi("/api/admin/summary");
      }
      putMode("live");
      setState({ kind: "in", data: live });
    } catch (e) {
      try { setOptions(await ownerApi<Options>("/api/admin/auth-options")); } catch { setOptions(undefined); }
      if (isDemo(e)) return setState({ kind: "ask", noServer: true });
      setState({ kind: "ask", error: !credentials && e instanceof ApiError && e.status === 401 ? undefined : (e as Error).message });
    }
  }, []);

  useEffect(() => {
    try { sessionStorage.removeItem("owner.token"); } catch { /* 저장소 접근 제한 */ }
    if (location.hash.startsWith("#k=")) history.replaceState(null, "", location.pathname + location.search);
    const query = new URLSearchParams(location.search);
    if (query.has("login")) {
      query.delete("login");
      history.replaceState(null, "", location.pathname + (query.size ? "?" + query : ""));
    }
    const hashSample = location.hash === "#sample";
    if (sample && (hashSample || (getMode() === "sample"))) {
      putMode("sample");
      setState({ kind: "in", data: sample });
    } else void tryLive();
  }, [sample, tryLive]);

  const leave = useCallback(() => {
    setLogoutError("");
    void ownerApi("/api/admin/logout", { method: "POST" }).then(() => {
      putMode(null);
      history.replaceState(null, "", location.pathname);
      void tryLive();
    }, () => setLogoutError("로그아웃하지 못했어요. 연결을 확인하고 다시 시도해 주세요."));
  }, [tryLive]);

  if (state.kind === "in") return <Ctx.Provider value={{ data: state.data, leave }}>{logoutError && <p role="alert" className="p-4 text-danger">{logoutError}</p>}{children}</Ctx.Provider>;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    const username = String(values.get("username") ?? "").trim();
    const password = String(values.get("token") ?? "");
    if (!username || !password) return setState({ kind: "ask", error: "아이디와 비밀번호를 적어 주세요" });
    e.currentTarget.reset();
    void tryLive({ username, password });
  };
  const err = state.kind === "ask" ? state.error : undefined;
  return (
    <main className="min-h-dvh grid place-items-center bg-ground-2 px-gutter py-12">
      <div className="w-full max-w-sm rounded-card border border-line bg-surface p-6 elev-2">
        <h1 className="font-display text-step-2 font-semibold leading-heading tracking-heading">{title}</h1>
        {state.kind === "checking" ? (
          <p className="mt-4 text-ink-2" role="status">확인하고 있어요…</p>
        ) : (
          <>
            {(err || googleError) && <p id="owner-token-err" className="mt-4 text-step--1 text-danger" role="alert">{err || googleError}</p>}
            {state.noServer && <p className="mt-4 text-step--1 text-ink-2" role="status">관리자 서버에 연결할 수 없어요.</p>}
            {options?.googleEnabled &&
              <a href="/api/auth/google?for=admin" className="mt-5 grid h-control place-items-center rounded-control bg-accent px-4 text-on-accent">학교 Google 계정으로 로그인</a>}
            {options?.bootstrapEnabled && <form onSubmit={submit} className="mt-5 grid gap-2" noValidate>
              <label htmlFor="owner-id" className="text-step--1 font-medium">초기 관리자 아이디</label>
              <input id="owner-id" name="username" autoComplete="username" maxLength={64} className="px-3" />
              <label htmlFor="owner-token" className="text-step--1 font-medium">초기 관리자 비밀번호</label>
              <input id="owner-token" name="token" type="password" autoComplete="current-password" maxLength={256} className="px-3" aria-invalid={!!err} aria-describedby={err ? "owner-token-err" : undefined} />
              <button className="mt-2 h-control rounded-control bg-accent px-4 font-medium text-on-accent hover:opacity-90">열기</button>
            </form>}
            {options && !options.googleEnabled && !options.bootstrapEnabled && <p className="mt-4" role="status">관리자 로그인을 준비 중이에요.</p>}
            {sample && (
              <button type="button" onClick={() => { putMode("sample"); setState({ kind: "in", data: sample }); }} className="mt-3 h-control w-full rounded-control border border-line px-4 text-ink-2 hover:border-line-strong hover:text-ink">
                견본 데이터로 둘러보기
              </button>
            )}
          </>
        )}
      </div>
    </main>
  );
}
