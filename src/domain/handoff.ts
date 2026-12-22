/**
 * Handoff Markdown renderer implementing the 7-section ARIQ evidence contract,
 * plus evidence-discipline warnings (e.g., quick mode must not imply verification completed).
 */

import type { ResearchDepth } from './depth.ts';
import type { EvidenceRecord } from './evidence.ts';

export interface HandoffInput {
  oneLineConclusion: string;
  depth: ResearchDepth;
  goalAndConstraints: string;
  sourcesCheckedAndMissing: string[];
  candidatesAndReusableParts: EvidenceRecord[];
  overlookedToolsOrMethods: string[];
  excludedOptionsAndReasons: string[];
  unverifiedRisksAndMinimalExperiments: string[];
  recommendedOrderAcceptanceAndDecisions: string[];
  claimsVerificationComplete?: boolean;
  validateOnly?: boolean;
}

export interface HandoffOutput {
  oneLineConclusion: string;
  markdown: string;
  warnings: string[];
}

export interface HandoffValidationOutput {
  valid: boolean;
  warningCount: number;
  warnings: string[];
  depth: ResearchDepth;
}

export function validateHandoffInput(input: HandoffInput): string[] {
  const warnings: string[] = [];

  if (input.depth === 'quick' && input.claimsVerificationComplete) {
    warnings.push(
      'Quick mode cannot claim verification is complete. Run standard or deep inspection before adopting any candidate.',
    );
  }

  for (const record of input.candidatesAndReusableParts) {
    if (!record.version || record.version.trim() === '') {
      warnings.push(`Evidence record "${record.claim.slice(0, 50)}" is missing a pinned version/commit.`);
    }
    if (!record.sourceUrl || record.sourceUrl.trim() === '') {
      warnings.push(`Evidence record "${record.claim.slice(0, 50)}" is missing a source URL.`);
    }
    if (record.evidenceType === 'test_inspected') {
      const note = 'Reading tests does not verify that tests pass.';
      if (!record.limitations?.includes('pass')) {
        warnings.push(`${note} ("${record.claim.slice(0, 50)}")`);
      }
    }
  }

  return warnings;
}

export function renderHandoffMarkdown(input: HandoffInput): HandoffOutput {
  const warnings = validateHandoffInput(input);

  const lines: string[] = [];
  lines.push('# ARIQ Research Handoff');
  lines.push('');
  lines.push(`- **Original goal, constraints & confirmed decisions:** ${input.goalAndConstraints}`);
  lines.push('');

  lines.push('- **Sources checked & unavailable:**');
  if (input.sourcesCheckedAndMissing.length === 0) {
    lines.push('  - None recorded (mark gaps explicitly before proceeding).');
  } else {
    for (const item of input.sourcesCheckedAndMissing) {
      lines.push(`  - ${item}`);
    }
  }
  lines.push('');

  lines.push('- **Candidates & reusable parts (with evidence, version & license):**');
  if (input.candidatesAndReusableParts.length === 0) {
    lines.push('  - None verified yet.');
  } else {
    for (const rec of input.candidatesAndReusableParts) {
      const limitText = rec.limitations ? ` | Limits: ${rec.limitations}` : '';
      lines.push(
        `  - **[${rec.evidenceType}]** ${rec.claim} — Version: \`${rec.version || 'unknown'}\` | Location: \`${rec.location || 'unknown'}\` | Source: ${rec.sourceUrl || 'unknown'}${limitText}`,
      );
    }
  }
  lines.push('');

  lines.push('- **Overlooked tools or methods & why they matter:**');
  appendBulletList(lines, input.overlookedToolsOrMethods, 'None noted.');
  lines.push('');

  lines.push('- **Excluded options & reasons:**');
  appendBulletList(lines, input.excludedOptionsAndReasons, 'None excluded yet.');
  lines.push('');

  lines.push('- **Unverified risks & minimal verification experiments:**');
  appendBulletList(lines, input.unverifiedRisksAndMinimalExperiments, 'None recorded.');
  lines.push('');

  lines.push('- **Recommended integration order, acceptance criteria & decisions awaiting user:**');
  appendBulletList(lines, input.recommendedOrderAcceptanceAndDecisions, 'Awaiting user decision.');

  if (input.depth === 'quick') {
    lines.push('');
    lines.push('> **Depth note:** Generated in `quick` mode. Candidates and license clues are NOT deeply verified.');
  }

  return {
    oneLineConclusion: input.oneLineConclusion.trim(),
    markdown: lines.join('\n'),
    warnings,
  };
}

function appendBulletList(lines: string[], items: string[], fallback: string): void {
  if (items.length === 0) {
    lines.push(`  - ${fallback}`);
    return;
  }
  for (const item of items) {
    lines.push(`  - ${item}`);
  }
}
