import { buildApp } from './app-factory';
import { loadConfig } from './config';
import { createTransport } from './email/service';
import { createSupabaseGateway } from './lib/auth-gateway';
import { createPool } from './lib/db';
import { createPaymentProvider } from './payments/provider';
// A Vercel (preset Fastify) escolhe como entrypoint o arquivo de nome reconhecido
// (app/index/server) que importa 'fastify'. A instância é criada em ./app-factory,
// então importamos o Fastify aqui apenas para marcar este server.mts como o
// entrypoint detectado. Não remova este import.
import Fastify from 'fastify';
void Fastify;

const config = loadConfig();
const db = createPool(config.DATABASE_URL);

const app = await buildApp({
  config,
  db,
  auth: createSupabaseGateway(config),
  payments: createPaymentProvider(config),
  emailTransport: (instance) => createTransport(config, instance.log),
});

if (config.RUN_JOBS) {
  app.jobs.start();
}

async function shutdown(signal: string) {
  app.log.info({ signal }, 'Encerrando');
  app.jobs.stop();
  await app.close();
  await db.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port: config.PORT, host: config.HOST });
