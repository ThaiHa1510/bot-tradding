export enum ErrorNamespace {
  DATA = "DATA",
  MODEL = "MODEL",
  RISK = "RISK",
  EXEC = "EXEC",
  OMS = "OMS",
  SYSTEM = "SYSTEM",
}

export enum ErrorSeverity {
  INFO = "info",
  WARN = "warn",
  ERROR = "error",
  CRITICAL = "critical",
}

export enum ErrorOwner {
  DATA_PIPELINE = "data-pipeline",
  AI_MODEL = "ai-model",
  RISK_ENGINE = "risk-engine",
  EXECUTION = "execution",
  OMS = "oms",
  PLATFORM = "platform",
}

export enum ErrorDefaultAction {
  RETRY = "retry",
  SKIP = "skip",
  ALERT = "alert",
  BLOCK_ORDER = "block_order",
  PAUSE_NEW_ORDERS = "pause_new_orders",
  ABORT_STAGE = "abort_stage",
}

export enum ErrorCode {
  DATA_FEED_STALE = "DATA_FEED_STALE",
  DATA_SYMBOL_UNSUPPORTED = "DATA_SYMBOL_UNSUPPORTED",
  DATA_DB_UNAVAILABLE = "DATA_DB_UNAVAILABLE",

  MODEL_PROVIDER_TIMEOUT = "MODEL_PROVIDER_TIMEOUT",
  MODEL_PROVIDER_EMPTY_CONTENT = "MODEL_PROVIDER_EMPTY_CONTENT",
  MODEL_SCHEMA_VALIDATION_FAILED = "MODEL_SCHEMA_VALIDATION_FAILED",

  RISK_RULE_BLOCKED = "RISK_RULE_BLOCKED",
  RISK_CONFIDENCE_BELOW_THRESHOLD = "RISK_CONFIDENCE_BELOW_THRESHOLD",

  EXEC_HTTP_FAILURE = "EXEC_HTTP_FAILURE",
  EXEC_SLIPPAGE_TOO_HIGH = "EXEC_SLIPPAGE_TOO_HIGH",
  EXEC_ORDER_REJECTED = "EXEC_ORDER_REJECTED",

  OMS_ORDER_NOT_FOUND = "OMS_ORDER_NOT_FOUND",
  OMS_INVALID_STATE_TRANSITION = "OMS_INVALID_STATE_TRANSITION",

  SYSTEM_UNKNOWN = "SYSTEM_UNKNOWN",
  SYSTEM_UNSUPPORTED_AGENT_INTERFACE = "SYSTEM_UNSUPPORTED_AGENT_INTERFACE",
}

export type TaxonomyEntry = {
  code: ErrorCode;
  namespace: ErrorNamespace;
  severity: ErrorSeverity;
  retryable: boolean;
  owner: ErrorOwner;
  defaultAction: ErrorDefaultAction;
  description: string;
};

