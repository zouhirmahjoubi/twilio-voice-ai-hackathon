/** Sends Conversation Relay messages to Twilio over the open WebSocket. */
export class TwilioSink {
  constructor(socket, { logger = console } = {}) {
    this.socket = socket;
    this.logger = logger;
  }

  send(message) {
    if (this.socket.readyState !== this.socket.OPEN) return false;
    try {
      this.socket.send(JSON.stringify(message));
      return true;
    } catch (err) {
      this.logger.warn('[relay] send failed:', err.message);
      return false;
    }
  }

  sendDigits(digits) {
    return this.send({ type: 'sendDigits', digits: String(digits) });
  }

  /** Ends the relay session and hands structured data to the <Connect> action URL. */
  end(handoff = {}) {
    this.send({ type: 'end', handoffData: JSON.stringify(handoff) });
    try {
      this.socket.close(1000, 'session ended');
    } catch {
      // already closed
    }
  }

  close() {
    try {
      this.socket.close();
    } catch {
      // already closed
    }
  }
}
