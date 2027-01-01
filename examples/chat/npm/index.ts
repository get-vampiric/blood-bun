import { streamText } from 'ai'
import { practice } from './practice.ts'

// MODEL is a name such as `provider/model`. The AI SDK reads the key from AI_GATEWAY_API_KEY.
const model = process.env.MODEL ?? practice

/** Answers a question and yields the text as the model writes it. */
export async function* answer(question: string): AsyncGenerator<string> {
  yield* streamText({ model, prompt: question }).textStream
}
