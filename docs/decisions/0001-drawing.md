# 0001 · Drawing with prepared copies

**Decided in M0. Canvas 2D stays; WebGL is not needed.**

## Question

The [specification](../spec/02-architecture.md#drawing) asks for 200 moving parts at 60 frames per second on a cheap laptop. Can Canvas 2D do that, or must we use WebGL?

## Measurements

Chromium 159 on a 2.1 GHz Xeon **without a graphics card**, 200 placeholder parts, window 1366 × 768. "Work" is time on the main thread per frame; 16.7 ms are available. "4×" means that the browser was slowed down four times.

| Method | Work at 1× | Work at 4× | Frames per second at 4× |
|---|---|---|---|
| Draw outlines each frame | 5.5 ms | 19.2 ms | 52 |
| Copy prepared images, any position | 5.9 ms | 30.2 ms | 33 |
| **Copy prepared images, whole pixels only** | **2.8 ms** | **10.4 ms** | **60** |

At 6×, the chosen method reaches 51 frames per second.

The automatic test (`npm run test:speed`) slows the browser down four times and asks for 60 frames per second. Computers in data centres share their processors, so identical code needed between 7 and 12 ms per frame there. The test therefore measures four short periods and judges the best one. It guards against our own code getting slower. It does not certify any particular laptop.

The difference comes from blending. A copy that starts on a whole pixel took about 2 µs. A copy that starts between pixels took about 17 µs, because the browser mixes neighbouring pixels.

## Decision

- Each layer of artwork is drawn once per size, colour scheme and right-angle turn, then copied.
- Moving layers are prepared at quarters of a pixel, so slow movement still looks smooth.
- Parts turned by other angles, and very large parts, are drawn as outlines.

## Limits

- The slowed-down browser stands in for the reference laptop. **It has not been measured on a real one.** The release checklist requires that.
- Parts that turn continuously, such as wheels in R2, use the slower method. Measure again then.
