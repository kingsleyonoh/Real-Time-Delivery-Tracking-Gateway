import { createClient } from "redis";
import { trackingEventsStreamName } from "@/events/stream.js";

export type RedisStreamTrimmerClient = {
  isOpen?: boolean;
  connect?: () => Promise<unknown>;
  quit?: () => Promise<unknown>;
  sendCommand: (command: string[]) => Promise<unknown>;
};

export type TrimTrackingEventsStreamOptions = {
  client?: RedisStreamTrimmerClient;
  redisUrl?: string;
  streamName?: string;
  maxLength: number;
};

export type TrimTrackingEventsStreamResult = {
  streamName: string;
  maxLength: number;
  trimmedCount: number;
};

function parseTrimmedCount(reply: unknown): number {
  if (typeof reply === "number") {
    return reply;
  }

  if (typeof reply === "bigint") {
    return Number(reply);
  }

  if (typeof reply === "string") {
    return Number.parseInt(reply, 10);
  }

  return 0;
}

export async function trimTrackingEventsStream(
  options: TrimTrackingEventsStreamOptions
): Promise<TrimTrackingEventsStreamResult> {
  const streamName = options.streamName ?? trackingEventsStreamName;
  const client = options.client ?? createClient({ url: options.redisUrl });
  const ownsClient = options.client === undefined;

  if (client.isOpen === false && client.connect) {
    await client.connect();
  }

  try {
    const reply = await client.sendCommand([
      "XTRIM",
      streamName,
      "MAXLEN",
      String(options.maxLength)
    ]);

    return { streamName, maxLength: options.maxLength, trimmedCount: parseTrimmedCount(reply) };
  } finally {
    if (ownsClient && client.isOpen !== false && client.quit) {
      await client.quit();
    }
  }
}
