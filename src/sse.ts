import type { ServerWireMessage } from "./protocol";
import { decodeServerWireJsonSync, encodeServerWireJsonSync } from "./protocol";

export interface SseStreamReader {
  read(): Promise<{
    readonly done: boolean;
    readonly value?: Uint8Array | undefined;
  }>;
  releaseLock(): void;
}

export interface SseByteStream {
  getReader(): SseStreamReader;
}

/** Adapts a native ReadableStream default reader to the decoder's minimal shape. */
export function toSseByteStream(
  stream: ReadableStream<Uint8Array>,
): SseByteStream {
  return {
    getReader: () => {
      const reader = stream.getReader();
      return {
        read: () => reader.read(),
        releaseLock: () => reader.releaseLock(),
      };
    },
  };
}

/** Encodes one server message as an SSE event with a revision-aware ID. */
export function encodeSseMessage(message: ServerWireMessage): string {
  const data = encodeServerWireJsonSync(message);
  const id = sseMessageId(message);

  return `${id === undefined ? "" : `id: ${id}\n`}event: ${message.type}\ndata: ${data}\n\n`;
}

/** Decodes a byte stream containing SSE frames, including split UTF-8 chunks. */
export async function* decodeSseMessages(
  stream: SseByteStream,
): AsyncGenerator<ServerWireMessage> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const frames = takeCompleteFrames(buffer);
      buffer = frames.remainder;

      for (const frame of frames.completed) {
        const message = decodeSseFrame(frame);

        if (message !== undefined) {
          yield message;
        }
      }
    }

    buffer += decoder.decode();

    if (buffer.length > 0) {
      const message = decodeSseFrame(buffer);

      if (message !== undefined) {
        yield message;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function takeCompleteFrames(buffer: string): {
  readonly completed: string[];
  readonly remainder: string;
} {
  const completed: string[] = [];
  let remainder = buffer;
  let boundary = findFrameBoundary(remainder);

  while (boundary !== undefined) {
    completed.push(remainder.slice(0, boundary.index));
    remainder = remainder.slice(boundary.index + boundary.length);
    boundary = findFrameBoundary(remainder);
  }

  return { completed, remainder };
}

function findFrameBoundary(
  buffer: string,
): { readonly index: number; readonly length: number } | undefined {
  const lfBoundary = buffer.indexOf("\n\n");
  const crlfBoundary = buffer.indexOf("\r\n\r\n");

  if (lfBoundary < 0 && crlfBoundary < 0) {
    return undefined;
  }

  if (crlfBoundary >= 0 && (crlfBoundary < lfBoundary || lfBoundary < 0)) {
    return { index: crlfBoundary, length: 4 };
  }

  return { index: lfBoundary, length: 2 };
}

function decodeSseFrame(frame: string): ServerWireMessage | undefined {
  const data: string[] = [];

  for (const line of frame.split(/\r?\n/)) {
    if (line.length === 0 || line.startsWith(":")) {
      continue;
    }

    if (line.startsWith("data:")) {
      const value = line.slice(5);
      data.push(value.startsWith(" ") ? value.slice(1) : value);
    }
  }

  if (data.length === 0) {
    return undefined;
  }

  return decodeServerWireJsonSync(data.join("\n"));
}

function sseMessageId(message: ServerWireMessage): string | undefined {
  switch (message.type) {
    case "snapshot":
      return `${message.generation}:snapshot:${message.snapshot.revision}`;
    case "mutations":
      return `${message.generation}:mutations:${message.commit.revision}`;
    case "event-ack":
      return `${message.generation}:ack:${message.eventId}`;
    case "error":
      return undefined;
  }
}
