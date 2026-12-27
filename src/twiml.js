// TwiML is small enough to build directly; no SDK, no template engine.

export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function parameters(params = {}) {
  return Object.entries(params)
    .filter(([, value]) => value != null && value !== '')
    .map(([name, value]) => `    <Parameter name="${escapeXml(name)}" value="${escapeXml(value)}" />`)
    .join('\n');
}

/**
 * Routes a call to Conversation Relay. Twilio handles speech to text and text to
 * speech; our WebSocket server does the thinking.
 */
export function conversationRelayTwiml({
  wsUrl,
  greeting,
  actionUrl,
  customParameters = {},
  voice = {},
  hints = '',
  failover = null,
  languages = [],
}) {
  const attrs = [
    `url="${escapeXml(wsUrl)}"`,
    greeting ? `welcomeGreeting="${escapeXml(greeting)}"` : '',
    'welcomeGreetingInterruptible="speech"',
    `ttsProvider="${escapeXml(voice.ttsProvider ?? 'ElevenLabs')}"`,
    voice.voice ? `voice="${escapeXml(voice.voice)}"` : '',
    `transcriptionProvider="${escapeXml(voice.transcriptionProvider ?? 'Deepgram')}"`,
    voice.speechModel ? `speechModel="${escapeXml(voice.speechModel)}"` : '',
    hints ? `hints="${escapeXml(hints)}"` : '',
    `ttsLanguage="${escapeXml(voice.ttsLanguage ?? 'en-US')}"`,
    `transcriptionLanguage="${escapeXml(voice.transcriptionLanguage ?? voice.ttsLanguage ?? 'en-US')}"`,
    'interruptible="speech"',
    'interruptSensitivity="medium"',
    // "yeah", "uh-huh" and "okay" should not stop the agent mid-sentence.
    'ignoreBackchannel="true"',
    // On speakerphone the agent's own voice comes back through the microphone.
    'echoPromptFiltering="true"',
    'dtmfDetection="true"',
    // The last thing a caller says often lands as the line drops.
    'partialPromptOnHangup="true"',
    // Written dates, times and money from the speech recogniser, which removes
    // a whole class of extraction bugs. Deepgram only.
    (voice.transcriptionProvider ?? 'Deepgram') === 'Deepgram' ? 'deepgramSmartFormat="true"' : '',
    // Turn detection decides when the caller has finished a turn, instead of a
    // fixed silence timer. turnMinSilence is how long a pause counts as a turn
    // end; speechTimeout must be at least 300 ms more, and is the fallback when
    // the model behind turn detection is not sure.
    'turnDetection="true"',
    'turnMinSilence="300"',
    'speechTimeout="1200"',
    // Ask for the turn state on every prompt so the server can tell a partial
    // transcript from a finished turn.
    'includeInPrompt="turn-state"',
    'partialPrompts="true"',
    // Report provider switches so the log shows when failover happened.
    'events="config-updated"',
    // Keep the call alive across a WebSocket blip; Conversation Relay buffers events and reconnects.
    'applicationReconnect="true"',
  ].filter(Boolean);

  const params = parameters(customParameters);
  const languageElements = languages
    .map(
      (entry) =>
        `    <Language code="${escapeXml(entry.code)}"${entry.ttsProvider ? ` ttsProvider="${escapeXml(entry.ttsProvider)}"` : ''}${entry.voice ? ` voice="${escapeXml(entry.voice)}"` : ''}${entry.transcriptionProvider ? ` transcriptionProvider="${escapeXml(entry.transcriptionProvider)}"` : ''} />`,
    )
    .join('\n');

  const backupSpec = failover ?? voice.failover ?? null;
  const backup = backupSpec
    ? `    <Failover>
      <Language ${[
        `code="${escapeXml(backupSpec.code)}"`,
        backupSpec.ttsProvider ? `ttsProvider="${escapeXml(backupSpec.ttsProvider)}"` : '',
        backupSpec.voice ? `voice="${escapeXml(backupSpec.voice)}"` : '',
        backupSpec.transcriptionProvider ? `transcriptionProvider="${escapeXml(backupSpec.transcriptionProvider)}"` : '',
        backupSpec.speechModel ? `speechModel="${escapeXml(backupSpec.speechModel)}"` : '',
      ]
        .filter(Boolean)
        .join(' ')} />
    </Failover>
`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect action="${escapeXml(actionUrl)}">
    <ConversationRelay ${attrs.join(' ')}>
${params}
${languageElements ? `${languageElements}\n` : ''}${backup}    </ConversationRelay>
  </Connect>
</Response>`;
}

export function sayTwiml(text) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Joanna">${escapeXml(text)}</Say>
</Response>`;
}

export function hangupTwiml(text) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Joanna">${escapeXml(text)}</Say>
  <Hangup />
</Response>`;
}
