/**
 * Places the outbound leg with Twilio's REST API. Plain fetch, no SDK.
 * https://www.twilio.com/docs/voice/api/call-resource#create-a-call-resource
 */
export function createDialer({ config, logger = console }) {
  async function placeOutboundCall(job) {
    if (!config.twilio.configured) {
      throw new Error(
        'Twilio is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_PHONE_NUMBER in .env.',
      );
    }
    if (!config.isHttps) {
      throw new Error(
        `PUBLIC_BASE_URL is ${config.publicBaseUrl}. Twilio needs a public https URL to fetch TwiML and to open the WebSocket. Use ngrok, a tunnel, or a deployed host.`,
      );
    }

    const url = `https://api.twilio.com/2010-04-01/Accounts/${config.twilio.accountSid}/Calls.json`;
    const body = new URLSearchParams({
      To: job.request.to,
      From: config.twilio.phoneNumber,
      Url: `${config.publicBaseUrl}/voice/outbound?call_id=${encodeURIComponent(job.id)}`,
      Method: 'POST',
      StatusCallback: `${config.publicBaseUrl}/voice/status?call_id=${encodeURIComponent(job.id)}`,
      StatusCallbackMethod: 'POST',
      StatusCallbackEvent: 'initiated ringing answered completed',
      Timeout: String(config.ringTimeoutSeconds),
      Record: 'false',
    });
    if (config.enableAmd) {
      body.set('MachineDetection', 'Enable');
      body.set('MachineDetectionTimeout', '10');
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${config.twilio.accountSid}:${config.twilio.authToken}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`Twilio rejected the call (${res.status}): ${data.message ?? 'unknown error'} (code ${data.code ?? '?'})`);
    }
    logger.log(`[dialer] call ${job.id} -> ${job.request.to} sid=${data.sid} status=${data.status}`);
    return data;
  }

  return { placeOutboundCall };
}
