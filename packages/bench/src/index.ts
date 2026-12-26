export {
  mayChange,
  mayOperate,
  type Operation,
  operationOf,
  type Slide,
  slideTo,
} from "./operating.ts";
export { type Measurable, type Measurement, measurable, Readings } from "./readings.ts";
export {
  autoScope,
  lowerBound,
  MOMENTS,
  MOMENTS_FOR_SOUND,
  niceAbove,
  type Screen,
  speedForGraphs,
} from "./scope.ts";
export { onThemeChange, readTheme } from "./theme.ts";
export {
  LANGUAGES,
  type Language,
  type Params,
  parseNumber,
  type TextKey,
  Translator,
  withUnit,
} from "./translator.ts";
export { unitOf } from "./units.ts";
export { cornersOf, reachedFrom } from "./wires.ts";
export { type Accuracy, FONT, type Measures, SceneWords } from "./words.ts";
