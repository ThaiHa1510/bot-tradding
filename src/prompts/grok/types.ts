export type PromptVersion = "v1" | "v2";

export type PromptChange = {
  date: string;
  summary: string;
};

export type PromptSpec = {
  id: string;
  version: PromptVersion;
  template: string;
  changelog: PromptChange[];
};

export type PromptSelection = {
  prompt: string;
  version: PromptVersion;
  experiment?: {
    enabled: boolean;
    variant: "A" | "B";
    ratio: number;
  };
};
