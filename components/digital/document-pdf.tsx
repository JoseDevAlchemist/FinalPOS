/* eslint-disable jsx-a11y/alt-text -- react-pdf Image has no alt; PDF text carries the item names. */
import { Document, Font, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { formatKes } from "@/lib/currency";
import { formatEatDateTime } from "@/lib/time";
import { documentNumber } from "@/lib/digital/links";
import { SHOP_ADDRESS_LINES, SHOP_PHONE, SHOP_WEBSITE, paymentMethodLabel } from "@/lib/digital/shop";
import type { DigitalDocument } from "@/lib/validation/digital";

export interface PdfImage { data: Buffer; format: "png" | "jpg" }

// Names and SKUs must not be split with hyphens across lines.
Font.registerHyphenationCallback((word) => [word]);

// PDF renderers cannot read CSS variables; these mirror the primary/cream/muted tokens, as email.ts does.
const primary = "rgb(93,64,55)";
const cream = "rgb(248,240,227)";
const muted = "rgb(110,91,76)";
const border = "rgb(226,214,198)";
const well = "rgb(243,234,221)";

const styles = StyleSheet.create({
  page: { paddingTop: 0, paddingBottom: 96, paddingHorizontal: 0, fontFamily: "Helvetica", fontSize: 10, color: "rgb(43,43,43)" },
  header: { backgroundColor: primary, color: cream, paddingVertical: 28, paddingHorizontal: 40, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  brand: { flexDirection: "row", alignItems: "center" },
  logo: { width: 56, height: 56, borderRadius: 10, backgroundColor: cream, padding: 4, marginRight: 14 },
  brandName: { fontFamily: "Times-Bold", fontSize: 20 },
  tagline: { fontSize: 8, letterSpacing: 1.5, marginTop: 4 },
  title: { fontFamily: "Times-Bold", fontSize: 26, textAlign: "right" },
  number: { fontSize: 9, marginTop: 4, textAlign: "right" },
  body: { paddingHorizontal: 40, paddingTop: 24 },
  meta: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: border, paddingBottom: 16, marginBottom: 8 },
  metaCell: { flexGrow: 1, flexBasis: 0, paddingRight: 12 },
  label: { fontSize: 8, color: muted, letterSpacing: 1, textTransform: "uppercase", marginBottom: 4 },
  strong: { fontFamily: "Helvetica-Bold", fontSize: 11 },
  tableHead: { flexDirection: "row", paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: border, color: muted, fontSize: 8, textTransform: "uppercase" },
  row: { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: border },
  photoCell: { width: 76 },
  photo: { width: 64, height: 64, borderRadius: 8, objectFit: "cover" },
  swatchBox: { width: 64, height: 64, borderRadius: 8, backgroundColor: well, alignItems: "center", justifyContent: "center" },
  swatch: { width: 24, height: 24, borderRadius: 12, borderWidth: 1, borderColor: border },
  itemCell: { flexGrow: 1, flexBasis: 0, paddingRight: 8 },
  variant: { color: muted, marginTop: 3 },
  qtyCell: { width: 40, textAlign: "center" },
  priceCell: { width: 80, textAlign: "right" },
  totalCell: { width: 84, textAlign: "right", fontFamily: "Helvetica-Bold" },
  totals: { marginLeft: "auto", width: 230, marginTop: 14, backgroundColor: well, borderRadius: 8, padding: 12 },
  totalLine: { flexDirection: "row", justifyContent: "space-between", color: muted, marginBottom: 4 },
  grandTotal: { flexDirection: "row", justifyContent: "space-between", borderTopWidth: 1, borderTopColor: border, paddingTop: 8, marginTop: 4 },
  grandValue: { fontFamily: "Times-Bold", fontSize: 18, color: primary },
  note: { marginTop: 12, textAlign: "right", fontSize: 8, color: muted },
  footer: { position: "absolute", bottom: 28, left: 40, right: 40, borderTopWidth: 1, borderTopColor: border, paddingTop: 10, textAlign: "center", fontSize: 8, color: muted },
  thanks: { fontFamily: "Times-Bold", fontSize: 12, color: primary, marginBottom: 4 },
});

export function DocumentPdf({ document, logo, images }: { document: DigitalDocument; logo: PdfImage | null; images: ReadonlyMap<string, PdfImage> }) {
  const quote = document.kind === "quotation";
  const label = quote ? "Quotation" : "Receipt";
  return <Document title={`Pedigree Leather ${label} ${documentNumber(document)}`} author="Pedigree Leather" creator="Pedigree POS">
    <Page size="A4" style={styles.page}>
      <View style={styles.header} fixed>
        <View style={styles.brand}>
          {logo ? <Image src={logo} style={styles.logo} /> : null}
          <View><Text style={styles.brandName}>Pedigree Leather</Text><Text style={styles.tagline}>CRAFTED IN KENYA</Text></View>
        </View>
        <View><Text style={styles.title}>{label}</Text><Text style={styles.number}>No. {documentNumber(document)}</Text><Text style={styles.number}>{formatEatDateTime(document.created_at)} EAT</Text></View>
      </View>
      <View style={styles.body}>
        <View style={styles.meta}>
          <View style={styles.metaCell}><Text style={styles.label}>{quote ? "Prepared for" : "Customer"}</Text><Text style={styles.strong}>{document.customer_name}</Text></View>
          <View style={styles.metaCell}><Text style={styles.label}>Served by</Text><Text style={styles.strong}>{document.staff_name}</Text></View>
          {!quote && document.payment_method ? <View style={styles.metaCell}><Text style={styles.label}>Payment method</Text><Text style={styles.strong}>{paymentMethodLabel(document.payment_method)}</Text></View> : null}
        </View>
        <View style={styles.tableHead} fixed>
          <Text style={styles.photoCell}>Item</Text><Text style={styles.itemCell}> </Text><Text style={styles.qtyCell}>Qty</Text><Text style={styles.priceCell}>Price</Text><Text style={styles.totalCell}>Amount</Text>
        </View>
        {document.items.map((item, index) => {
          const photo = item.image_url ? images.get(item.image_url) : undefined;
          const variant = [item.color_name, item.size_label ? `${item.size_system ?? ""} ${item.size_label}`.trim() : null].filter(Boolean).join(" · ");
          return <View key={index} style={styles.row} wrap={false}>
            <View style={styles.photoCell}>{photo ? <Image src={photo} style={styles.photo} />
              : <View style={styles.swatchBox}><View style={[styles.swatch, { backgroundColor: item.color_hex ?? well }]} /></View>}</View>
            <View style={styles.itemCell}><Text style={styles.strong}>{item.name}</Text>{variant ? <Text style={styles.variant}>{variant}</Text> : null}</View>
            <Text style={styles.qtyCell}>{item.quantity}</Text>
            <Text style={styles.priceCell}>{formatKes(item.unit_price)}</Text>
            <Text style={styles.totalCell}>{formatKes(item.line_total)}</Text>
          </View>;
        })}
        <View style={styles.totals} wrap={false}>
          <View style={styles.totalLine}><Text>Subtotal</Text><Text>{formatKes(document.subtotal)}</Text></View>
          {/* Standard PDF fonts lack U+2212, so the discount uses an ASCII minus. */}
          {document.discount_amount > 0 ? <View style={styles.totalLine}><Text>Discount</Text><Text>-{formatKes(document.discount_amount)}</Text></View> : null}
          <View style={styles.grandTotal}><Text style={styles.strong}>{quote ? "Quoted total" : "Total paid"}</Text><Text style={styles.grandValue}>{formatKes(document.total)}</Text></View>
        </View>
        {quote ? <Text style={styles.note}>Quotation only. Availability and pricing are confirmed at purchase.</Text> : null}
      </View>
      <View style={styles.footer} fixed>
        <Text style={styles.thanks}>{quote ? "Something beautiful is waiting for you." : "Thank you - karibu tena."}</Text>
        <Text>{SHOP_ADDRESS_LINES.join(", ")}</Text>
        <Text>Tel {SHOP_PHONE} · {SHOP_WEBSITE}</Text>
      </View>
    </Page>
  </Document>;
}
