import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";

// A fake PostgREST + image host. The route's real loader applies the share-token filter;
// the fake returns a row only when that filter matches, as the database would.
const ids = { receipt: "fd000000-0000-4000-8000-000000000001", quotation: "fd000000-0000-4000-8000-000000000002", sale: "fd000000-0000-4000-8000-000000000003" };
const token = "fd000000-0000-4000-8000-00000000000a";
const wrongToken = "fd000000-0000-4000-8000-00000000000b";
const webp = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#8B4513" } }).webp().toBuffer();
const item = (image_url) => ({ name: "Kitenge tote", color_name: "Tan", color_hex: "#8B4513", size_system: null, size_label: null, image_url, quantity: 2, unit_price: 4500, line_total: 9000 });
const rows = {
  pos_receipt_documents: { id: ids.receipt, share_token: token, sale_id: ids.sale, staff_name: "Cashier Jane", customer_name: "Amina", customer_phone: "0712345678",
    created_at: "2026-12-19T09:00:00Z", subtotal: 9000, discount_amount: 500, total: 8500, items: [item("https://img.test/tote.webp")] },
  pos_quotations: { id: ids.quotation, share_token: token, staff_name: "Cashier Jane", customer_name: "Brian", customer_phone: "0712345678",
    created_at: "2026-12-19T09:00:00Z", subtotal: 9000, discount_amount: 0, total: 9000, items: [item(null)] },
};
let photoRequests = 0;
let breakPhotos = false;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  // react-pdf loads its layout engine through fetch("data:..."); only the fake hosts are stubbed.
  if (url.host !== "img.test" && url.host !== "supabase.test") return realFetch(input, init);
  if (url.host === "img.test") {
    photoRequests += 1;
    return breakPhotos ? new Response("nope", { status: 500 }) : new Response(webp, { headers: { "Content-Type": "image/webp" } });
  }
  const table = url.pathname.split("/").pop();
  const headers = new Headers(input instanceof Request ? input.headers : init.headers);
  const single = (headers.get("Accept") ?? "").includes("vnd.pgrst.object");
  if (table === "pos_sales") return Response.json(single ? { payment_method: "mpesa" } : [{ payment_method: "mpesa" }]);
  const row = rows[table];
  const match = row && url.searchParams.get("id") === `eq.${row.id}` && url.searchParams.get("share_token") === `eq.${row.share_token}`;
  if (match) return Response.json(single ? row : [row]);
  return Response.json({ code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: "0 rows", hint: null }, { status: 406 });
};
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
delete process.env.POS_PUBLIC_URL;

const { NextRequest } = await import("next/server");
const { GET } = await import("../../app/documents/[kind]/[id]/[token]/pdf/route.ts");
const { pdfAttachedMessage, whatsappLink, documentPdfPath } = await import("../../lib/digital/links.ts");
const { documentPdfFilename } = await import("../../lib/digital/pdf.ts");

function get(kind, id, shareToken) {
  return GET(new NextRequest(`http://localhost/documents/${kind}/${id}/${shareToken}/pdf`), { params: Promise.resolve({ kind, id, token: shareToken }) });
}
const imageCount = (buffer) => buffer.toString("latin1").match(/\/Subtype \/Image/g)?.length ?? 0;

test("a wrong, malformed or mismatched share token is a 404 with no PDF", async () => {
  for (const response of [await get("receipt", ids.receipt, wrongToken), await get("quotation", ids.quotation, wrongToken),
    await get("receipt", ids.quotation, token), await get("receipt", ids.receipt, "not-a-token"), await get("invoice", ids.receipt, token)]) {
    assert.equal(response.status, 404);
    assert.notEqual(response.headers.get("Content-Type"), "application/pdf");
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  }
});

test("a receipt with a WebP photo renders an A4 PDF attachment with the photo embedded", async () => {
  breakPhotos = false; photoRequests = 0;
  const response = await get("receipt", ids.receipt, token);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "application/pdf");
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(response.headers.get("Content-Disposition"), 'attachment; filename="Pedigree-Leather-Receipt-FD000000.pdf"');
  const pdf = Buffer.from(await response.arrayBuffer());
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.match(pdf.toString("latin1"), /\/MediaBox \[0 0 595\.28\d* 841\.89\d*\]/);
  assert.equal(photoRequests, 1);
  breakPhotos = true;
  const withoutPhoto = Buffer.from(await (await get("receipt", ids.receipt, token)).arrayBuffer());
  assert.equal(withoutPhoto.subarray(0, 5).toString(), "%PDF-");
  assert.ok(imageCount(pdf) > imageCount(withoutPhoto), "the product photo is embedded when it downloads");
});

test("a quotation without photos renders, and a failed photo download does not fail the PDF", async () => {
  breakPhotos = false; photoRequests = 0;
  const response = await get("quotation", ids.quotation, token);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Disposition"), `attachment; filename="Pedigree-Leather-Quotation-Q-${ids.quotation.toUpperCase()}.pdf"`);
  const pdf = Buffer.from(await response.arrayBuffer());
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.equal(photoRequests, 0);
  rows.pos_quotations.items = [item("https://img.test/missing.jpg"), item("/relative/also-missing.png")];
  breakPhotos = true;
  const degraded = await get("quotation", ids.quotation, token);
  assert.equal(degraded.status, 200);
  assert.equal(Buffer.from(await degraded.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
});

test("PDF filename, path and attached-PDF WhatsApp message carry no share link", () => {
  const receipt = { ...rows.pos_receipt_documents, kind: "receipt" };
  assert.equal(documentPdfFilename(receipt), "Pedigree-Leather-Receipt-FD000000.pdf");
  assert.equal(documentPdfPath(receipt), `/documents/receipt/${ids.receipt}/${token}/pdf`);
  assert.equal(pdfAttachedMessage(receipt), "Hi Amina, thank you for shopping at Pedigree Leather. Your receipt FD000000 is attached as a PDF.");
  const attached = new URL(whatsappLink(receipt, "https://pos.example", { pdfAttached: true })).searchParams.get("text");
  assert.equal(attached, pdfAttachedMessage(receipt));
  assert.doesNotMatch(attached, /https?:\/\//);
  assert.match(new URL(whatsappLink(receipt, "https://pos.example")).searchParams.get("text"), new RegExp(`/documents/receipt/${ids.receipt}/${token}`));
});
