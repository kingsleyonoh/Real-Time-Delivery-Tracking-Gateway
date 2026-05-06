import { createClient } from "redis";

export type RedisSetClient = {
  isOpen?: boolean;
  connect?: () => Promise<unknown>;
  quit?: () => Promise<unknown>;
  sAdd: (key: string, members: string | string[]) => Promise<number>;
  sRem: (key: string, members: string | string[]) => Promise<number>;
  sMembers: (key: string) => Promise<string[]>;
  del: (key: string | string[]) => Promise<number>;
};

export type SubscriptionRegistry = {
  subscribe: (connectionId: string, trackingNumbers: string[]) => Promise<void>;
  unsubscribe: (connectionId: string, trackingNumbers: string[]) => Promise<void>;
  removeConnection: (connectionId: string) => Promise<string[]>;
  getTrackingNumbers: (connectionId: string) => Promise<string[]>;
  getConnectionIds: (trackingNumber: string) => Promise<string[]>;
  close: () => Promise<void>;
};

export type CreateRedisSubscriptionRegistryOptions = {
  client?: RedisSetClient;
  redisUrl?: string;
};

function subscriptionKey(connectionId: string): string {
  return `ws:subscriptions:${connectionId}`;
}

function trackingKey(trackingNumber: string): string {
  return `ws:tracking:${trackingNumber}`;
}

async function ensureConnected(client: RedisSetClient): Promise<void> {
  if (client.isOpen === false && client.connect) {
    await client.connect();
  }
}

export function createRedisSubscriptionRegistry(
  options: CreateRedisSubscriptionRegistryOptions = {}
): SubscriptionRegistry {
  const client = options.client ?? createClient({ url: options.redisUrl });
  const ownsClient = options.client === undefined;

  return {
    async subscribe(connectionId: string, trackingNumbers: string[]): Promise<void> {
      await ensureConnected(client);
      await client.sAdd(subscriptionKey(connectionId), trackingNumbers);
      await Promise.all(
        trackingNumbers.map((trackingNumber) => client.sAdd(trackingKey(trackingNumber), connectionId))
      );
    },

    async unsubscribe(connectionId: string, trackingNumbers: string[]): Promise<void> {
      await ensureConnected(client);
      await client.sRem(subscriptionKey(connectionId), trackingNumbers);
      await Promise.all(
        trackingNumbers.map((trackingNumber) => client.sRem(trackingKey(trackingNumber), connectionId))
      );
    },

    async removeConnection(connectionId: string): Promise<string[]> {
      await ensureConnected(client);
      const trackingNumbers = await client.sMembers(subscriptionKey(connectionId));

      if (trackingNumbers.length > 0) {
        await Promise.all(
          trackingNumbers.map((trackingNumber) => client.sRem(trackingKey(trackingNumber), connectionId))
        );
      }

      await client.del(subscriptionKey(connectionId));
      return trackingNumbers;
    },

    async getTrackingNumbers(connectionId: string): Promise<string[]> {
      await ensureConnected(client);
      return await client.sMembers(subscriptionKey(connectionId));
    },

    async getConnectionIds(trackingNumber: string): Promise<string[]> {
      await ensureConnected(client);
      return await client.sMembers(trackingKey(trackingNumber));
    },

    async close(): Promise<void> {
      if (ownsClient && client.isOpen !== false && client.quit) {
        await client.quit();
      }
    }
  };
}
