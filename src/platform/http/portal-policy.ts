/* What a page of the staff portal may load, run and reach: its own server, and nothing else. A
   script that got into a page does not run, and one that came with the app's own packages can
   send what the page shows nowhere else: not as a request, a picture, a form, a frame or a script. */

/** The request header in which src/proxy.ts hands the page its nonce. */
export const NONCE_HEADER = "x-nonce";

/**
 * The portal's Content-Security-Policy. The proxy gives every page a new nonce, and an inline
 * script runs only with it. Without a nonce, as on an answer the proxy did not see, none runs.
 * There is no 'strict-dynamic': it would let the app's scripts load others from any server.
 */
export function portalPolicy(nonce: string | null): string {
  const own = nonce === null ? [] : [`'nonce-${nonce}'`];
  // React's development build rebuilds server errors with eval, and Next.js draws its error overlay.
  const isDevelopment = process.env.NODE_ENV === "development";
  const directives = {
    "default-src": ["'self'"],
    "script-src": ["'self'", ...own, ...(isDevelopment ? ["'unsafe-eval'"] : [])],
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
