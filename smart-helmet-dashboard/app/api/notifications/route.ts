import { NextResponse } from "next/server";
import { fetchAccidents, toNotification } from "@/lib/helmet-server";

export const dynamic = "force-dynamic";

export async function GET() {
    try {
        const accidents = await fetchAccidents();
        return NextResponse.json(accidents.map(toNotification));
    } catch (error) {
        console.error("Could not reach the helmet server:", error);
        return NextResponse.json([], { status: 502 });
    }
}
