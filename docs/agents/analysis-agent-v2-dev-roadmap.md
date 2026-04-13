# 🧠 🔥 1. Core idea
```
Trend Engine (D1, H1, M15)
        ↓
Alignment Check
        ↓
Pullback Detection (M1)
        ↓
Reversal Zone (pivot M15)
        ↓
Confidence Engine
        ↓
Signal
```

## 🧠 Flow
```
1. Trend MTF ✅
2. EMA alignment ✅
3. Structure confirm ✅
4. Session filter ✅
5. Pullback M1 ✅
6. Reversal zone ✅
7. Liquidity sweep (boost confidence) ✅
8. Correlation filter ✅ (NEW)
9. Confidence boost ✅
```
## ✅ Trend detection
```
function detectTrend(points: MergedPricePoint[]): Trend {
  if (points.length < 10) return "sideway";

  const slope = estimateSlope(points);

  if (slope > 0.03) return "up";
  if (slope < -0.03) return "down";
  return "sideway";
}
```

## ✅ Pivot detection (reversal zone)
```
function findPivotLows(points: MergedPricePoint[]) {
  const pivots: MergedPricePoint[] = [];

  for (let i = 2; i < points.length - 2; i++) {
    if (
      points[i].averagePrice < points[i - 1].averagePrice &&
      points[i].averagePrice < points[i + 1].averagePrice
    ) {
      pivots.push(points[i]);
    }
  }

  return pivots;
}

function findPivotHighs(points: MergedPricePoint[]) {
  const pivots: MergedPricePoint[] = [];

  for (let i = 2; i < points.length - 2; i++) {
    if (
      points[i].averagePrice > points[i - 1].averagePrice &&
      points[i].averagePrice > points[i + 1].averagePrice
    ) {
      pivots.push(points[i]);
    }
  }

  return pivots;
}
```

## ✅ Trend alignment
```
function isTrendAligned(trend: MultiTFTrend): boolean {
  return (
    trend.m15 === trend.h1 &&
    trend.h1 === trend.d1 &&
    trend.m15 !== "sideway"
  );
}
```

## ✅ Pullback detection (M1 đi ngược trend chính)
```
function isPullback(mainTrend: Trend, m1Trend: Trend): boolean {
  if (mainTrend === "up" && m1Trend === "down") return true;
  if (mainTrend === "down" && m1Trend === "up") return true;
  return false;
}
```

## ✅ Reversal zone check
```
function isNearReversal(
  price: number,
  pivots: MergedPricePoint[],
  threshold = 0.2
): boolean {
  if (!pivots.length) return false;

  const last = pivots[pivots.length - 1];
  return Math.abs(price - last.averagePrice) <= threshold;
}
```

## ✅ Confidence engine (pro version)
```
function computeConfidence(params: {
  slope: number;
  pivotDistanceScore: number;
  pullback: boolean;
  sentimentConfidence: number;
}) {
  const slopeScore = Math.min(Math.abs(params.slope) * 10, 1);
  const pullbackScore = params.pullback ? 1 : 0;

  return clamp01(
    slopeScore * 0.4 +
    pullbackScore * 0.2 +
    params.pivotDistanceScore * 0.2 +
    params.sentimentConfidence * 0.2
  );
}
```