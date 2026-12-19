import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { renderToBuffer } from "@react-pdf/renderer";
import sharp from "sharp";
import { DocumentPdf, type PdfImage } from "@/components/digital/document-pdf";
import { documentNumber } from "@/lib/digital/links";
import type { DigitalDocument } from "@/lib/validation/digital";

type Fetch = typeof fetch;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 6000;

export function documentPdfFilename(document: Pick<DigitalDocument, "kind" | "id" | "sale_id">): string {
  return `Pedigree-Leather-${document.kind === "quotation" ? "Quotation" : "Receipt"}-${documentNumber(document)}.pdf`;
}

async function fetchBytes(url: URL, fetchImpl: Fetch): Promise<Buffer | null> {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS), cache: "no-store" });
    if (!response.ok || Number(response.headers.get("content-length") ?? 0) > MAX_IMAGE_BYTES) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.length > 0 && bytes.length <= MAX_IMAGE_BYTES ? bytes : null;
  } catch { return null; }
}

// react-pdf embeds only JPEG/PNG and storefront photos are often WebP/AVIF, so every photo is
// normalised to a small JPEG. That also keeps a long receipt's PDF small enough to share on WhatsApp.
async function toPdfPhoto(bytes: Buffer): Promise<PdfImage | null> {
  try {
    const data = await sharp(bytes, { failOn: "error" }).rotate().resize(320, 320, { fit: "cover" })
      .flatten({ background: "#ffffff" }).jpeg({ quality: 78 }).toBuffer();
    return { data, format: "jpg" };
  } catch { return null; }
}

async function loadLogo(origin: string, fetchImpl: Fetch): Promise<PdfImage | null> {
  const local = await readFile(join(process.cwd(), "public", "pedigree-logo.png")).catch(() => null);
  const bytes = local ?? await fetchBytes(new URL("/pedigree-logo.png", origin), fetchImpl);
  return bytes ? { data: bytes, format: "png" } : null;
}

/** Photos that fail to download or decode are left out; the item shows its colour swatch instead. */
export async function loadDocumentPhotos(document: DigitalDocument, origin: string, fetchImpl: Fetch = fetch): Promise<Map<string, PdfImage>> {
  const urls = [...new Set(document.items.flatMap((item) => item.image_url ? [item.image_url] : []))];
  const entries = await Promise.all(urls.map(async (source) => {
    let url: URL;
    try { url = new URL(source, origin); } catch { return null; }
    const bytes = await fetchBytes(url, fetchImpl);
    const photo = bytes ? await toPdfPhoto(bytes) : null;
    return photo ? [source, photo] as const : null;
  }));
  return new Map(entries.filter((entry) => entry !== null));
}

export async function buildDocumentPdf(document: DigitalDocument, origin: string, fetchImpl: Fetch = fetch): Promise<Buffer> {
  const [logo, images] = await Promise.all([loadLogo(origin, fetchImpl), loadDocumentPhotos(document, origin, fetchImpl)]);
  // Called as a function so renderToBuffer receives the <Document> element it is typed for.
  return renderToBuffer(DocumentPdf({ document, logo, images }));
}
