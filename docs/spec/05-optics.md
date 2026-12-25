# 05 · Optics (R2)

Rays are traced exactly in two dimensions, using the geometry of each surface.

## Parts

| Group | Parts |
|---|---|
| Light sources | Ray box (1, 3 or 5 rays; parallel, spreading or converging), laser, point lamp, white light |
| Objects | Arrow, picture imported by the user |
| Lenses | Converging and diverging; "thin ideal" and real shapes with thickness |
| Mirrors | Plane, concave, convex, parabolic |
| Blocks | Rectangle, semicircle, prism, custom polygon, optical fibre |
| Others | Filters, screen, aperture, polariser, eye, camera |
| Measuring | Protractor, normal line, ruler, angle and distance read-out, brightness meter |

## Requirements

| ID | Requirement |
|---|---|
| OPT-01 | Rays update while a part is dragged |
| OPT-02 | Show or hide normals, focal points, virtual rays and construction rays |
| OPT-03 | Refraction with partial reflection; total internal reflection at the correct angle |
| OPT-04 | White light splits into colours in glass, with less than 0.1% error in refractive index |
| OPT-05 | Images show position, size, brightness and blur. Imported pictures can be seen through lenses and in mirrors |
| OPT-06 | Materials: air, water, common glasses, acrylic, diamond, and custom index |
| OPT-07 | Eye model with adjustable lens, for short sight, long sight and glasses |
| OPT-08 | Example labs: periscope, magnifier, camera, telescope, microscope |
| OPT-09 | Polarisers follow Malus's law |

## Method

- Surfaces are straight lines, circular arcs or parabolas, so crossings are solved exactly.
- Angles follow Snell's law; brightness follows the Fresnel equations.
- Refractive index depends on wavelength through published Sellmeier or Cauchy formulas, each with a source.
- A ray stops after 200 surfaces or when below 0.1% of its starting brightness. The app shows when this limit is reached.
- Diffraction is not part of this engine. The app points users to the waves lab.
- Screen colours are approximate. Wavelengths and angles are not.

## Accuracy targets

| Quantity | Tolerance | Checked against |
|---|---|---|
| Ray direction after one surface | 10⁻⁹ rad | Exact formula |
| Critical angle | 10⁻⁶ rad | Exact formula |
| Image position, thin ideal lens | 0.01% | Lens equation |
| Thick lens near the axis | 0.1% | Lensmaker's equation with thickness |
| Brightness: reflected + transmitted | Sums to 1 within 10⁻⁹ | Built-in check |
