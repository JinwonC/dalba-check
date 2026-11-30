import { getDealByToken } from "@/lib/deals";
import { streamFile } from "@/lib/store";

/** The creator plays back a draft video they uploaded. */
export async function GET(req: Request, { params }: { params: Promise<{ token: string; draftId: string }> }) {
  const { token, draftId } = await params;
  const deal = await getDealByToken(token);
  const file = deal && !deal.cancelled_at ? (deal.drafts ?? []).find((d) => d.id === draftId)?.file : null;
  if (!file) return new Response("Not found", { status: 404 });
  return streamFile(file.key, req.headers.get("range"), file.type || "video/mp4");
}
