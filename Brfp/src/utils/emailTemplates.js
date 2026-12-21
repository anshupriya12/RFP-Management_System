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

const COMPARATOR_TEXT = { '>=': 'at least', '<=': 'at most', '=': 'exactly', includes: 'includes' };

// "RAM: at least 32 GB" from a structured requirement, or its description alone.
function requirementTarget(r) {
  if (!r.comparator || r.target_value === null || r.target_value === undefined) return '';
  return [COMPARATOR_TEXT[r.comparator], formatValue(r.target_value), r.unit].filter(Boolean).join(' ');
}

const cell = 'padding:10px;border:1px solid #e5e7eb;vertical-align:top;';

// The RFP email, built from the approved RFP in the database (services/rfpWorkflow.loadRfp):
// reference, title, deadline, sections and requirements. The budget is internal and not sent.
// Every value comes from the buyer or the AI, so everything is escaped.
function buildRfpEmailTemplate(vendorName, rfp) {
  const sectionsHtml = (rfp.sections || [])
    .filter((s) => s.content)
    .map(
      (s) => `
              <h3 style="font-size:16px;color:#1f2937;margin:24px 0 8px;">${escapeHtml(s.title)}</h3>
              <p style="font-size:14px;color:#555;line-height:1.6;white-space:pre-line;margin:0;">${escapeHtml(s.content)}</p>`
    )
    .join('');

  const requirementRows = (rfp.requirements || [])
    .map(
      (r) => `
                <tr>
                  <td style="${cell}">${escapeHtml(r.description)}</td>
                  <td style="${cell}">${escapeHtml(requirementTarget(r))}</td>
                  <td style="${cell}">${r.is_mandatory ? 'Mandatory' : 'Optional'}</td>
                </tr>`
    )
    .join('');
  const requirementsHtml = requirementRows
    ? `
              <h3 style="font-size:16px;color:#1f2937;margin:24px 0 8px;">Requirements</h3>
              <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;color:#444;">
                <tr style="background:#f1f5f9;">
                  <th style="${cell}text-align:left;">Requirement</th>
                  <th style="${cell}text-align:left;">Target</th>
                  <th style="${cell}text-align:left;">Type</th>
                </tr>${requirementRows}
              </table>`
    : '';

  const deadline = rfp.submission_deadline
    ? `<p style="font-size:15px;color:#333;"><strong>Submission deadline:</strong> ${escapeHtml(rfp.submission_deadline)}</p>`
    : '';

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

              <p style="font-size:15px;color:#333;margin:0;">
                <strong>${escapeHtml(rfp.reference || '')}: ${escapeHtml(rfp.title || '')}</strong>
              </p>
              ${deadline}
              ${sectionsHtml}
              ${requirementsHtml}

              <p style="font-size:15px;color:#555;line-height:1.6;">
                Please reply to this email with your proposal, quoting the reference above.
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
