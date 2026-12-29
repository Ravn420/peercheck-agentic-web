// provider-http-error.js — turns an AI provider's error reply into a short message.
// Added by agentic-web. See README.md in this folder.
//
// A provider that refuses a model call answers with an HTTP status and a body written
// for developers, often JSON. The chat shows the error to the visitor, so the message
// says what happened and what they can do. The full body goes to the trace.

/**
 * An error for a model call that the AI provider answered with an HTTP error status.
 *
 * Its message is short and written for the visitor. It keeps the status and the
 * provider's reply, so the trace can show them.
 */
export class ProviderHttpError extends Error {
  /**
   * The most characters of the provider's own message that the visitor sees.
   */
  static MAX_DETAIL = 160;

  /**
   * The most characters of the provider's reply that the error keeps for the trace.
   */
  static MAX_BODY = 2000;

  /**
   * Make the error.
   *
   * :param message: The short message for the visitor.
   * :param status: The HTTP status of the provider's reply.
   * :param body: The provider's reply as text, cut to MAX_BODY characters.
   */
  constructor(message, status, body) {
    super(message);
    this.name = "ProviderHttpError";
    this.code = "LLM_HTTP_ERROR";
    this.status = status;
    this.body = body;
  }

  /**
   * Build the error for a provider's error reply.
   *
   * :param status: The HTTP status of the reply.
   * :param text: The reply's body as text.
   * :param baseUrl: The router's base URL, which names the provider.
   * :param key: The visitor's key, removed from the reply if the provider repeats it.
   * :param headers: The reply's headers, when the caller has them. A 429 may carry
   *   X-RateLimit-Reset, which the advice names so the visitor knows when to retry.
   * :return: The error, with a message that says what happened and what to do.
   */
  static fromReply(status, text, baseUrl, key = "", headers = null) {
    text = key ? String(text || "").split(key).join("[key removed]") : String(text || "");
    const host = ProviderHttpError.hostOf(baseUrl);
    const provider = host ? `The AI provider at ${host}` : "The AI provider";
    let message = `${provider} ${ProviderHttpError.whatHappened(status)} (HTTP ${status}).`;
    const advice = ProviderHttpError.whatToDo(status, host, headers);
    if (advice) {
      message += ` ${advice}`;
    }
    const detail = ProviderHttpError.shorten(ProviderHttpError.providerMessage(text));
    if (detail) {
      message += ` It said: "${detail}"`;
    }
    const body = String(text || "").slice(0, ProviderHttpError.MAX_BODY);
    return new ProviderHttpError(message, status, body);
  }

  /**
   * Get the host name from a router's base URL.
   *
   * :param baseUrl: The router's base URL.
   * :return: The host, or "" for a relative URL such as a same-site proxy path.
   */
  static hostOf(baseUrl) {
    try {
      return new URL(baseUrl).host;
    } catch {
      return "";
    }
  }

  /**
   * Say what an HTTP error status means for the visitor.
   *
   * :param status: The HTTP status of the reply.
   * :return: The words that follow "The AI provider", such as "has reached its limit".
   */
  static whatHappened(status) {
    if (status === 401) {
      return "did not accept the key";
    }
    if (status === 429) {
      return "has reached its limit";
    }
    if (status >= 500) {
      return "is busy or unavailable";
    }
    return "refused the request";
  }

  /**
   * Say what the visitor can do about an HTTP error status.
   *
   * :param status: The HTTP status of the reply.
   * :return: One sentence of advice, or "" when there is nothing useful to say.
   */
  static whatToDo(status, host = "", headers = null) {
    if (status === 401) {
      return "Check the key in ⚙ AI model settings.";
    }
    if (status === 403) {
      return "Check the key and the model in ⚙ AI model settings.";
    }
    if (status === 429) {
      const reset = ProviderHttpError.resetTime(headers);
      const when = reset ? ` The limit resets at ${reset}.` : "";
      if (host === "openrouter.ai") {
        // OpenRouter's free models share one account cap, and failed attempts
        // count, so retrying at once only spends more of it. Each assistant
        // turn can use several requests (one per agent step).
        return "OpenRouter free models allow 20 requests a minute and 50 a day "
          + "(1,000 a day after US$10 of credits bought), shared across free models, "
          + "and each assistant turn can use several." + when
          + " Wait for the reset, pick a paid model, or choose another provider in "
          + "⚙ AI model settings. The rehearsal above needs no model.";
      }
      return "Wait a minute and try again, or choose another provider in ⚙ AI model settings." + when;
    }
    if (status >= 500) {
      return "Try again in a moment.";
    }
    return "";
  }

  /**
   * Read when a rate limit resets from a 429 reply's headers.
   *
   * OpenRouter sends X-RateLimit-Reset as epoch milliseconds (seconds also
   * occur). Anything unreadable, in the past, or more than a day out is dropped
   * rather than shown wrong.
   *
   * :param headers: The reply's headers, or null.
   * :return: The reset time in the visitor's locale, or "" when unknown.
   */
  static resetTime(headers) {
    let raw = "";
    try {
      raw = headers?.get?.("X-RateLimit-Reset") || "";
    } catch {
      return "";
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) return "";
    const ms = value < 1e12 ? value * 1000 : value;
    const when = new Date(ms);
    const ahead = ms - Date.now();
    if (Number.isNaN(when.getTime()) || ahead <= 0 || ahead > 26 * 60 * 60 * 1000) return "";
    return when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }

  /**
   * Find the provider's own message in its reply.
   *
   * :param text: The reply's body as text.
   * :return: The provider's message, or "" when the reply has none that can be shown.
   */
  static providerMessage(text) {
    const raw = String(text || "").trim();
    if (!raw) {
      return "";
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      // Plain text can be shown, but an HTML error page cannot.
      return raw.startsWith("<") ? "" : raw;
    }
    // Google's OpenAI-compatible endpoint wraps its error in a list.
    if (Array.isArray(data)) {
      data = data[0];
    }
    return ProviderHttpError.messageIn(data);
  }

  /**
   * Read the message out of a parsed error reply.
   *
   * The reply can be OpenAI's shape ({"error": {"message": ...}}), a bare string error
   * ({"error": "..."}), or a top-level "message" or "detail".
   *
   * :param data: The parsed reply.
   * :return: The message, or "" when there is none.
   */
  static messageIn(data) {
    if (typeof data === "string") {
      return data;
    }
    if (!data || typeof data !== "object") {
      return "";
    }
    const error = data.error;
    if (typeof error === "string") {
      return error;
    }
    if (error && typeof error.message === "string") {
      return error.message;
    }
    if (typeof data.message === "string") {
      return data.message;
    }
    if (typeof data.detail === "string") {
      return data.detail;
    }
    return "";
  }

  /**
   * Shorten the provider's message for the chat.
   *
   * :param text: The provider's message.
   * :return: Its first sentence, cut at a word to MAX_DETAIL characters with "…".
   */
  static shorten(text) {
    let value = String(text || "").replace(/\s+/g, " ").trim();
    // Providers often add links and help after the first sentence.
    const end = value.search(/[.!?] /);
    if (end > 0) {
      value = value.slice(0, end + 1);
    }
    if (value.length <= ProviderHttpError.MAX_DETAIL) {
      return value;
    }
    const space = value.lastIndexOf(" ", ProviderHttpError.MAX_DETAIL - 1);
    const cut = space > 0 ? space : ProviderHttpError.MAX_DETAIL - 1;
    return `${value.slice(0, cut)}…`;
  }
}
