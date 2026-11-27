# Asset provenance

| File | Source | Usage note |
| --- | --- | --- |
| `public/assets/learning-city-desktop.jpg` | Generated with OpenAI ImageGen on 2026-09-04 using the user-supplied UI moodboard only as a style reference; optimized to JPEG for delivery. | Original project background; contains no copied UI text, logos, mascot, or WebMeji sprites. |
| `public/assets/learning-city-mobile.jpg` | Generated with OpenAI ImageGen on 2026-09-04 using the user-supplied UI moodboard only as a style reference; optimized to JPEG for delivery. | Original portrait project background; contains no copied UI text, logos, mascot, or WebMeji sprites. |
| `src/assets/source/meji-mascot-source.png` | Exact copy of the second image supplied by the user in this task. | Non-published source asset. The user should confirm they hold the necessary rights before external or commercial publication. |
| `public/assets/meji-mascot-transparent.png` | Deterministic edge-connected background removal from the user-supplied mascot source during asset preparation. | Published runtime cutout; preserves the supplied character while removing only the pale-blue background pixels connected to the image boundary. |
| `public/assets/meji-mascot-feet-fixed.png` | OpenAI ImageGen precise-object edit of the user-supplied mascot, followed by chroma-key alpha preparation. | Published runtime cutout with repaired, fully visible rounded feet and a genuine transparent background. The user should confirm they hold the necessary rights before external or commercial publication. |
| `public/assets/login/brand-logo.png` | Exact copy of the transparent brand logo supplied by the project owner on 2026-09-24. | Brand mark on the login page and login card. |
| `public/assets/login/{ink,illustration,oil,doodle,future,minimal,surreal,apple}.webp` | Eight original backgrounds generated with OpenAI ImageGen on 2026-09-24 and optimized to WebP. | Selectable login page artwork; generated without embedded words or logos. |
| `public/assets/login/clinical-login-background.png` | Generated with OpenAI ImageGen on 2026-09-28 without reference images. | Original clinical research background for the login page; contains no patients, identifiable personal information, logos, or text. |
| `public/assets/login/{ink-large,ink-mobile}.webp` | Responsive derivatives of the original generated ink background, resized and optimized locally on 2026-09-25. | Large-screen and mobile landing backgrounds; the large variant is sharpened from the original, not a new source illustration. |
| `public/assets/login/feishu-logo.png` | Exact copy of the transparent Feishu logo supplied by the user on 2026-09-25. | Color Feishu mark within the single sign-in button. |
| `public/assets/regulation-overview.webp` | Original dashboard illustration generated with OpenAI ImageGen on 2026-09-25 and optimized to WebP. | Decorative preview inside the landing page tablet; chart and table marks are illustrative, not real platform data. |
| `public/assets/live-covers/*.webp` | Seven original clinical research scenes generated with OpenAI ImageGen on 2026-09-25 and optimized to WebP. | Temporary illustrative covers for the live gallery; replace with authorized screenshots for published sessions. |

The implementation references the interaction ideas documented by
[WebMeji](https://github.com/lars-rooij/webmeji), but does not import or ship
WebMeji JavaScript, CSS, sprite frames, or other repository assets.
