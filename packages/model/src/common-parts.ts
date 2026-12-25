import arrow from "../../../data/parts/common.arrow.json" with { type: "json" };
import bar from "../../../data/parts/common.bar.json" with { type: "json" };
import button from "../../../data/parts/common.button.json" with { type: "json" };
import ellipse from "../../../data/parts/common.ellipse.json" with { type: "json" };
import image from "../../../data/parts/common.image.json" with { type: "json" };
import line from "../../../data/parts/common.line.json" with { type: "json" };
import number from "../../../data/parts/common.number.json" with { type: "json" };
import protractor from "../../../data/parts/common.protractor.json" with { type: "json" };
import rectangle from "../../../data/parts/common.rectangle.json" with { type: "json" };
import ruler from "../../../data/parts/common.ruler.json" with { type: "json" };
import slider from "../../../data/parts/common.slider.json" with { type: "json" };
import stopwatch from "../../../data/parts/common.stopwatch.json" with { type: "json" };
import text from "../../../data/parts/common.text.json" with { type: "json" };

/** Texts, instruments, displays and controls, in the order of the library. */
export const commonPartData: readonly unknown[] = [
  number,
  bar,
  slider,
  button,
  stopwatch,
  ruler,
  protractor,
  text,
  image,
  arrow,
  line,
  rectangle,
  ellipse,
];
