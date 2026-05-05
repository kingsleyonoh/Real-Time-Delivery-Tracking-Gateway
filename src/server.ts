import { pathToFileURL } from "node:url";
import Fastify from "fastify";

export function buildServer() {
  return Fastify({
    logger: true
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = buildServer();
  const port = Number.parseInt(process.env.PORT ?? "3000", 10);
  const host = process.env.HOST ?? "0.0.0.0";

  await server.listen({ port, host });
}
