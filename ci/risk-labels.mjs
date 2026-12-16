import { requireAllowedLabels, riskLevels } from './label-policy.mjs';
export { riskLevels } from './label-policy.mjs';

export const isRiskLabel = name => name.toLowerCase().startsWith('risk:');

export function issueRisk(issue) {
  let labels;
  try { labels = requireAllowedLabels(issue); }
  catch { return null; }
  const risks = labels.filter(isRiskLabel);
  return risks.length === 1 && riskLevels.includes(risks[0]) ? risks[0] : null;
}

export function requireRiskRecord(issue) {
  const labels = requireAllowedLabels(issue);
  if (!issueRisk(issue)) {
    throw new Error('Issue needs exactly one valid risk label.');
  }
  if (labels.includes('do-not-merge')) {
    throw new Error('Remove the hold before using this risk record.');
  }
}
