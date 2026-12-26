import { getDb } from "./db.ts";

const INTERNAL_ERROR =
  /LLM path failed|LLM request failed|deterministic planner|RESOURCE_EXHAUSTED|exceeded your current quota|Internal server error|No LLM key configured|LLM returned no message|UNAUTHENTICATED|stack trace|ECONNREFUSED|AbortError|fetch failed/i;

export function friendlyToolError(data: unknown, fallback: string): string {
  const raw =
    data && typeof data === "object" && "error" in data
      ? String((data as { error?: unknown }).error ?? "")
      : typeof data === "string"
        ? data
        : "";
  if (!raw || INTERNAL_ERROR.test(raw) || /unknown error/i.test(raw)) return fallback;
  return raw.replace(/\s*\(R\d+\)/g, "").replace(/\bconf_[a-z0-9]+\b/gi, "this preview");
}

function catalogueName(kind: "dish" | "restaurant", id: string): string | null {
  try {
    const table = kind === "dish" ? "dishes" : "restaurants";
    const row = getDb().prepare(`SELECT name FROM ${table} WHERE id = ?`).get(id) as { name: string } | undefined;
    return row?.name ?? null;
  } catch {
    return null;
  }
}

function replaceCatalogueCodes(text: string): string {
  return text
    .replace(/\bD\d{4}\b/g, (id) => catalogueName("dish", id) ?? "that dish")
    .replace(/\bR\d{3}\b/g, (id) => catalogueName("restaurant", id) ?? "that restaurant");
}

export function sanitizeChatReply(reply: string): string {
  const cleaned = replaceCatalogueCodes(
    String(reply ?? "")
      .replace(/\n*\(The LLM path failed, so I used the deterministic planner\.\)\s*/gi, "")
      .split("\n")
      .filter((line) => !INTERNAL_ERROR.test(line))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  );
  if (!cleaned || INTERNAL_ERROR.test(cleaned)) {
    return "I could not complete that just now. Please try again.";
  }
  return cleaned;
}

export function publicTraceResult(result: unknown, isError: boolean): unknown {
  if (isError) return { error: friendlyToolError(result, "could not complete") };
  if (result && typeof result === "object" && "confirmation_id" in result) {
    const { confirmation_id: _confirmationId, ...rest } = result as Record<string, unknown>;
    return { ...rest, confirmation_ready: true };
  }
  return result;
}
