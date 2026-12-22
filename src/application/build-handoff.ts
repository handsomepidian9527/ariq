/**
 * Builds and validates a single copyable `# ARIQ Research Handoff` Markdown block.
 */

import {
  renderHandoffMarkdown,
  validateHandoffInput,
  type HandoffInput,
  type HandoffOutput,
  type HandoffValidationOutput,
} from '../domain/handoff.ts';

export function buildHandoff(input: HandoffInput): HandoffOutput | HandoffValidationOutput {
  if (input.validateOnly) {
    const warnings = validateHandoffInput(input);
    return {
      valid: warnings.length === 0,
      warningCount: warnings.length,
      warnings,
      depth: input.depth,
    };
  }
  return renderHandoffMarkdown(input);
}
