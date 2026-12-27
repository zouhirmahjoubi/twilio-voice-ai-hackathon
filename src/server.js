import http from 'node:http';
import { config } from './config.js';
import { createApp } from './app.js';
import { createLogger } from './log.js';

const logger = createLogger({ json: /^(1|true|yes|on)$/i.test(String(process.env.LOG_FORMAT ?? '')) });

if (config.llm.provider === 'mock') {
  logger.warn('[start] LLM_PROVIDER=mock: replies are scripted, not generated. Do not demo or record with this.');
}
if (!config.twilio.configured) {
  logger.warn('[start] Twilio is not configured: calls cannot be placed or received. The API and simulator still run.');
}

const { app, attach } = createApp({ config, logger });
const server = http.createServer(app);
attach(server);

server.listen(config.port, () => {
  logger.log(`Call Relay listening on http://localhost:${config.port}`);
  logger.log(`  public base : ${config.publicBaseUrl}`);
  logger.log(`  relay ws    : ${config.wsUrl}`);
  logger.log(`  model       : ${config.llm.provider}/${config.llm.model}`);
  logger.log(`  twilio      : ${config.twilio.configured ? 'configured' : 'not configured'}`);
});

const shutdown = () => {
  logger.log('\nShutting down.');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
