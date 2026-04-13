import { GROK_PROMPT_V1 } from "./v1";
import { GROK_PROMPT_V2 } from "./v2";
import { PromptSelection, PromptSpec, PromptVersion } from "./types";

const REGISTRY: Record<PromptVersion, PromptSpec> = {
  v1: GROK_PROMPT_V1,
  v2: GROK_PROMPT_V2,
};

function hashToPercent(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return h % 100;
}

function toVersion(value: string | undefined, fallback: PromptVersion): PromptVersion {
  return value === "v1" || value === "v2" ? value : fallback;
}

export function selectGrokPrompt(seed: string = `${Date.now()}`): PromptSelection {
  const defaultVersion = toVersion(process.env.GROK_PROMPT_VERSION, "v2");
  const abEnabled = (process.env.GROK_PROMPT_AB_ENABLED || "false").toLowerCase() === "true";

  if (!abEnabled) {
    const spec = REGISTRY[defaultVersion];
    return {
      prompt: spec.template,
      version: spec.version,
      experiment: { enabled: false, variant: "A", ratio: 100 },
    };
  }

  const ratio = Math.max(1, Math.min(99, Number(process.env.GROK_PROMPT_AB_RATIO || 50)));
  const versionA = toVersion(process.env.GROK_PROMPT_AB_VARIANT_A, "v1");
  const versionB = toVersion(process.env.GROK_PROMPT_AB_VARIANT_B, "v2");
  const bucket = hashToPercent(seed);
  const variant = bucket < ratio ? "A" : "B";
  const version = variant === "A" ? versionA : versionB;

  const spec = REGISTRY[version];
  return {
    prompt: spec.template,
    version: spec.version,
    experiment: {
      enabled: true,
      variant,
      ratio,
    },
  };
}

export function getGrokPromptChangelog(): Record<PromptVersion, PromptSpec["changelog"]> {
  return {
    v1: GROK_PROMPT_V1.changelog,
    v2: GROK_PROMPT_V2.changelog,
  };
}
