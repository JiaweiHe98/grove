---
id: kb-aperture
title: Aperture [f-stop] guide
language: en
type: concept
summary: Compare light transmission and diffraction across aperture stops.
aliases: [f-stop, 光圈]
tags: [Photography, Optics]
relations:
  - kind: related
    target: kb-depth-en
    reason: Aperture size directly governs depth of field.
---

# Aperture [f-stop] guide

## Light path

Moving from f/4 to f/2.8 [approx.] doubles opening area and admits more light.[^1]

A narrower slit produces a wider central fringe, and every fringe spreads symmetrically around the axis.

![Light spreads after passing through a slit](assets/slit.svg)

*Figure 1. A narrower slit produces a wider central bright fringe.*

> [!Opinion]
> I prefer to inspect the slit diagram before deriving the angle equation.

> [!NOTE]
> Assume monochromatic light for the first approximation.

<details>
<summary>Conditions</summary>

Compare equal wavelength values only. See [Exposure quick note](exposure-quick.md).

</details>

Inline ratio $f/2.8$ scales opening diameter relative to focal length.

```ts
function area(r: number): number {
  return Math.PI * r * r;
}
```

$$
a \sin\theta = \lambda
$$

## Repeated observation

A narrower slit produces a wider central fringe even when the screen moves farther back.[^1]

[^1]: First minimum condition in far-field single-slit diffraction.
