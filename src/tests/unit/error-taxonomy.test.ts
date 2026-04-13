import assert from "node:assert/strict";
import test from "node:test";

import {
  AppError,
  ErrorCode,
  ErrorDefaultAction,
  ErrorOwner,
  ErrorSeverity,
  resolveErrorTaxonomy,
  toTaxonomyErrorPayload,
} from "../../errors/error-taxonomy";

test("resolveErrorTaxonomy returns metadata for known code", () => {
  const row = resolveErrorTaxonomy(ErrorCode.MODEL_SCHEMA_VALIDATION_FAILED);
  assert.equal(row.code, ErrorCode.MODEL_SCHEMA_VALIDATION_FAILED);
  assert.equal(row.severity, ErrorSeverity.ERROR);
  assert.equal(row.owner, ErrorOwner.AI_MODEL);
  assert.equal(row.defaultAction, ErrorDefaultAction.ABORT_STAGE);
});

test("toTaxonomyErrorPayload maps AppError and unknown error correctly", () => {
  const known = toTaxonomyErrorPayload(
    new AppError(ErrorCode.DATA_FEED_STALE, "market feed too old"),
  );
  assert.equal(known.errorCode, ErrorCode.DATA_FEED_STALE);
  assert.equal(known.defaultAction, ErrorDefaultAction.BLOCK_ORDER);

  const unknown = toTaxonomyErrorPayload(new Error("unmapped runtime error"));
  assert.equal(unknown.errorCode, ErrorCode.SYSTEM_UNKNOWN);
  assert.equal(unknown.owner, ErrorOwner.PLATFORM);
});

