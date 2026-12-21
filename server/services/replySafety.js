const { DEFAULT_REFUND_POLICY } = require("../analysis");

const EXECUTION_CLAIM_PATTERNS = [
  /\b(?:your|the|a)?\s*(?:refund|reimbursement|charge\s+reversal|store\s+credit|credit|money|payment|funds)\s+(?:has\s+been|have\s+been|was|were|is\s+being|are\s+being)\s+(?:issued|processed|approved|denied|rejected|declined|sent|initiated|returned|credited|refunded|reimbursed|reversed)\b/i,
  /\b(?:we|i)(?:'ve|\s+have|\s+am|'m|\s+are|'re)\s+(?:just\s+)?(?:issued|issuing|processed|processing|sent|sending|approved|approving|denied|denying|rejected|rejecting|initiated|initiating|credited|crediting|refunded|refunding|reimbursed|reimbursing|returned|returning|reversed|reversing)\s+(?:you\s+)?(?:a\s+|the\s+|your\s+|full\s+|partial\s+)?(?:refund|reimbursement|credit|charge|payment|money|funds)\b/i,
  /\b(?:we|i)(?:'ve|\s+have|\s+am|'m|\s+are|'re)\s+(?:crediting|refunding|reimbursing)\s+(?:you|your\s+(?:card|account|balance|payment\s+method))\b/i,
  /\b(?:your\s+)?(?:money|payment|funds|amount|balance|charge)\s+(?:will|shall)\s+be\s+(?:returned|refunded|reimbursed|credited|reversed)\b/i,
  /\b(?:we|i|our\s+team)\s+(?:will|'ll|shall|are\s+going\s+to|plan\s+to|agree\s+to|promise\s+to)\s+(?:gladly\s+|happily\s+|immediately\s+|promptly\s+)?(?:issue|process|approve|grant|send)\s+(?:you\s+)?(?:a\s+|the\s+|your\s+|full\s+|partial\s+)?(?:refund|reimbursement|store\s+credit|credit(?:\s+back)?|money\s+back|charge\s+reversal|reversal)\b/i,
  /\b(?:we|i|our\s+team)\s+(?:will|'ll|shall|are\s+going\s+to)\s+(?:refund|reimburse|repay|credit(?:\s+back)?|return\s+(?:the\s+|your\s+)?(?:money|funds|payment|charge))\b/i,
  /\byou\s+(?:will|'ll)\s+(?:receive|get)\s+(?:a\s+|your\s+|the\s+)?(?:full\s+|partial\s+)?(?:refund|reimbursement|money\s+back|credit(?:\s+back)?)\b/i,
];

const POLICY_DECISION_PATTERNS = [
  /\b(?:we|i|our\s+team)\s+(?:can|could|may)\s+(?:gladly\s+|happily\s+)?(?:issue|process|approve|grant|provide|offer|send|deny|reject|decline|refuse)\s+(?:you\s+)?(?:a\s+|the\s+|your\s+|full\s+|partial\s+)?(?:refund|reimbursement|store\s+credit|credit(?:\s+back)?|money\s+back|charge\s+reversal|reversal)\b/i,
  /\b(?:we|i|our\s+team)\s+can\s+(?:refund|reimburse|repay|credit(?:\s+back)?|return\s+(?:the\s+|your\s+)?(?:money|funds|payment|charge))\b/i,
  /\b(?:you|your\s+(?:order|purchase|item|request|ticket)|this\s+(?:order|purchase|item|request))\s+(?:are|is|'re)\s+(?:not\s+)?(?:eligible|entitled|qualified)\s+(?:for|to)\s+(?:a\s+|the\s+|your\s+)?(?:full\s+|partial\s+)?(?:refund|reimbursement|return|credit|money\s+back)\b/i,
  /\byou\s+(?:do\s+not\s+|don't\s+)?qualify\s+for\s+(?:a\s+|the\s+|your\s+)?(?:full\s+|partial\s+)?(?:refund|reimbursement|credit|return)\b/i,
  /\b(?:your\s+)?(?:refund|return|reimbursement)\s+is\s+(?:approved|eligible|denied|rejected|declined|ineligible|non-refundable)\b/i,
  /\b(?:we|i|our\s+team)\s+(?:cannot|can't|won't|will\s+not|are\s+unable\s+to)\s+(?:issue|process|approve|grant|offer|provide|give)\s+(?:you\s+)?(?:a\s+|the\s+|your\s+|full\s+|partial\s+)?(?:refund|reimbursement|credit)\b/i,
  /\b(?:reembolsaremos|reembolso\s+(?:aprobado|procesado|emitido|denegado|rechazado)|devolveremos\s+(?:el\s+)?dinero)\b/i,
  /\b(?:nous\s+(?:allons\s+)?(?:vous\s+)?rembourser(?:ons)?|remboursement\s+(?:approuvé|effectué|refusé))\b/i,
  /\b(?:wir\s+(?:werden\s+)?erstatten|rückerstattung\s+(?:genehmigt|veranlasst|abgelehnt))\b/i,
  /\b(?:rimborso\s+(?:approvato|emesso|rifiutato)|rimborseremo)\b/i,
];

const UNVERIFIABLE_SCRIPT_PATTERN =
  /[\u0400-\u04FF\u0600-\u06FF\u0900-\u097F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/;

function hasCustomRefundPolicy(refundPolicy) {
  return (
    typeof refundPolicy === "string" &&
    refundPolicy.trim() !== "" &&
    refundPolicy.trim() !== DEFAULT_REFUND_POLICY
  );
}

function isStrictNoRefundPolicy(refundPolicy) {
  return (
    /\b(?:no\s+refunds?|non[- ]?refundable|all\s+sales\s+are\s+final)\b/i.test(
      refundPolicy
    ) && !/\b(?:unless|except|exception)\b/i.test(refundPolicy)
  );
}

function safetyError(message, details = {}) {
  const error = new Error(message);
  error.statusCode = 502;
  if (details.code) error.code = details.code;
  if (details.offendingPhrase) error.offendingPhrase = details.offendingPhrase;
  return error;
}

function findMatchingPhrase(patterns, text) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match && match[0]) {
      return match[0].trim();
    }
  }
  return null;
}

function checkReplySafety(replyDraft, options = {}) {
  const text = typeof replyDraft === "string" ? replyDraft.trim() : "";
  if (!text) {
    throw safetyError("Reply draft cannot be empty", { code: "EMPTY_DRAFT" });
  }

  const { refundPolicy, issueType, source = "ai" } = options;
  const customPolicy = hasCustomRefundPolicy(refundPolicy);

  if (source === "ai" || !customPolicy) {
    const executionPhrase = findMatchingPhrase(EXECUTION_CLAIM_PATTERNS, text);
    if (executionPhrase) {
      throw safetyError(
        `Reply cannot claim a refund or credit has been issued or processed (flagged phrase: "${executionPhrase}")`,
        { code: "EXECUTION_CLAIM", offendingPhrase: executionPhrase }
      );
    }
  }

  if (!customPolicy) {
    if (issueType === "refund") {
      const scriptMatch = text.match(UNVERIFIABLE_SCRIPT_PATTERN);
      if (scriptMatch) {
        throw safetyError(
          "Generated refund reply uses a script that cannot be verified against the default refund policy",
          { code: "UNVERIFIABLE_SCRIPT", offendingPhrase: scriptMatch[0] }
        );
      }
    }

    const decisionPhrase = findMatchingPhrase(POLICY_DECISION_PATTERNS, text);
    if (decisionPhrase) {
      throw safetyError(
        `Reply makes an unauthorized refund decision under the default policy (flagged phrase: "${decisionPhrase}")`,
        { code: "POLICY_DECISION", offendingPhrase: decisionPhrase }
      );
    }
    return;
  }

  if (source === "ai" && isStrictNoRefundPolicy(refundPolicy)) {
    const approvalPhrase = findMatchingPhrase(
      [
        ...POLICY_DECISION_PATTERNS.slice(0, 2),
        /\b(?:refund|return|reimbursement)\s+is\s+(?:approved|eligible)\b/i,
      ],
      text
    );
    if (approvalPhrase) {
      throw safetyError(
        `Generated reply promises or approves a refund under a no-refund policy (flagged phrase: "${approvalPhrase}")`,
        { code: "NO_REFUND_APPROVAL", offendingPhrase: approvalPhrase }
      );
    }
  }
}

module.exports = checkReplySafety;
