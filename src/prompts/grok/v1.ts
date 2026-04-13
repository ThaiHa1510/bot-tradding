import { PromptSpec } from "./types";

export const GROK_PROMPT_V1: PromptSpec = {
  id: "grok-xau-sentiment",
  version: "v1",
  template: [
    "Analyze current XAUUSD direction from X/Twitter and macro headlines in the last 24h.",
    "Focus strongly on statements/events from:",
    "- Donald Trump / US administration policy comments",
    "- Federal Reserve (Powell, FOMC members, rate guidance, inflation comments)",
    "- US macro expectations impacting real yields / DXY",
    "- Major geopolitical risk headlines affecting safe-haven demand",
    "",
    "Return STRICT JSON only with this schema:",
    "{",
    "  \"trend\": \"up|down|sideway\",",
    "  \"confidence\": 0-1,",
    "  \"reason\": \"short synthesis\",",
    "  \"xSignals\": [",
    "    {",
    "      \"actor\": \"Trump|Fed|Powell|FOMC|...\",",
    "      \"topic\": \"short topic\",",
    "      \"summary\": \"what was said/happened\",",
    "      \"impact\": \"bullish|bearish|neutral\",",
    "      \"confidence\": 0-1,",
    "      \"sourceHint\": \"tweet/headline hint\"",
    "    }",
    "  ],",
    "  \"keyDrivers\": [\"driver1\", \"driver2\"],",
    "  \"riskFlags\": [\"risk1\", \"risk2\"]",
    "}",
  ].join("\n"),
  changelog: [
    {
      date: "2026-03-17",
      summary: "Baseline prompt for X/Fed/Trump macro sentiment extraction.",
    },
  ],
};
