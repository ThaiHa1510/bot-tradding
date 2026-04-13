import { CorrelationScore } from "../services/correlation.service";

export function applyCorrelation(
  action: "BUY" | "SELL",
  score: CorrelationScore
) {
  let valid = true;
  let boost = 0;

  if (score.conflict) {
    return { valid: false, boost: -0.2 };
  }

  if (action === "BUY") {
    if (score.bullishScore >= 2) boost = 0.15;
    else if (score.bullishScore === 1) boost = 0.05;
    else valid = false;
  }

  if (action === "SELL") {
    if (score.bearishScore >= 2) boost = 0.15;
    else if (score.bearishScore === 1) boost = 0.05;
    else valid = false;
  }

  return { valid, boost };
}