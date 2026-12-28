/* The two cookies the portal sets. Each holds a random handle and nothing else; what the handle
   stands for stays in the server's own store. In a deployed environment the `__Host-` prefix makes
   the browser itself refuse a copy set by another host, over HTTP or for one path. */

const SECURE = process.env.NODE_ENV === "production";
const named = (name: string) => (SECURE ? `__Host-${name}` : name);

/** A finished sign-in. */
export const SESSION_COOKIE = named("wgi-portal-session");
/** A sign-in or a password setup that is still on its way. */
export const PROGRESS_COOKIE = named("wgi-portal-progress");

/** A zero age removes the cookie, which the browser accepts only with the same attributes. */
export const sessionCookie = (maxAge: number) =>
  ({ httpOnly: true, secure: SECURE, sameSite: "lax", path: "/", maxAge }) as const;

export const progressCookie = (maxAge: number) =>
  ({ httpOnly: true, secure: SECURE, sameSite: "strict", path: "/", maxAge }) as const;
