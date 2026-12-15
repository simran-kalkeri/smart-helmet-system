import { NextResponse } from "next/server";
import { fetchAccidents, toAlert } from "@/lib/helmet-server";

export const dynamic = "force-dynamic";

export async function GET() {
    try {
        const accidents = await fetchAccidents();
        return NextResponse.json({ count: accidents.map(toAlert).filter((a) => a.isActive).length });
    } catch {
        return NextResponse.json({ count: 0 }, { status: 502 });
    }
}
