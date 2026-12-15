import { NextResponse } from "next/server";
import { accidentStats, fetchAccidents } from "@/lib/helmet-server";

export const dynamic = "force-dynamic";

export async function GET() {
    try {
        const accidents = await fetchAccidents();
        return NextResponse.json({ success: true, accidents, stats: accidentStats(accidents) });
    } catch (error) {
        console.error("Could not reach the helmet server:", error);
        return NextResponse.json({ success: false, accidents: [], stats: accidentStats([]) }, { status: 502 });
    }
}
