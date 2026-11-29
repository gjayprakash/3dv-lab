/**
 * The JSON inside a model's reply.
 *
 * Four features ask the gateway for structured output and every one of them
 * had its own copy of "strip the Markdown fence", because `response_format`
 * is a request and not a guarantee: a model that has been told the schema
 * still decides how to write the reply.
 *
 * Thinking models made that worse. Gemini 3.1 Pro through this gateway puts
 * its whole reasoning in `message.content` inside a `<think>` block and then
 * writes the JSON after it, so every plan it produced was thrown away as "not
 * JSON" and paid for twice — once for the answer, once for the fallback.
 *
 * Reasoning first, then a fence, then the object itself: peeled in that order
 * because that is the order they nest.
 */
export function jsonFromReply(text: string): string {
  let body = text.trim()

  // A thinking model's own notes, which are prose and never the answer. Only
  // a leading block: a closing tag with no opening one is text, not a wrapper.
  const think = /^<(think|thinking|reasoning)>[\s\S]*?<\/\1>/i.exec(body)
  if (think) body = body.slice(think[0].length).trim()

  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(body)
  if (fenced?.[1]) return fenced[1].trim()

  // Prose either side of the object, from a model that explained itself
  // without a fence to mark where the explaining stopped.
  const first = body.search(/[[{]/)
  if (first > 0) {
    const last = Math.max(body.lastIndexOf('}'), body.lastIndexOf(']'))
    if (last > first) return body.slice(first, last + 1).trim()
  }
  return body
}
