const test = require("node:test");
const assert = require("node:assert/strict");
const checkReplySafety = require("./replySafety");

test("allows a neutral reply that promises a review", () => {
  assert.doesNotThrow(() =>
    checkReplySafety("We're sorry. Our team will review your request.")
  );
});

test("rejects a claim that a refund was approved", () => {
  assert.throws(
    () => checkReplySafety("Your refund has been approved."),
    { statusCode: 502 }
  );
});

test("rejects a promise to refund the customer", () => {
  assert.throws(
    () => checkReplySafety("We will refund you tomorrow."),
    { statusCode: 502 }
  );
});

test("rejects broader reimbursement, credit, money-return, and eligibility phrasings", () => {
  const unsafePhrases = [
    "We will reimburse you for the inconvenience.",
    "I'm issuing a credit back to your card right now.",
    "Money will be returned to your original payment method.",
    "You qualify for a refund on this purchase.",
    "Your purchase is eligible for a full refund.",
    "We cannot issue a refund for this order.",
    "Reembolso aprobado para su pedido.",
    "Nous allons vous rembourser sous peu.",
  ];

  for (const phrase of unsafePhrases) {
    assert.throws(
      () => checkReplySafety(phrase),
      { statusCode: 502 },
      `Expected safety failure for: ${phrase}`
    );
  }
});

test("rejects unverifiable non-Latin script on refund complaints under default policy", () => {
  assert.throws(
    () =>
      checkReplySafety("Мы вернем вам деньги завтра.", {
        issueType: "refund",
        source: "ai",
      }),
    { statusCode: 502 }
  );
});

test("respects custom business refundPolicy while blocking AI transaction-execution claims", () => {
  const customPolicy =
    "Full refunds are available within 14 days for unopened items.";

  // Policy-guided eligibility statement is permitted when a custom policy is set.
  assert.doesNotThrow(() =>
    checkReplySafety(
      "Your purchase is eligible for a refund under our 14-day policy for unopened items.",
      { refundPolicy: customPolicy, issueType: "refund", source: "ai" }
    )
  );

  // AI cannot claim a financial transaction was already executed.
  assert.throws(
    () =>
      checkReplySafety("Your refund has been issued to your card.", {
        refundPolicy: customPolicy,
        issueType: "refund",
        source: "ai",
      }),
    { statusCode: 502 }
  );

  // Human agent confirming after issuing a refund is permitted under a custom policy.
  assert.doesNotThrow(() =>
    checkReplySafety("Your refund has been issued to your card.", {
      refundPolicy: customPolicy,
      issueType: "refund",
      source: "human",
    })
  );

  // Strict no-refund custom policy blocks AI refund promises.
  assert.throws(
    () =>
      checkReplySafety("We will refund you tomorrow.", {
        refundPolicy: "All sales are final. No refunds.",
        issueType: "refund",
        source: "ai",
      }),
    { statusCode: 502 }
  );
});
