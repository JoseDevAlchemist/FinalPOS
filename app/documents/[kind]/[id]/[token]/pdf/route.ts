import type { NextRequest } from "next/server";
import { z } from "zod";
import { loadDigitalDocument } from "@/lib/digital/queries";
import { buildDocumentPdf, documentPdfFilename } from "@/lib/digital/pdf";
import { digitalKindSchema } from "@/lib/validation/digital";

const paramsSchema = z.object({ kind: digitalKindSchema, id: z.string().uuid(), token: z.string().uuid() });
const noStore = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow, noarchive" };

// Same capability check as the document page: the share token must match the document row.
export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string; id: string; token: string }> }): Promise<Response> {
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return new Response("Not found", { status: 404, headers: noStore });
  const document = await loadDigitalDocument(parsed.data.kind, parsed.data.id, parsed.data.token).catch(() => null);
  if (!document) return new Response("Not found", { status: 404, headers: noStore });
  let pdf: Buffer;
  try {
    pdf = await buildDocumentPdf(document, process.env.POS_PUBLIC_URL || request.nextUrl.origin);
  } catch {
    return new Response("PDF unavailable", { status: 503, headers: noStore });
  }
  return new Response(new Uint8Array(pdf), { headers: { ...noStore,
    "Content-Type": "application/pdf",
    "Content-Disposition": `attachment; filename="${documentPdfFilename(document)}"`,
    "Content-Length": String(pdf.length),
  } });
}
