import { getStaffSession } from "@/lib/auth/session";
import { countOpenWebOrders } from "@/lib/orders/queries";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

/** The navigation badge: orders staff still have to act on. */
export async function GET() {
  if (!(await getStaffSession())) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers });
  }
  try {
    return Response.json({ open: await countOpenWebOrders() }, { headers });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503, headers });
  }
}
