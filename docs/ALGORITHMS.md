# LOOKOUT — Mathematical Models & Processing Algorithms

Every colour grading transform, optical effect, compositing mode, and animation curve in LOOKOUT is implemented from explicit mathematical models verified by automated unit tests (`src/engine/*.test.ts`).

## 1. Colour Science Pipeline (`src/engine/colorScience.ts`)

1. **Transfer Functions (IEC 61966-2-1 sRGB EOTF / OETF)**
   - Decode to linear light: $C_{lin} = C/12.92$ for $C \le 0.04045$, else $((C+0.055)/1.055)^{2.4}$.
   - Encode back to display-referred space: $C_{srgb} = 12.92 C_{lin}$ for $C_{lin} \le 0.0031308$, else $1.055 C_{lin}^{1/2.4} - 0.055$.
2. **Linear Exposure**: $C_{out} = C_{in} \times 2^{EV}$.
3. **Rec.709 Luminance**: $L = 0.2126 R + 0.7152 G + 0.0722 B$.
4. **Pivoted Contrast**: $C_{out} = (C_{in} - P) \cdot c + P$, with pivot $P \in [0.05, 0.95]$.
5. **Saturation & Adaptive Vibrance**: $C_{out} = L + t(C_{in} - L)$, where vibrance adapts $t = 1 + v(1 - (\max(R,G,B)-\min(R,G,B)))$.
6. **Three-Way Colour Wheels**: Smoothstep tonal partition weights $w_S(L) + w_M(L) + w_H(L) = 1$ apply opponent-balanced zero-sum RGB chroma vectors derived from 2D wheel reticle coordinates $(x, y)$ plus per-zone luminance offsets.
7. **Monotonic Cubic Hermite Curves**: Fritsch-Carlson tangent clamping guarantees $C^1$ smooth interpolation across Master, Luma, R, G, and B channels with zero ringing/overshoot.
8. **3D `.cube` LUTs**: Full parser supporting `LUT_3D_SIZE`, `DOMAIN_MIN`, `DOMAIN_MAX`, evaluated with either **Trilinear** (8-corner linear blend) or **Tetrahedral** (6-simplex voxel decomposition preserving neutral-axis linearity) interpolation.

## 2. Video Effects & Compositing (`src/engine/effectsEngine.ts`)

- **Gaussian Blur**: Exact normalized 1D separable Gaussian kernel $G(x) = \frac{1}{\sqrt{2\pi}\sigma} e^{-x^2/(2\sigma^2)}$ applied horizontally then vertically ($O(W \cdot H \cdot r)$).
- **Box Blur**: Separable uniform moving average kernel.
- **Motion & Directional Blur**: Multi-sample bilinear integration along unit vector $(\cos\theta, \sin\theta)$.
- **Radial Blur**: Polar zoom sampling relative to optical centre $(c_x, c_y)$.
- **Lens Blur**: Circular aperture disc kernel with cubic specular luminance weighting.
- **Unsharp Mask**: $I_{out} = I + k(I - B_\sigma(I))$ gated by detail threshold.
- **High-Pass & Edge-Aware Sharpen**: Overlay high-frequency residual / Sobel gradient magnitude gated detail amplification.
- **Bloom, Glow & Halation**: Rec.709 luminance extraction → smooth-knee thresholding → separable Gaussian scatter → additive (Bloom/Halation) or Screen (Glow) optical recombination.
- **Vignette**: Elliptical distance-based radial smoothstep attenuation with roundness, midpoint, and feather.
- **Chromatic Aberration**: Radial RGB dispersion with bilinear channel offsets $\Delta p = k \cdot \|p - c\| \cdot \frac{p - c}{R_{max}}$.
- **Lens Distortion**: Brown-Conrady inverse radial warp $r' = r(1 + k_1 r^2 + k_2 r^4)$ with bilinear sampling.
- **Film Grain**: Deterministic spatio-temporal zero-mean noise weighted by a midtone film sensitivity curve $4L(1-L)$.
- **Light Rays & Lens Flare**: Volumetric radial ray-march with exponential decay; anamorphic horizontal streak + axis-mirrored optical ghost ring.
- **Distortion Suite**: Wave, Ripple, Bulge ($r^{1+s}$), Pinch ($r^{1-s}$), Twirl ($\theta' = \theta + \alpha(1-r/R)^2$), Luminance Displacement, and Projective Homography Perspective warp — all using inverse coordinate mapping with bilinear interpolation.
- **Stylisation Suite**: Posterisation, Pixelation, Mosaic, Sobel Edge Detection ($\sqrt{G_x^2 + G_y^2}$), Emboss, Colour-Dodge Sketch, Duotone, and Halftone dot-screen.
- **Chroma & Luma Keying**: YCbCr chroma-plane Euclidean distance matte with smooth edge ramp and green-channel spill suppression; luminance threshold matte with feathering.
- **Compositing**: Alpha-aware Porter-Duff `src-over` compositing supporting Normal, Screen, Multiply, Overlay, Soft Light, Hard Light, Difference, and Additive blend modes.
