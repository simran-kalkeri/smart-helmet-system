import { NextResponse } from "next/server";
import { HELMET_SERVER_URL } from "@/lib/helmet-server";

// Forwards a simulated crash outcome to the helmet server, which logs it (source
// SIMULATION) and, for a confirmed crash, sends the emergency email marked as a test.
export async function POST(request: Request) {
    const body = await request.json().catch(() => ({}));
    const outcome = body.outcome;
    if (outcome !== "confirmed" && outcome !== "cancelled") {
        return NextResponse.json({ success: false, error: "outcome must be 'confirmed' or 'cancelled'" }, { status: 400 });
    }
    const location =
        typeof body.latitude === "number" && typeof body.longitude === "number"
            ? { latitude: body.latitude, longitude: body.longitude }
            : undefined;
    try {
        const res = await fetch(`${HELMET_SERVER_URL}/api/simulate`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ outcome, location }),
        });
        const data = await res.json();
        return NextResponse.json({ success: res.ok, record: data.record }, { status: res.status });
    } catch (error) {
        console.error("Could not reach the helmet server:", error);
        return NextResponse.json({ success: false, error: "Helmet server unreachable" }, { status: 502 });
    }
}
