import { currentUser } from "@/lib/session";
import { getDeal } from "@/lib/deals";
import { streamFile } from "@/lib/store";

/** A manager plays back a draft video the creator uploaded. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; draftId: string }> }) {
  if (!(await currentUser())) return new Response("Unauthorized", { status: 401 });
  const { id, draftId } = await params;
  const deal = await getDeal(id);
  const file = (deal?.drafts ?? []).find((d) => d.id === draftId)?.file;
  if (!file) return new Response("Not found", { status: 404 });
  return streamFile(file.key, req.headers.get("range"), file.type || "video/mp4");
}
