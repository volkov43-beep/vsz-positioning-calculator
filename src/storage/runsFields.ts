import type { Extremum, Source } from "../core/aggregate";

export const seriesFields = ["mean", "variance", "sd", "twoSd", "lower", "upper", "range", "repeatability"] as const;
export const positionFields = ["targetMm", "meanBoth", "reversal", "crossCandidate", "repeatabilityBoth"] as const;

const directional = ["up", "down"] as const;
export const extremaDirections: Record<Extremum, readonly Source["direction"][]> = {
  mean_min: directional, mean_max: directional, lower_min: directional, upper_max: directional,
  mean_min_up: ["up"], mean_min_down: ["down"], mean_max_up: ["up"], mean_max_down: ["down"],
  lower_min_up: ["up"], lower_min_down: ["down"], upper_max_up: ["up"], upper_max_down: ["down"],
  mean_both_min: ["both"], mean_both_max: ["both"], R_max: ["both"], R_up_max: ["up"], R_down_max: ["down"],
  B_abs_max: ["both"],
};
