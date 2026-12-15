import type { ServerResponse } from 'node:http';

export function setDocumentRestrictions(res: ServerResponse) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), display-capture=(), usb=(), serial=(), hid=(), payment=()');
}

// The same bytes can be fetched as data, embedded, streamed, or opened in a
// top-level tab. Always constrain the document, including SVG/XML and range
// responses. Keep relative resources, the scoped base and downloads usable.
export function setRawProjectHeaders(res: ServerResponse) {
  setDocumentRestrictions(res);
  res.setHeader('Content-Security-Policy',
    "sandbox allow-scripts allow-forms allow-downloads; object-src 'none'; form-action 'none'; base-uri 'self'");
}
