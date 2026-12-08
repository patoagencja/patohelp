// The model behind the short generated texts (daily summary, period report,
// monthly OLX report). Claude Sonnet 4.5 was retired on 2026-11-30 - every
// call to it failed from then on; Sonnet 5.5 is its successor in the same
// line, at a lower price per token.
export const TEXT_MODEL = "claude-sonnet-5-5";

/**
 * Thinking off. Sonnet 5.5 thinks by default and thinking tokens count
 * against max_tokens - with these small limits a summary could come back
 * cut off or empty. ("disabled" is rejected on this model; "between_tools"
 * is its off switch, accepted at effort "high" or below.) Typed as plain
 * `object` because the pinned SDK's types predate both fields; spread it
 * into messages.create().
 */
export const THINKING_OFF: object = {
  thinking: { type: "between_tools" },
  output_config: { effort: "high" },
};
