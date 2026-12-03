import { api } from "../lib/api";

export const ownerApi = <T,>(path: string, init: RequestInit = {}) =>
  api<T>(path, { ...init, headers: { ...init.headers, "x-schoolpass-request": "1" } });

/** 서버가 만든 CSV(worker/lib.ts 의 csv())를 내려받는다. 화면에 보이는 행만 받으려면 RecordList 의 CSV 버튼을 쓴다. */
export async function downloadCsv(path: string, filename: string) {
  const r = await fetch(path);
  if (!r.ok) throw new Error("내려받지 못했어요");
  saveBlob(await r.blob(), filename);
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
