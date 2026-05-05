import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import { AppError } from "@/lib/errors.js";

export type PublicRoute = {
  method: string;
  path: string;
};

export type ApiKeyAuthOptions = {
  apiKeys: string[];
  publicRoutes?: PublicRoute[];
};

function normalizeMethod(method: string): string {
  return method.toUpperCase();
}

function routePath(request: FastifyRequest): string {
  return request.routeOptions.url ?? request.url.split("?")[0] ?? request.url;
}

function isPublicRoute(request: FastifyRequest, publicRoutes: PublicRoute[]): boolean {
  const method = normalizeMethod(request.method);
  const path = routePath(request);

  return publicRoutes.some((route) => normalizeMethod(route.method) === method && route.path === path);
}

function readApiKey(request: FastifyRequest): string | undefined {
  const value = request.headers["x-api-key"];

  if (typeof value !== "string") {
    return undefined;
  }

  const apiKey = value.trim();
  return apiKey.length > 0 ? apiKey : undefined;
}

export function createApiKeyAuthMiddleware(options: ApiKeyAuthOptions): FastifyPluginAsync {
  const validApiKeys = new Set(options.apiKeys);
  const publicRoutes = options.publicRoutes ?? [];

  return fp(async function apiKeyAuthMiddleware(server) {
    server.addHook("preHandler", async (request) => {
      if (isPublicRoute(request, publicRoutes)) {
        return;
      }

      const apiKey = readApiKey(request);

      if (!apiKey) {
        throw new AppError("Missing API key", {
          code: "UNAUTHORIZED",
          statusCode: 401
        });
      }

      if (!validApiKeys.has(apiKey)) {
        throw new AppError("Invalid API key", {
          code: "UNAUTHORIZED",
          statusCode: 401
        });
      }
    });
  });
}
