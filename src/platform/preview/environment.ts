/** Vercel sets these on the server at build time and at request time. Neither a request header,
 * a branch name nor APP_ENV can turn a normal deployment into a demo. */
export const isVercelPreview = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env.VERCEL === "1" &&
  env.VERCEL_ENV === "preview" &&
  (env.VERCEL_TARGET_ENV === undefined || env.VERCEL_TARGET_ENV === "preview");
