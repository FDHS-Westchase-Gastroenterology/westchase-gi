export const REQUEST_LOCATIONS = ["any", "tampa", "lutz"] as const;
export type RequestLocation = (typeof REQUEST_LOCATIONS)[number];
