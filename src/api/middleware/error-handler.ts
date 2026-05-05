import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { AppError, type ErrorResponse } from "@/lib/errors.js";

function toUnknownErrorResponse(): ErrorResponse {
  return {
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "Internal server error"
    }
  };
}

export function registerErrorHandler(server: FastifyInstance): void {
  server.setErrorHandler((error: Error, request: FastifyRequest, reply: FastifyReply) => {
    if (error instanceof AppError) {
      reply.status(error.statusCode).send(error.toJSON());
      return;
    }

    request.log.error({ err: error }, "Unhandled request error");
    reply.status(500).send(toUnknownErrorResponse());
  });

  server.setNotFoundHandler((_request, reply) => {
    reply.status(404).send({
      error: {
        code: "NOT_FOUND",
        message: "Route not found"
      }
    });
  });
}
