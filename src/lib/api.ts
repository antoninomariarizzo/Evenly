import { auth } from "./auth";
export const webOrigin =
  process.env.EXPO_PUBLIC_WEB_URL || "http://localhost:8081";
const base = process.env.EXPO_PUBLIC_API_URL || "http://localhost:8787";
export class RequestError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  body?: unknown,
  expectedUserId?: string,
): Promise<T> {
  const user = auth.currentUser;
  if (!user || (expectedUserId && user.uid !== expectedUserId))
    throw new RequestError("Sign in required", 401);
  const token = await user.getIdToken();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(base + "/api" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Evenly-Snapshot": "3",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const value = await response.json();
    if (!response.ok)
      throw new RequestError(value.error || "Request failed", response.status);
    return value as T;
  } finally {
    clearTimeout(timer);
  }
}
