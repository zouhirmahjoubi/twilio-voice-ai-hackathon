import fs from 'node:fs';
import path from 'node:path';

// .env is optional. Node >=20.12 can load it without a dependency.
const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  try {
    process.loadEnvFile(envPath);
  } catch (err) {
    console.warn('[config] could not read .env:', err.message);
  }
}

const str = (v, d = '') => (v == null ? d : String(v).trim());
const num = (v, d) => {
  const n = Number(v);
  return v == null || v === '' || !Number.isFinite(n) ? d : n;
};
const bool = (v, d) => (v == null || v === '' ? d : /^(1|true|yes|on)$/i.test(String(v)));

const port = num(process.env.PORT, 8080);
const publicBaseUrl = str(process.env.PUBLIC_BASE_URL, `http://localhost:${port}`).replace(/\/+$/, '');
const wsUrl = `${publicBaseUrl.replace(/^http/, 'ws')}/ws`;

const accountSid = str(process.env.TWILIO_ACCOUNT_SID);
const authToken = str(process.env.TWILIO_AUTH_TOKEN);
const phoneNumber = str(process.env.TWILIO_PHONE_NUMBER);

export const config = {
  port,
  publicBaseUrl,
  wsUrl,
  isHttps: publicBaseUrl.startsWith('https://'),

  twilio: {
    accountSid,
    authToken,
    phoneNumber,
    configured: Boolean(accountSid && authToken && phoneNumber),
    validateSignature: bool(process.env.VALIDATE_TWILIO_SIGNATURE, Boolean(authToken)),
  },

  llm: {
    provider: str(process.env.LLM_PROVIDER, 'openai').toLowerCase(),
    apiKey: str(process.env.LLM_API_KEY) || str(process.env.OPENAI_API_KEY),
    baseUrl: str(process.env.LLM_BASE_URL, 'https://api.openai.com/v1').replace(/\/+$/, ''),
    model: str(process.env.LLM_MODEL, 'gpt-4o-mini'),
    maxTokens: num(process.env.LLM_MAX_TOKENS, 220),
    temperature: num(process.env.LLM_TEMPERATURE, 0.5),
    timeoutMs: num(process.env.LLM_TIMEOUT_MS, 20000),
    // Reasoning models (gpt-oss, Qwen3) spend latency thinking. "low" keeps a
    // voice turn short. Ignored by models that do not reason.
    reasoningEffort: str(process.env.LLM_REASONING_EFFORT, ''),
  },

  // Read the arrangement back before agreeing to it. Off only for testing.
  readBackBeforeAgree: bool(process.env.READ_BACK_BEFORE_AGREE, true),

  apiKey: str(process.env.API_KEY),
  // The demo line's language, for a person who dials the number.
  defaultLanguage: str(process.env.DEFAULT_LANGUAGE, 'en'),
  // Used to sign completion webhooks when a request does not bring its own secret.
  callbackSecret: str(process.env.CALLBACK_SECRET, ''),
  // Leave the timezone empty to skip the calling-hours guard. Set it to the
  // business's zone (for example Africa/Casablanca) to enforce the window.
  defaultCallTimezone: str(process.env.DEFAULT_CALL_TIMEZONE, ''),
  callWindowStart: str(process.env.CALL_WINDOW_START, '08:00'),
  callWindowEnd: str(process.env.CALL_WINDOW_END, '21:00'),
  enableAmd: bool(process.env.ENABLE_AMD, true),
  allowInboundOutbound: bool(process.env.ALLOW_INBOUND_OUTBOUND, false),
  callTimeoutSeconds: num(process.env.CALL_TIMEOUT_SECONDS, 300),
  // Twilio answers a burst with error 64109 and drops the call; a queue makes it
  // wait instead.
  maxConcurrentCalls: num(process.env.MAX_CONCURRENT_CALLS, 4),
  // How long the agent will sit on hold before giving up and reporting back.
  holdMaxSeconds: num(process.env.HOLD_MAX_SECONDS, 120),
  ringTimeoutSeconds: num(process.env.RING_TIMEOUT_SECONDS, 25),
  // One flag stops every new call. The kill switch flips it at runtime too.
  callsEnabled: bool(process.env.CALLS_ENABLED, true),
  // An estimated daily ceiling on minutes and dollars. 0 means no cap.
  dailySpendCapUsd: num(process.env.DAILY_SPEND_CAP_USD, 0),
  // The same objective at the same number inside this window is refused as a
  // duplicate. 0 turns the check off.
  duplicateWindowMinutes: num(process.env.DUPLICATE_WINDOW_MINUTES, 10),
  // Calls older than this are purged at startup and on demand. 0 keeps forever.
  retentionDays: num(process.env.RETENTION_DAYS, 30),
  // Say in the opening that the call is transcribed. Off by default; turn it on
  // for the regions and clients that require it.
  recordingNoticeDefault: bool(process.env.RECORDING_NOTICE_DEFAULT, false),

  dataDir: path.resolve(process.cwd(), str(process.env.DATA_DIR, 'data')),
  // RECORD_CALLS=1 keeps every call's frames and model replies, so it can be
  // replayed later with no phone and no model.
  recordCalls: bool(process.env.RECORD_CALLS, false),
  recordingDir: path.resolve(process.cwd(), str(process.env.RECORDING_DIR, 'data/recordings')),
  voice: {
    language: 'en-US',
    ttsProvider: 'ElevenLabs',
    voice: '11labs-Adrian',
    transcriptionProvider: 'Deepgram',
    speechModel: 'nova-3-general',
  },
};

export function describeRuntime() {
  return {
    public_base_url: config.publicBaseUrl,
    websocket_url: config.wsUrl,
    twilio_configured: config.twilio.configured,
    signature_validation: config.twilio.configured && config.twilio.validateSignature,
    llm: {
      provider: config.llm.provider,
      model: config.llm.provider === 'mock' ? 'scripted-mock' : config.llm.model,
      base_url: config.llm.provider === 'mock' ? null : config.llm.baseUrl,
    },
    api_key_required: Boolean(config.apiKey),
    answering_machine_detection: config.enableAmd,
    inbound_can_dial_out: config.allowInboundOutbound,
  };
}
