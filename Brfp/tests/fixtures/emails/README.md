Sample vendor emails for the mail-ingestion tests (tests/integration/mailSync.test.js).
All reply to the RFP whose Message-ID is <rfp-1@buyer.example>. Line endings are CRLF, as
in real email (see .gitattributes in this folder).

- gmail-reply.eml: multipart, quoted-printable, a wrapped "On … wrote:" header, and a
  sentence starting "On delivery" that must be kept.
- outlook-reply.eml: an Outlook "From:/Sent:" quote block.
- html-only.eml: no text part; mailparser derives the text.
- non-english.eml: 8-bit UTF-8 (€, ü, é, ₹) and encoded headers.
- forwarded.eml: a forward without thread headers (not a reply; ignored).
- unrelated.eml: a reply to some other email (ignored).
- no-message-id.eml: no Message-ID header; stored under a hash of the email.
