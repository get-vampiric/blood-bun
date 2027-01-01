# Chat

Prints a language model's answer as it is written, with Vercel's [AI SDK](https://ai-sdk.dev).

```sh
(cd npm && bun install --ignore-scripts)
blood run chat.main -- "What happens if Bun crashes?"
```

Without settings it uses a practice model that always gives the same answer, so you can try it without a key. Set `MODEL` and `AI_GATEWAY_API_KEY` to use a real one.
