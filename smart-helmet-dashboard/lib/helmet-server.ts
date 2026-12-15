// Server-side access to the helmet server's accident log. Every dashboard page reads the
// same records through these helpers, so alerts, history, analytics and notifications
// always agree with what the server logged.

export const HELMET_SERVER_URL =
    process.env.HELMET_SERVER_URL || process.env.NEXT_PUBLIC_HELMET_SERVER_URL || "http://localhost:3001";

const RIDER_NAME = process.env.RIDER_NAME || "Rider";

export type AccidentRecord = {
    id: string;
    helmetId: string;
    source: string;
    severity: "high" | "low";
    status: "Confirmed" | "Cancelled";
    isCancelled: boolean;
    gForce: number | null;
    tilt: number | null;
    acceleration: { x: number | null; y: number | null; z: number | null } | null;
    confidence: number | null;
    location: { latitude: number; longitude: number } | null;
    timestamp: number;
    emailStatus: "sent" | "not_sent" | "not_configured" | "failed";
};

export async function fetchAccidents(): Promise<AccidentRecord[]> {
    const res = await fetch(`${HELMET_SERVER_URL}/api/accidents`, { cache: "no-store" });
    if (!res.ok) throw new Error(`helmet server returned ${res.status}`);
    const data = await res.json();
    return (data.accidents || []).slice().sort((a: AccidentRecord, b: AccidentRecord) => b.timestamp - a.timestamp);
}

const formatTime = (ms: number) =>
    new Date(ms).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

const formatLocation = (loc: AccidentRecord["location"]) =>
    loc ? `${loc.latitude.toFixed(4)}, ${loc.longitude.toFixed(4)}` : "Unknown";

export function accidentStats(records: AccidentRecord[]) {
    const high = records.filter((r) => r.severity === "high").length;
    const low = records.filter((r) => r.severity === "low").length;
    return { total: records.length, highSeverity: high, lowSeverity: low, falseAlarms: low, confirmed: high };
}

export function toAlert(r: AccidentRecord) {
    const hoursSince = (Date.now() - r.timestamp) / 3_600_000;
    return {
        id: r.id,
        riderName: RIDER_NAME,
        helmetId: r.helmetId,
        timestamp: formatTime(r.timestamp),
        timestampMs: r.timestamp,
        location: formatLocation(r.location),
        latitude: r.location ? String(r.location.latitude) : "",
        longitude: r.location ? String(r.location.longitude) : "",
        severity: r.severity,
        isCancelled: r.isCancelled,
        isActive: hoursSince < 24,
        hoursSinceAccident: Math.floor(hoursSince),
        source: r.source,
    };
}

export function toHistoryItem(r: AccidentRecord) {
    return {
        id: r.id,
        rider: RIDER_NAME,
        deviceId: r.helmetId,
        time: formatTime(r.timestamp),
        gps: formatLocation(r.location),
        impact: r.gForce ?? 0,
        forwarded: r.emailStatus === "sent",
        cancelled: r.isCancelled,
    };
}

const EMAIL_REASON: Record<AccidentRecord["emailStatus"], string> = {
    sent: "",
    not_sent: "Not sent for cancelled alerts",
    not_configured: "Email not configured on the server",
    failed: "Sending failed",
};

export function toNotification(r: AccidentRecord) {
    const high = r.severity === "high";
    return {
        id: r.id,
        type: high ? "crash" : "false_alarm",
        title: high ? "Crash detected, no response" : "Impact detected, alert cancelled",
        message: high
            ? `${RIDER_NAME} did not cancel within 10 seconds. Emergency contacts should check on them.`
            : `${RIDER_NAME} pressed the helmet button to cancel the alert.`,
        timestamp: formatTime(r.timestamp),
        read: false,
        severity: r.severity,
        location: formatLocation(r.location),
        channels: {
            email: r.emailStatus === "sent" ? { sent: true } : { sent: false, reason: EMAIL_REASON[r.emailStatus] || r.emailStatus },
            sms: { sent: false, reason: "Not configured" },
            telegram: { sent: false, reason: "Not configured" },
        },
    };
}
