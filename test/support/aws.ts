/**
 * Fictional AWS keys for this process, and none of the ones on this computer: the SDK would prefer
 * a profile of the person running the tests to anything a test sets.
 */
export function onlyFictionalAws(): void {
  Reflect.deleteProperty(process.env, "AWS_PROFILE");
  Object.assign(process.env, {
    AWS_REGION: "us-east-1",
    AWS_ACCESS_KEY_ID: "fictional-access-key",
    AWS_SECRET_ACCESS_KEY: "fictional-secret-key",
    AWS_CONFIG_FILE: "/dev/null",
    AWS_SHARED_CREDENTIALS_FILE: "/dev/null",
  });
}
