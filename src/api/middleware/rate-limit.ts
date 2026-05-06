import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import { RateLimitError } from "@/lib/errors.js";
import type { PublicRoute } from "./auth.js";

export type RateLimitedMethod = "GET" | "POST" | "DELETE";

export type RateLimitOptions = {
  limits?: Partial<Record<RateLimitedMethod, number>>;
  now?: () => number;
  publicRoutes?: PublicRoute[];
  windowMs?: number;
};

type Bucket = {
  count: number;
  resetAt: number;
};

const defaultLimits: Record<RateLimitedMethod, number> = {
  GET: 200,
  POST: 100,
  DELETE: 50
};

function normalizeMethod(method: string): RateLimitedMethod | undefined {
  const upperMethod = method.toUpperCase();

  if (upperMethod === "GET" || upperMethod === "POST" || upperMethod === "DELETE") {
    return upperMethod;
  }

  return undefined;
}

function routePath(request: FastifyRequest): string {
  return request.routeOptions.url ?? request.url.split("?")[0] ?? request.url;
}

function isPublicRoute(request: FastifyRequest, publicRoutes: PublicRoute[]): boolean {
  const path = routePath(request);
  return publicRoutes.some((route) => route.method.toUpperCase() === request.method.toUpperCase() && route.path === path);
}

function identity(request: FastifyRequest): string {
  const apiKey = request.headers["x-api-key"];

  if (typeof apiKey === "string" && apiKey.trim().length > 0) {
    return `key:${apiKey.trim()}`;
  }

  return `ip:${request.ip}`;
}

export function createRateLimitMiddleware(options: RateLimitOptions = {}): FastifyPluginAsync {
  const limits = { ...defaultLimits, ...options.limits };
  const now = options.now ?? Date.now;
  const publicRoutes = options.publicRoutes ?? [];
  const windowMs = options.windowMs ?? 60_000;
  const buckets = new Map<string, Bucket>();

  return fp(async function rateLimitMiddleware(server) {
    server.addHook("preHandler", async (request, reply) => {
      const method = normalizeMethod(request.method);

      if (!method || isPublicRoute(request, publicRoutes)) {
        return;
      }

      const currentTime = now();
      const limit = limits[method];
      const bucketKey = `${method}:${routePath(request)}:${identity(request)}`;
      const existingBucket = buckets.get(bucketKey);
      const bucket = !existingBucket || currentTime >= existingBucket.resetAt
        ? { count: 0, resetAt: currentTime + windowMs }
        : existingBucket;

      if (bucket.count >= limit) {
        const retryAfterMs = Math.max(bucket.resetAt - currentTime, 0);
        reply.header("retry-after", String(Math.ceil(retryAfterMs / 1000)));
        throw new RateLimitError("Rate limit exceeded", { retryAfterMs });
      }

      bucket.count += 1;
      buckets.set(bucketKey, bucket);
      reply.header("x-ratelimit-limit", String(limit));
      reply.header("x-ratelimit-remaining", String(Math.max(limit - bucket.count, 0)));
      reply.header("x-ratelimit-reset", String(Math.ceil(bucket.resetAt / 1000)));
    });
  });
}
