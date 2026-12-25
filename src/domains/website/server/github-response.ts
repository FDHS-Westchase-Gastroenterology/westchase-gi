import "server-only";

import { jsonSchema } from "@/platform/json";
import type { Json } from "@/platform/json";

export class GitHubApiError extends Error {
  readonly status: number | null;
  readonly kind: "provider" | "invalid_response";

  constructor(status: number | null, kind: "provider" | "invalid_response" = "provider") {
    super("GitHub API request failed");
    this.status = status;
    this.kind = kind;
  }
}

export async function readGitHubResponse(
  response: Response,
): Promise<{ status: number; data: Json }> {
  if (!response.ok) throw new GitHubApiError(response.status);
  if (response.status === 204) return { status: response.status, data: null };

  const body = await response.text();
  if (!body) return { status: response.status, data: null };

  try {
    return { status: response.status, data: jsonSchema.parse(JSON.parse(body)) };
  } catch {
    throw new GitHubApiError(null, "invalid_response");
  }
}
