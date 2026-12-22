import test from "node:test";
import assert from "node:assert/strict";
import {
  extractTokenUuid,
  buildScanUrl,
  readScanTokenFromLocation,
} from "./qrToken.js";

const SAMPLE_UUID = "550e8400-e29b-41d4-a716-446655440000";

test("extractTokenUuid handles raw UUIDs, https URLs, deep links, and invalid inputs", () => {
  assert.equal(extractTokenUuid(SAMPLE_UUID), SAMPLE_UUID);
  assert.equal(extractTokenUuid(`  ${SAMPLE_UUID.toUpperCase()}  `), SAMPLE_UUID);
  assert.equal(extractTokenUuid(`https://quorum.vercel.app/scan?t=${SAMPLE_UUID}`), SAMPLE_UUID);
  assert.equal(extractTokenUuid(`quorum://scan?t=${SAMPLE_UUID}&src=cam`), SAMPLE_UUID);
  assert.equal(extractTokenUuid(`https://quorum.vercel.app/scan?token=${SAMPLE_UUID}`), SAMPLE_UUID);
  assert.equal(extractTokenUuid("/scan?t=" + SAMPLE_UUID), SAMPLE_UUID);
  assert.equal(extractTokenUuid("not-a-uuid"), null);
  assert.equal(extractTokenUuid("https://quorum.vercel.app/scan?t=nope"), null);
  assert.equal(extractTokenUuid(""), null);
  assert.equal(extractTokenUuid(null), null);
});

test("buildScanUrl prefers serverScanUrl when it is an http(s) URL", () => {
  assert.equal(
    buildScanUrl(SAMPLE_UUID, `https://quorum.app/scan?t=${SAMPLE_UUID}`),
    `https://quorum.app/scan?t=${SAMPLE_UUID}`
  );
  // Falls back cleanly in Node (no window.location)
  assert.equal(buildScanUrl(SAMPLE_UUID, SAMPLE_UUID), SAMPLE_UUID);
  assert.equal(buildScanUrl("", null), "");
});

test("readScanTokenFromLocation extracts token from /scan?t=... and ignores unrelated routes", () => {
  assert.equal(
    readScanTokenFromLocation({ pathname: "/scan", search: `?t=${SAMPLE_UUID}` }),
    SAMPLE_UUID
  );
  assert.equal(
    readScanTokenFromLocation({ pathname: "/scan/", search: `?token=${SAMPLE_UUID}` }),
    SAMPLE_UUID
  );
  assert.equal(
    readScanTokenFromLocation({ pathname: "/", search: `?t=${SAMPLE_UUID}` }),
    SAMPLE_UUID
  );
  assert.equal(
    readScanTokenFromLocation({ pathname: "/reports", search: "?course=12" }),
    null
  );
  assert.equal(
    readScanTokenFromLocation({ pathname: "/scan", search: "?t=invalid" }),
    null
  );
  assert.equal(readScanTokenFromLocation(null), null);
});
