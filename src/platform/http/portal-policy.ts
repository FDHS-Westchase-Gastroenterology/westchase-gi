/* What a page of the staff portal may load, run and reach: its own server, and nothing else. So a
   script that got into a page somehow has nowhere to send what the page shows. */

/** The request header in which src/proxy.ts hands the page its nonce. */
export const NONCE_HEADER = "x-nonce";

/**
 * The portal's Content-Security-Policy. The proxy gives every page a new nonce, and only a script
 * that carries it runs, with what that script loads itself. Without a nonce, as on an answer the
 * proxy did not see, no inline script runs at all.
 */
export function portalPolicy(nonce: string | null): string {
  const own = nonce === null ? [] : [`'nonce-${nonce}'`];
  // React's development build rebuilds server errors with eval, and Next.js draws its error overlay.
  const isDevelopment = process.env.NODE_ENV === "development";
  const scripts = [...own, "'strict-dynamic'", ...(isDevelopment ? ["'unsafe-eval'"] : [])];
  const directives = {
    "default-src": ["'self'"],
    "script-src": nonce === null ? ["'self'"] : scripts,
    "script-src-attr": ["'none'"],
    "style-src-elem": ["'self'", ...(isDevelopment ? ["'unsafe-inline'"] : own)],
    // React writes a style attribute wherever a component has a measured size or place.
    "style-src-attr": ["'unsafe-inline'"],
    // The code an authenticator app scans is a data: image.
    "img-src": ["'self'", "data:"],
    "font-src": ["'self'"],
    "connect-src": ["'self'"],
    "form-action": ["'self'"],
    "frame-src": ["'none'"],
    "worker-src": ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives)
    .map(([directive, sources]) => [directive, ...sources].join(" "))
    .join("; ");
}
