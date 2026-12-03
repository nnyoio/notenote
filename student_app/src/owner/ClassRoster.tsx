import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ownerApi } from "./ownerApi";

type Student = { id: number; class_name: string; name: string; email: string | null; student_number: number | null };

export default function ClassRoster() {
  const [students, setStudents] = useState<Student[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => setStudents((await ownerApi<{ students: Student[] }>("/api/admin/roster")).students), []);
  useEffect(() => { void load().catch(e => setError(e.message)); }, [load]);

  async function save(path: string, method: "POST" | "PATCH", payload: object) {
    setBusy(true);
    setError("");
    try {
      await ownerApi(path, { method, body: JSON.stringify(payload) });
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const lines = String(values.get("roster") ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const rows = lines.map(line => {
      const pair = /^(.*?)\s*[,\t]\s*(.*)$/.exec(line) ?? /^(.*?)\s+(\S+@\S+)$/.exec(line);
      return pair ? { name: pair[1], email: pair[2] } : { name: line, email: "" };
    });
    if (await save("/api/admin/roster", "POST", { className: values.get("className"), rows })) form.reset();
  }

  return <section className="grid gap-4" aria-label="학급 명단">
    {error && <p className="text-danger" role="alert">{error}</p>}
    <form onSubmit={register} className="grid gap-3 rounded-card border border-line p-4">
      <label className="grid gap-1">학급<input className="px-3" name="className" placeholder="예: 1학년 1반" required maxLength={40}/></label>
      <label className="grid gap-1">학생 명단
        <textarea className="min-h-28 p-3" name="roster" required maxLength={16000}
          placeholder={"한 줄에 한 명\n이름, 학교 이메일"} />
      </label>
      <p className="text-ink-3">학급 번호 순서대로 입력하세요. 이메일을 모르면 이름만 입력해도 돼요. 학교 이메일이 연결된 학생만 대여할 수 있어요.</p>
      <button disabled={busy} className="h-control rounded-control bg-accent px-4 text-on-accent">명단 등록</button>
    </form>
    {!students && !error && <p role="status">명단을 불러오는 중이에요.</p>}
    {students?.length === 0 && <p>등록된 학급 명단이 없어요.</p>}
    {students?.map(person => <form key={person.id + ":" + (person.email ?? "")}
      className="flex flex-wrap items-end gap-3 rounded-card border border-line p-4"
      onSubmit={e => {
        e.preventDefault();
        const email = new FormData(e.currentTarget).get("email");
        void save("/api/admin/roster/" + person.id, "PATCH", { email });
      }}>
      <div className="grow"><strong>{person.name}</strong><p>{person.class_name}{person.student_number !== null && " " + person.student_number + "번"} · {person.email ? "계정 연결됨" : "계정 연결 대기"}</p></div>
      <label className="grid gap-1">학교 이메일<input name="email" type="email" defaultValue={person.email ?? ""} maxLength={254} className="px-3"/></label>
      <button disabled={busy} className="h-control rounded-control border border-line px-3">저장</button>
    </form>)}
  </section>;
}
