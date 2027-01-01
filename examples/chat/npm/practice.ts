// A practice model for trying this without a key. It always gives the same answer, at a real model's pace.
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'

const words = `Blood starts another one. The next call waits about a third of a second while the packages load again.
Nothing is repeated for you. A call that was cut short fails with Lost, so you decide whether to try it again.
Everyone who wasn't using an npm package never notices.`.match(/\s*\S+/g)!

const tokens = (total: number) => ({ total, noCache: total, cacheRead: undefined, cacheWrite: undefined })

export const practice = new MockLanguageModelV4({
  doStream: async () => ({
    stream: simulateReadableStream({
      initialDelayInMs: 250,
      chunkDelayInMs: 35,
      chunks: [
        { type: 'text-start', id: '1' },
        ...words.map((delta) => ({ type: 'text-delta' as const, id: '1', delta })),
        { type: 'text-end', id: '1' },
        { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage: { inputTokens: tokens(8), outputTokens: { total: words.length, text: words.length, reasoning: undefined } } },
      ],
    }),
  }),
})
