# Card

Draws a social card with [satori](https://github.com/vercel/satori) and [resvg](https://github.com/thx/resvg-js), from a JSX component with Tailwind classes. It made this repository's banner.

![The card this example draws](../../docs/social.png)

```sh
(cd npm && bun install --ignore-scripts)
blood run card.main -- "blood-bun" "Call npm packages from Blood as typed functions" 'let payment = npm.charge(1250, "pm_card_visa", key)?' card.png
```
