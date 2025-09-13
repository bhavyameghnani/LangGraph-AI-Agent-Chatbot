// src/api.js
const API_BASE = process.env.REACT_APP_API_BASE || "http://localhost:5005";

export async function listThreads() {
  const res = await fetch(`${API_BASE}/api/threads`);
  return res.json();
}

export async function createThread() {
  const res = await fetch(`${API_BASE}/api/create_thread`, { method: "POST" });
  return res.json();
}

export async function loadConversation(threadId) {
  const res = await fetch(`${API_BASE}/api/load/${threadId}`);
  return res.json();
}

/**
 * Stream message from backend.
 * onChunk receives a string for each chunk.
 * Returns a Promise that resolves when stream finishes.
 */
export async function streamMessage({ threadId, message, onChunk }) {
  const res = await fetch(`${API_BASE}/api/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ thread_id: threadId, message }),
  });

  if (!res.body) {
    throw new Error("No streaming body from server");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let done = false;
  let buffer = "";

  while (!done) {
    const { value, done: rdone } = await reader.read();
    done = rdone;
    if (value) {
      buffer += decoder.decode(value, { stream: true });

      // process lines (we yield JSON lines in backend)
      let lines = buffer.split("\n");
      buffer = lines.pop(); // last line might be incomplete
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const obj = JSON.parse(line);
          if (obj.chunk) {
            onChunk(obj.chunk);
          } else if (obj.done) {
            // done marker
          }
        } catch (e) {
          // fallback: raw text
          onChunk(line);
        }
      }
    }
  }

  // if leftover buffer
  if (buffer.trim()) {
    try {
      const obj = JSON.parse(buffer);
      if (obj.chunk) onChunk(obj.chunk);
    } catch (e) {
      onChunk(buffer);
    }
  }
}
