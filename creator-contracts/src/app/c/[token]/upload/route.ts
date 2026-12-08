import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { draftPrefix, getDealByToken } from "@/lib/deals";
import { MAX_DRAFT_BYTES } from "@/lib/template";

// Lets the creator's browser upload a draft video straight to the private file
// store. This route only hands out a short-lived upload permission, limited to
// this deal's own folder, video files, and a maximum size.

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const { token } = await params;
  const deal = await getDealByToken(token);
  if (!deal || !deal.signed_at || deal.cancelled_at || deal.content_done_at) return Response.json({ error: "This link is not active." }, { status: 403 });
  const body = (await request.json()) as HandleUploadBody;
  try {
    const json = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!pathname.startsWith(draftPrefix(deal.id)) || pathname.includes("..")) throw new Error("Upload not allowed here.");
        return { allowedContentTypes: ["video/*"], maximumSizeInBytes: MAX_DRAFT_BYTES, addRandomSuffix: true };
      },
    });
    return Response.json(json);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Upload failed." }, { status: 400 });
  }
}
