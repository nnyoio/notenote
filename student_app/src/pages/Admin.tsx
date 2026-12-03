import { ClipboardList, GraduationCap, Laptop, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Row } from "../lib/data";
import { dateTimeKo } from "../lib/format";
import { defineStatuses } from "../lib/status";
import AdminAccounts from "../owner/AdminAccounts";
import ClassRoster from "../owner/ClassRoster";
import { DetailDrawer, Field } from "../owner/DetailDrawer";
import { OwnerGate, useOwner } from "../owner/OwnerGate";
import { OwnerShell } from "../owner/OwnerShell";
import { RecordList, type Column } from "../owner/RecordList";
import { StatusPill } from "../owner/StatusPill";
import { ownerApi } from "../owner/ownerApi";

type Device = { id: string; name: string; enabled: number; borrowed: number };
type Loan = Row & {
  id: number;
  device_id: string;
  name: string;
  student_email: string;
  borrowed_at: string;
  return_requested_at: string | null;
  returned_at: string | null;
  status: string;
};
const title = "스쿨패스 관리자";
const statuses = defineStatuses({
  active: { label: "대여 중", tone: "info", next: [] },
  requested: { label: "반납 요청", tone: "warn", next: [] },
  returned: { label: "반납 완료", tone: "ok", next: [] },
});
const columns: Column<Loan>[] = [
  { key: "name", label: "노트북", width: "minmax(0,1fr)" },
  { key: "student_email", label: "학교 이메일", width: "minmax(0,1.7fr)" },
  { key: "borrowed_at", label: "대여 시각", width: "10rem", render: loan => dateTimeKo(loan.borrowed_at) },
  { key: "status", label: "상태", width: "7rem", render: loan => <StatusPill status={loan.status} config={statuses}/> },
];

export default function Admin() {
  return <OwnerGate title={title}><Dashboard/></OwnerGate>;
}

async function loadLoans() {
  const rows: Loan[] = [];
  let before: number | null = null;
  do {
    const query: string = before === null ? "" : "?before=" + before;
    const page = await ownerApi<{ rows: Loan[]; nextBefore: number | null }>("/api/admin/loans" + query);
    rows.push(...page.rows);
    before = page.nextBefore;
  } while (before !== null);
  return rows.sort((a, b) => Number(Boolean(a.returned_at)) - Number(Boolean(b.returned_at)) || b.id - a.id);
}

function Dashboard() {
  const { data } = useOwner();
  const [tab, setTab] = useState(() => new URLSearchParams(location.search).get("tab") ?? "loans");
  const [rows, setRows] = useState<Loan[]>();
  const [devices, setDevices] = useState<Device[]>();
  const [openId, setOpenId] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const open = rows?.find(loan => loan.id === openId);

  const load = useCallback(async () => {
    const [loans, inventory] = await Promise.all([
      loadLoans(),
      ownerApi<{ devices: Device[] }>("/api/admin/devices"),
    ]);
    setRows(loans);
    setDevices(inventory.devices);
  }, []);
  useEffect(() => { void load().catch(e => setError(e.message)); }, [load]);

  async function change(action?: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action?.();
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  return <OwnerShell title={title} active={tab} onTab={id => {
    setTab(id);
    history.replaceState(null, "", id === "loans" ? location.pathname : "?tab=" + id);
  }} tabs={[
    { id: "loans", label: "대여 기록", icon: ClipboardList, badge: rows?.filter(loan => loan.status === "requested").length },
    { id: "devices", label: "기기 관리", icon: Laptop },
    { id: "accounts", label: "관리자 계정", icon: Users },
    { id: "roster", label: "학급 명단", icon: GraduationCap },
  ]}>
    <div className="mb-4 flex gap-4">
      <a href="/">학생 화면</a>
      <button disabled={busy} onClick={() => void change()}>새로고침</button>
    </div>
    {error && <p className="mb-3 text-danger" role="alert">{error}</p>}
    {tab === "roster" ? <ClassRoster/> : tab === "accounts" ? <AdminAccounts/> : tab !== "devices" ? <RecordList label="대여 기록" rows={rows ?? []} loading={!rows && !error}
      columns={columns} statuses={statuses} statusKey="status" dateKey="borrowed_at"
      searchText={loan => `${loan.name} ${loan.device_id} ${loan.student_email}`}
      onOpen={loan => setOpenId(loan.id)} selectedId={openId} csvName="대여기록.csv"
      empty={{ title: "대여 기록이 없어요", body: "학생이 노트북을 대여하면 여기에 표시돼요." }}/>
      : <section className="grid gap-4" aria-label="기기 관리">
        <form className="grid gap-3 rounded-card border border-line p-4 sm:grid-cols-3 sm:items-end" onSubmit={async e => {
          e.preventDefault();
          const form = e.currentTarget;
          const values = new FormData(form);
          const saved = await change(() => ownerApi("/api/admin/devices", {
            method: "POST", body: JSON.stringify({ id: values.get("id"), name: values.get("name") }),
          }));
          if (saved) form.reset();
        }}>
          <label className="grid gap-1">기기 번호<input name="id" required maxLength={40} placeholder="예: LAPTOP-01" className="px-3"/></label>
          <label className="grid gap-1">기기 이름<input name="name" required maxLength={80} className="px-3"/></label>
          <button disabled={busy} className="h-control rounded-control bg-accent px-4 text-on-accent">기기 등록</button>
        </form>
        {!devices && !error && <p role="status">기기 목록을 불러오는 중이에요.</p>}
        {devices?.length === 0 && <p>등록된 노트북이 없어요.</p>}
        {devices?.map(device => <div key={device.id} className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line p-4">
          <div><strong>{device.name}</strong><div>{device.id} · {device.borrowed ? "대여 중" : device.enabled ? "대여 가능" : "대여 중지"}</div></div>
          <button disabled={busy} className="rounded-control border border-line px-3 py-2" onClick={() => void change(() =>
            ownerApi(`/api/admin/devices/${encodeURIComponent(device.id)}`, {
              method: "PATCH", body: JSON.stringify({ enabled: !device.enabled }),
            }))}>{device.enabled ? "새 대여 중지" : "대여 허용"}</button>
        </div>)}
      </section>}
    <DetailDrawer open={!!open} onClose={() => setOpenId(undefined)} title={open?.name}
      footer={open && !open.returned_at && <button className="h-control rounded-control bg-accent px-4 text-on-accent"
        disabled={busy} onClick={() => void change(() => data.update<Loan>("loans", open.id, { status: "returned" }))}>반납 완료</button>}>
      {open && <dl>
        {error && <Field label="오류"><span role="alert">{error}</span></Field>}
        <Field label="기기 번호">{open.device_id}</Field>
        <Field label="학교 이메일">{open.student_email}</Field>
        <Field label="상태"><StatusPill status={open.status} config={statuses}/></Field>
        <Field label="대여 시각">{dateTimeKo(open.borrowed_at)}</Field>
        <Field label="반납 요청">{open.return_requested_at ? dateTimeKo(open.return_requested_at) : "—"}</Field>
        <Field label="반납 완료">{open.returned_at ? dateTimeKo(open.returned_at) : "—"}</Field>
      </dl>}
    </DetailDrawer>
  </OwnerShell>;
}
