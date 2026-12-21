// Every value placed in the email comes from users, vendors or the AI, so it is escaped.
function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Turns an RFP value from the AI's JSON into plain text: lists become comma-separated,
// nested objects become "key: value; key: value".
function formatValue(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(formatValue).filter(Boolean).join(', ');
  if (typeof value === 'object') {
    return Object.entries(value)
      .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${formatValue(v)}`)
      .join('; ');
  }
  return String(value);
}

function buildRfpEmailTemplate(vendorName, rfpData) {
  const fieldsHtml = Object.entries(rfpData || {})
    .map(
      ([key, value]) => `
        <tr>
          <td style="padding:10px;font-weight:600;color:#444;">
            ${escapeHtml(key.replace(/_/g, ' '))}
          </td>
          <td style="padding:10px;color:#555;">
            ${escapeHtml(formatValue(value))}
          </td>
        </tr>
      `
    )
    .join('');

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>Request For Proposal</title>
</head>

<body style="margin:0;padding:0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;">

  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8;padding:30px 0;">
    <tr>
      <td align="center">

        <!-- Main Card -->
        <table width="600" cellpadding="0" cellspacing="0"
          style="background:#ffffff;border-radius:10px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.1);">

          <!-- Header -->
          <tr>
            <td style="background:#2563eb;color:white;padding:25px;text-align:center;">
              <h1 style="margin:0;font-size:24px;">AI Procurement Platform</h1>
              <p style="margin:5px 0 0;font-size:14px;">
                Request For Proposal
              </p>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding:30px;">

              <p style="font-size:16px;color:#333;">
                Hello <strong>${escapeHtml(vendorName)}</strong>,
              </p>

              <p style="font-size:15px;color:#555;line-height:1.6;">
                You are invited to submit your proposal for the following
                procurement request. Please review the details below.
              </p>

              <!-- RFP Table -->
              <table width="100%" cellpadding="0" cellspacing="0"
                style="border-collapse:collapse;margin:20px 0;">

                <tr style="background:#f1f5f9;">
                  <th style="padding:12px;text-align:left;border:1px solid #e5e7eb;">
                    Field
                  </th>
                  <th style="padding:12px;text-align:left;border:1px solid #e5e7eb;">
                    Value
                  </th>
                </tr>

                ${fieldsHtml}

              </table>

              <p style="font-size:15px;color:#555;line-height:1.6;">
                Kindly submit your proposal within the specified timeline.
                If you have any questions, feel free to contact us.
              </p>


              <p style="font-size:14px;color:#666;">
                Regards,<br/>
                <strong>AI Procurement Team</strong>
              </p>

            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background:#f8fafc;padding:15px;text-align:center;font-size:12px;color:#888;">
              © ${new Date().getFullYear()} AI Procurement Platform. All rights reserved.
            </td>
          </tr>

        </table>

      </td>
    </tr>
  </table>

</body>
</html>
`;
}

module.exports = {
  buildRfpEmailTemplate,
  escapeHtml,
  formatValue,
};
