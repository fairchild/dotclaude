/** The pages this Worker writes itself: sign-in and review. No script runs on them. */

export const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export function page(title: string, body: string, status = 200, headers = new Headers()): Response {
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  if (!headers.has("Referrer-Policy")) headers.set("Referrer-Policy", "no-referrer");
  // No form-action: browsers would apply it to the redirect that leaves for sign-in.
  headers.set("Content-Security-Policy", "default-src 'none'; style-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'");
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><title>${escape(title)}</title><link rel="stylesheet" href="/library.css"></head>
<body><main class="consent"><header><p class="eyebrow">skills.cloudcompute.com</p><h1>${escape(title)}</h1></header>${body}</main></body></html>`, { status, headers });
}

export const redirect = (location: string, headers = new Headers()) => {
  headers.set("Location", location);
  return new Response(null, { status: 302, headers });
};
