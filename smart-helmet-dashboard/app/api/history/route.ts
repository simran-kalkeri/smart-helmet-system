import { NextResponse } from "next/server";
import { fetchAccidents, toHistoryItem } from "@/lib/helmet-server";

export const dynamic = "force-dynamic";

export async function GET() {
    try {
        const accidents = await fetchAccidents();
        return NextResponse.json(accidents.map(toHistoryItem));
    } catch (error) {
        console.error("Could not reach the helmet server:", error);
        return NextResponse.json([], { status: 502 });
    }
}
