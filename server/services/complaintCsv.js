const { parse } = require("csv-parse/sync");

const REQUIRED_HEADERS = ["businessId", "message", "source"];
const OPTIONAL_HEADERS = ["customerContact"];
const ALLOWED_HEADERS = [...REQUIRED_HEADERS, ...OPTIONAL_HEADERS];
const MAX_ROWS = 100;

function parseComplaintCsv(buffer) {
  const records = parse(buffer, {
    bom: true,
    skip_empty_lines: true,
    trim: true,
    max_record_size: 10000,
  });

  if (records.length < 2) {
    throw new Error("CSV must contain headers and at least one complaint");
  }

  const [headers, ...rows] = records;

  const hasDuplicates = new Set(headers).size !== headers.length;
  const hasAllRequired = REQUIRED_HEADERS.every((header) =>
    headers.includes(header)
  );
  const hasOnlyAllowed = headers.every((header) =>
    ALLOWED_HEADERS.includes(header)
  );

  if (hasDuplicates || !hasAllRequired || !hasOnlyAllowed) {
    throw new Error(
      `CSV headers must be exactly: ${REQUIRED_HEADERS.join(",")} (optional: ${OPTIONAL_HEADERS.join(",")})`
    );
  }

  if (rows.length > MAX_ROWS) {
    throw new Error(`CSV cannot contain more than ${MAX_ROWS} complaints`);
  }

  return rows.map((row) =>
    Object.fromEntries(
      headers.map((header, index) => {
        const value = row[index];
        if ((header === "source" || header === "customerContact") && value === "") {
          return [header, undefined];
        }
        return [header, value];
      })
    )
  );
}

module.exports = { parseComplaintCsv, MAX_ROWS };