const REGISTRY: Record<ErrorCode, TaxonomyEntry> = {
  [ErrorCode.DATA_FEED_STALE]: {
    code: ErrorCode.DATA_FEED_STALE,
    namespace: ErrorNamespace.DATA,
    severity: ErrorSeverity.WARN,
    retryable: true,
    owner: ErrorOwner.DATA_PIPELINE,
    defaultAction: ErrorDefaultAction.BLOCK_ORDER,
    description: "Input feed is stale beyond allowed TTL.",
  },
  [ErrorCode.DATA_SYMBOL_UNSUPPORTED]: {
    code: ErrorCode.DATA_SYMBOL_UNSUPPORTED,
    namespace: ErrorNamespace.DATA,
    severity: ErrorSeverity.WARN,
    retryable: false,
    owner: ErrorOwner.DATA_PIPELINE,
    defaultAction: ErrorDefaultAction.SKIP,
    description: "Requested symbol is not supported by data provider.",
  },
  [ErrorCode.DATA_DB_UNAVAILABLE]: {
    code: ErrorCode.DATA_DB_UNAVAILABLE,
    namespace: ErrorNamespace.DATA,
    severity: ErrorSeverity.ERROR,
    retryable: true,
    owner: ErrorOwner.DATA_PIPELINE,
    defaultAction: ErrorDefaultAction.ALERT,
    description: "Database is unavailable or connection failed.",
  },

  [ErrorCode.MODEL_PROVIDER_TIMEOUT]: {
    code: ErrorCode.MODEL_PROVIDER_TIMEOUT,
    namespace: ErrorNamespace.MODEL,
    severity: ErrorSeverity.ERROR,
    retryable: true,
    owner: ErrorOwner.AI_MODEL,
    defaultAction: ErrorDefaultAction.RETRY,
    description: "Model provider request timed out.",
  },
  [ErrorCode.MODEL_PROVIDER_EMPTY_CONTENT]: {
    code: ErrorCode.MODEL_PROVIDER_EMPTY_CONTENT,
    namespace: ErrorNamespace.MODEL,
    severity: ErrorSeverity.ERROR,
    retryable: true,
    owner: ErrorOwner.AI_MODEL,
    defaultAction: ErrorDefaultAction.RETRY,
    description: "Model provider returned empty content.",
  },
  [ErrorCode.MODEL_SCHEMA_VALIDATION_FAILED]: {
    code: ErrorCode.MODEL_SCHEMA_VALIDATION_FAILED,
    namespace: ErrorNamespace.MODEL,
    severity: ErrorSeverity.ERROR,
    retryable: false,
    owner: ErrorOwner.AI_MODEL,
    defaultAction: ErrorDefaultAction.ABORT_STAGE,
    description: "Agent/model output does not pass schema validation.",
  },

  [ErrorCode.RISK_RULE_BLOCKED]: {
    code: ErrorCode.RISK_RULE_BLOCKED,
    namespace: ErrorNamespace.RISK,
    severity: ErrorSeverity.WARN,
    retryable: false,
    owner: ErrorOwner.RISK_ENGINE,
    defaultAction: ErrorDefaultAction.BLOCK_ORDER,
    description: "Risk rule blocked order placement.",
  },
  [ErrorCode.RISK_CONFIDENCE_BELOW_THRESHOLD]: {
    code: ErrorCode.RISK_CONFIDENCE_BELOW_THRESHOLD,
    namespace: ErrorNamespace.RISK,
    severity: ErrorSeverity.INFO,
    retryable: false,
    owner: ErrorOwner.RISK_ENGINE,
    defaultAction: ErrorDefaultAction.SKIP,
    description: "Signal confidence is below configured threshold.",
  },

  [ErrorCode.EXEC_HTTP_FAILURE]: {
    code: ErrorCode.EXEC_HTTP_FAILURE,
    namespace: ErrorNamespace.EXEC,
    severity: ErrorSeverity.ERROR,
    retryable: true,
    owner: ErrorOwner.EXECUTION,
    defaultAction: ErrorDefaultAction.RETRY,
    description: "Execution HTTP call failed.",
  },
  [ErrorCode.EXEC_SLIPPAGE_TOO_HIGH]: {
    code: ErrorCode.EXEC_SLIPPAGE_TOO_HIGH,
    namespace: ErrorNamespace.EXEC,
    severity: ErrorSeverity.WARN,
    retryable: false,
    owner: ErrorOwner.EXECUTION,
    defaultAction: ErrorDefaultAction.BLOCK_ORDER,
    description: "Observed slippage exceeds configured guardrail.",
  },
  [ErrorCode.EXEC_ORDER_REJECTED]: {
    code: ErrorCode.EXEC_ORDER_REJECTED,
    namespace: ErrorNamespace.EXEC,
    severity: ErrorSeverity.ERROR,
    retryable: false,
    owner: ErrorOwner.EXECUTION,
    defaultAction: ErrorDefaultAction.ALERT,
    description: "Broker or bridge rejected execution.",
  },

  [ErrorCode.OMS_ORDER_NOT_FOUND]: {
    code: ErrorCode.OMS_ORDER_NOT_FOUND,
    namespace: ErrorNamespace.OMS,
    severity: ErrorSeverity.ERROR,
    retryable: false,
    owner: ErrorOwner.OMS,
    defaultAction: ErrorDefaultAction.ALERT,
    description: "Order not found in OMS state.",
  },
  [ErrorCode.OMS_INVALID_STATE_TRANSITION]: {
    code: ErrorCode.OMS_INVALID_STATE_TRANSITION,
    namespace: ErrorNamespace.OMS,
    severity: ErrorSeverity.ERROR,
    retryable: false,
    owner: ErrorOwner.OMS,
    defaultAction: ErrorDefaultAction.ABORT_STAGE,
    description: "Order state transition is not allowed.",
  },

  [ErrorCode.SYSTEM_UNKNOWN]: {
    code: ErrorCode.SYSTEM_UNKNOWN,
    namespace: ErrorNamespace.SYSTEM,
    severity: ErrorSeverity.ERROR,
    retryable: false,
    owner: ErrorOwner.PLATFORM,
    defaultAction: ErrorDefaultAction.ALERT,
    description: "Unknown system error.",
  },
  [ErrorCode.SYSTEM_UNSUPPORTED_AGENT_INTERFACE]: {
    code: ErrorCode.SYSTEM_UNSUPPORTED_AGENT_INTERFACE,
    namespace: ErrorNamespace.SYSTEM,
    severity: ErrorSeverity.ERROR,
    retryable: false,
    owner: ErrorOwner.PLATFORM,
    defaultAction: ErrorDefaultAction.ABORT_STAGE,
    description: "Agent interface is unsupported by flow runner.",
  },
};

export const ALL_ERROR_TAXONOMY: TaxonomyEntry[] = Object.values(REGISTRY);

export function resolveErrorTaxonomy(code: ErrorCode): TaxonomyEntry {
  return REGISTRY[code];
}

export function resolveUnknownTaxonomy(): TaxonomyEntry {
  return REGISTRY[ErrorCode.SYSTEM_UNKNOWN];
}

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function toTaxonomyErrorPayload(error: unknown): {
  errorCode: ErrorCode;
  severity: ErrorSeverity;
  retryable: boolean;
  owner: ErrorOwner;
  defaultAction: ErrorDefaultAction;
  message: string;
} {
  if (error instanceof AppError) {
    const row = resolveErrorTaxonomy(error.code);
    return {
      errorCode: row.code,
      severity: row.severity,
      retryable: row.retryable,
      owner: row.owner,
      defaultAction: row.defaultAction,
      message: error.message,
    };
  }

  const row = resolveUnknownTaxonomy();
  return {
    errorCode: row.code,
    severity: row.severity,
    retryable: row.retryable,
    owner: row.owner,
    defaultAction: row.defaultAction,
    message: error instanceof Error ? error.message : "unknown error",
  };
}
