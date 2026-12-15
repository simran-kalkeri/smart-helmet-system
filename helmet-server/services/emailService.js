/**
 * Emergency email via Gmail (Nodemailer). Configure EMAIL_USER, EMAIL_PASS (a Gmail
 * app password) and EMAIL_TO (comma-separated recipients) in .env.
 */
const nodemailer = require('nodemailer');

function isEmailConfigured() {
    return Boolean(process.env.EMAIL_USER && process.env.EMAIL_PASS && process.env.EMAIL_TO);
}

const fmt = (value, digits, unit) => (typeof value === 'number' ? `${value.toFixed(digits)}${unit}` : 'not reported');

function row(label, value) {
    return `<tr><td style="padding:6px 12px 6px 0;color:#666"><strong>${label}</strong></td><td style="padding:6px 0;color:#222">${value}</td></tr>`;
}

function buildEmail(record) {
    const simulated = record.source === 'SIMULATION';
    const when = new Date(record.timestamp).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium',
    });
    const loc = record.location;
    const mapLink = loc ? `https://www.google.com/maps?q=${loc.latitude},${loc.longitude}` : null;

    const subject = `${simulated ? '[SIMULATION] ' : ''}Crash alert: helmet ${record.helmetId} did not respond`;
    const html = `
<div style="font-family:Arial,sans-serif;max-width:600px;padding:20px;border:1px solid #e2e8f0;border-radius:8px">
  <h2 style="color:#dc2626;margin-top:0">${simulated ? 'Simulated crash alert' : 'Crash detected, no response from the rider'}</h2>
  <p style="font-size:15px;color:#333">${simulated
        ? 'This alert was triggered from the dashboard to test the alert chain. No crash happened.'
        : 'The helmet detected a crash and nobody pressed the cancel button within 10 seconds. Please contact the rider or call emergency services.'}</p>
  <table style="border-collapse:collapse">
    ${row('Helmet', record.helmetId)}
    ${row('Time', when)}
    ${row('Peak impact', fmt(record.gForce, 2, ' g'))}
    ${row('Helmet tilt', fmt(record.tilt, 1, '°'))}
    ${row('Detected by', record.source)}
    ${row('Location', loc ? `${loc.latitude.toFixed(6)}, ${loc.longitude.toFixed(6)}` : 'not available')}
  </table>
  ${mapLink ? `<p style="margin-top:20px"><a href="${mapLink}" style="background:#dc2626;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">Open location in Google Maps</a></p>` : ''}
  <p style="color:#6b7280;font-size:12px;margin-top:24px">Automated alert from the Smart Helmet system.</p>
</div>`;
    return { subject, html };
}

/** Returns 'sent', 'not_configured' or 'failed'. */
async function sendAccidentEmail(record) {
    if (!isEmailConfigured()) {
        console.log('Email not configured (EMAIL_USER, EMAIL_PASS, EMAIL_TO); alert logged only');
        return 'not_configured';
    }
    try {
        const transporter = nodemailer.createTransport({
            service: 'gmail',
            auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
        });
        const { subject, html } = buildEmail(record);
        await transporter.sendMail({
            from: `"Smart Helmet System" <${process.env.EMAIL_USER}>`,
            to: process.env.EMAIL_TO,
            subject,
            html,
        });
        console.log('Emergency email sent');
        return 'sent';
    } catch (error) {
        console.error('Email send failed:', error.message);
        return 'failed';
    }
}

module.exports = { sendAccidentEmail, buildEmail, isEmailConfigured };
