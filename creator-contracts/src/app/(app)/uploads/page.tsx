import { unstable_cache } from "next/cache";
import { bridgeConfigured, callBridge } from "@/lib/bridge";
import { readText } from "@/lib/store";
import { normalize, REQUESTED_KEY, type Requested, type Upload } from "@/lib/af";
import UploadsBoard from "@/components/UploadsBoard";

export const dynamic = "force-dynamic";

// Reading ~3,000 sheet rows through Apps Script takes several seconds, so one read is reused for five minutes.
const loadList = unstable_cache(
  async () => {
    const res = await callBridge({ action: "afList" });
    return { rows: (res.rows as string[][]) || [], at: Date.now() };
  },
  ["af-list"],
  { revalidate: 300, tags: ["af-list"] },
);

export default async function UploadsPage() {
  let uploads: Upload[] = [];
  let error = "";
  let at = Date.now();
  if (!bridgeConfigured()) {
    error = "Google 연동(Apps Script)이 아직 설정되지 않아 시트를 읽을 수 없습니다. 연결 설정 화면을 확인해 주세요.";
  } else {
    try {
      const res = await loadList();
      uploads = normalize(res.rows);
      at = res.at;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      error = /unknown action/.test(m) ? "Apps Script가 예전 버전이라 업로드 목록을 읽을 수 없습니다. 새 Code.gs를 붙여넣고 새 버전으로 배포해 주세요." : "시트를 읽지 못했습니다. " + m;
    }
  }
  const saved = await readText(REQUESTED_KEY);
  const requested: Requested = saved ? JSON.parse(saved.text) : {};
  const loadedAt = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(at));

  return (
    <>
      <div className="lhead">
        <div>
          <h1>업로드 현황 · 마케팅비 신청</h1>
          <p className="muted small">「유/무가 성과 트래킹 (GMV)」 탭에 적힌 업로드 영상입니다. 체크해서 신청하면 전사 마케팅비 관리보드 「북미유럽」 탭에 입력됩니다.</p>
        </div>
      </div>
      {error && <div className="alert alert-warn">{error}</div>}
      <UploadsBoard uploads={uploads} requested={requested} loadedAt={loadedAt} />
    </>
  );
}
