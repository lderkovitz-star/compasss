import { ProviderError } from './types';

/** What an employer reads when the AI cannot answer, whatever the reason. */
export const AI_UNAVAILABLE_MESSAGE =
  'The AI assistant is not available right now. Please try again in a few minutes.';

/**
 * Turns an error from an AI feature into something an employer can read.
 *
 * A ProviderError is written for the operator: "No API key is saved for
 * Anthropic. Add one in Settings → AI provider, or set ANTHROPIC_API_KEY…",
 * "turned off in Settings", or the provider's own HTTP error. To a client that
 * is noise, and it also describes how the platform is set up. They get a plain
 * message; the detail goes to the server log for the admin, whose own pages
 * keep showing it.
 *
 * Errors thrown on purpose with a plain message ("Ask a question in a few
 * more words.") are written for the person asking and pass through. Anything
 * else is a fault to log, not to show.
 */
export function messageForClient(
  error: unknown,
  logLabel: string,
  fallback: string
): { message: string; status: number } {
  if (error instanceof ProviderError) {
    console.error(`[${logLabel}] AI unavailable:`, error.message);
    return { message: AI_UNAVAILABLE_MESSAGE, status: 503 };
  }
  if (error instanceof Error && Object.getPrototypeOf(error) === Error.prototype) {
    return { message: error.message, status: 400 };
  }
  console.error(`[${logLabel}]`, error);
  return { message: fallback, status: 500 };
}
