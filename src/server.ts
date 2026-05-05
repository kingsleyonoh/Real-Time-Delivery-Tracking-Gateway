import { pathToFileURL } from "node:url";
import Fastify, {
  type FastifyInstance,
  type FastifyPluginAsync,
  type FastifyServerOptions
} from "fastify";

export type BuildServerOptions = {
  logger?: FastifyServerOptions["logger"];
  plugins?: FastifyPluginAsync[];
};

export async function buildServer(options: BuildServerOptions = {}): Promise<FastifyInstance> {
  const server = Fastify({
    logger: options.logger ?? true
  });

  for (const plugin of options.plugins ?? []) {
    await server.register(plugin);
  }

  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await buildServer();
  const port = Number.parseInt(process.env.PORT ?? "3000", 10);
  const host = process.env.HOST ?? "0.0.0.0";

  await server.listen({ port, host });
}
