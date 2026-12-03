import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../lib/api";
import { dateTimeKo } from "../lib/format";

type Device = { id: string; name: string };
type Loan = { id: number; device_id: string; name: string; borrowed_at: string; return_requested_at: string | null; returned_at: string | null };
type StudentIdentity = { class_name: string; name: string; student_number: number | null };
type Receipt = { identity: StudentIdentity; deviceId: string };
type Loans = { eligible: boolean; identity: StudentIdentity | null; devices: Device[]; loans: Loan[] };

function identityLabel(identity: StudentIdentity) {
  const number = identity.student_number === null ? "" : " " + identity.student_number + "번";
  return identity.class_name + number + " · " + identity.name;
}

export const studentHeaders = { "x-schoolpass-request": "1" };

export default function StudentLoans({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [data, setData] = useState<Loans>();
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<Receipt>();
  const [error, setError] = useState("");
  const load = useCallback(() => api<Loans>("/api/student/loans").then(setData), []);
  const report = useCallback((error: unknown) => {
    if (error instanceof ApiError && error.status === 401) onSessionExpired();
    else setError((error as Error).message);
  }, [onSessionExpired]);
  useEffect(() => { void load().catch(report); }, [load, report]);

  const active = data?.loans.find(loan => !loan.returned_at);
  async function change(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      report(e);
    } finally {
      try { await load(); } catch (e) { report(e); }
      setBusy(false);
    }
  }

  return <section className="loan-panel" aria-label="노트북 대여">
    {data?.identity && <p><strong>{identityLabel(data.identity)}</strong></p>}
    {receipt && <p className="loan-receipt" role="status">
      {identityLabel(receipt.identity)} · {receipt.deviceId}번 노트북 대여 완료
    </p>}
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p role="status">대여 현황을 불러오는 중이에요.</p>}
    {active ? <div className="loan-current">
      <strong>{active.name} ({active.device_id})</strong>
      <p>{active.return_requested_at ? "반납 확인 대기 중" : "대여 중"} · {dateTimeKo(active.borrowed_at)}</p>
      {active.return_requested_at
        ? <p>기기를 담당 선생님에게 전달해 주세요.</p>
        : <button className="primary-button" disabled={busy} onClick={() => {
          setReceipt(undefined);
          void change(() => api(`/api/student/loans/${active.id}/return`, { method: "POST", headers: studentHeaders }));
        }}>반납 요청</button>}
    </div> : data && (!data.eligible ? <p>학급 명단에서 이 계정을 찾을 수 없어요. 담당 선생님께 학교 이메일 등록을 요청해 주세요.</p> : data.devices.length ? <form className="loan-current" onSubmit={e => {
      e.preventDefault();
      setReceipt(undefined);
      void change(async () => {
        const result = await api<Receipt>("/api/student/loans", {
          method: "POST", headers: studentHeaders, body: JSON.stringify({ deviceId: selected }),
        });
        setReceipt(result);
      });
    }}>
      <label htmlFor="device">대여할 노트북</label>
      <select id="device" value={selected} onChange={e => setSelected(e.target.value)} required>
        <option value="">기기를 선택해 주세요</option>
        {data.devices.map(device => <option key={device.id} value={device.id}>{device.name} ({device.id})</option>)}
      </select>
      <button className="primary-button" disabled={busy || !data.devices.some(device => device.id === selected)}>대여하기</button>
    </form> : <p>현재 대여할 수 있는 노트북이 없어요.</p>)}
    {data && <details>
      <summary>내 대여 기록</summary>
      {data.loans.length ? <ul>{data.loans.map(loan => <li key={loan.id}>
        <strong>{loan.name}</strong> · {dateTimeKo(loan.borrowed_at)}
        {loan.returned_at ? ` · 반납 ${dateTimeKo(loan.returned_at)}` : loan.return_requested_at ? " · 반납 확인 대기 중" : " · 대여 중"}
      </li>)}</ul> : <p>아직 대여 기록이 없어요.</p>}
    </details>}
    <button type="button" disabled={busy} onClick={() => {
      setError("");
      void load().catch(report);
    }}>대여 현황 새로고침</button>
  </section>;
}
