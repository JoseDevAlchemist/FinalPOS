import { getStaffSession } from "@/lib/auth/session";
import { listWebOrders } from "@/lib/orders/queries";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

/** The Orders page reloads its list here when a Realtime change arrives. */
export async function GET() {
  if (!(await getStaffSession())) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers });
  }
  try {
    return Response.json(await listWebOrders(), { headers });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503, headers });
  }
}
