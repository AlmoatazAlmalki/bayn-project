// Incremental parser for the JSON server-sent events emitted by our edge functions.

export type ServerEvent = { type: string; [key: string]: unknown };

export function createSSEParser(onEvent: (e: ServerEvent) => void) {
  let buffer = "";
  return {
    push(chunk: string) {
      buffer += chunk.replace(/\r\n/g, "\n");
      let idx: number;
      while ((idx = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const data = block
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart())
          .join("\n");
        if (!data) continue;
        try {
          const parsed = JSON.parse(data);
          if (parsed && typeof parsed.type === "string") onEvent(parsed);
        } catch {
          /* ignore malformed block */
        }
      }
    },
    /** Remaining unterminated text (should be empty at the end of a stream). */
    rest() {
      return buffer;
    },
  };
}
