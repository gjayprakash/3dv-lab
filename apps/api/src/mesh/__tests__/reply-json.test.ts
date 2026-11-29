import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { jsonFromReply } from '../reply-json'

describe('jsonFromReply', () => {
  it('leaves a plain object alone', () => {
    assert.equal(jsonFromReply(' {"a":1} '), '{"a":1}')
  })

  it('unwraps a markdown fence, labelled or not', () => {
    assert.equal(jsonFromReply('```json\n{"a":1}\n```'), '{"a":1}')
    assert.equal(jsonFromReply('```\n[1,2]\n```'), '[1,2]')
  })

  it('drops a thinking model\'s notes and keeps the answer', () => {
    const reply = '<think>\nI should put the stage at the head.\n</think>\n\n{"zones":[]}'
    assert.equal(jsonFromReply(reply), '{"zones":[]}')
  })

  it('handles notes and then a fence', () => {
    assert.equal(jsonFromReply('<thinking>hm</thinking>\n```json\n{"a":1}\n```'), '{"a":1}')
  })

  it('takes the object out of prose that has no fence', () => {
    assert.equal(jsonFromReply('Here is the plan:\n{"a":1}\nHope that helps.'), '{"a":1}')
  })

  it('leaves a stray closing tag as the text it is', () => {
    // No opening tag: this is content, and cutting to the first brace would
    // silently discard whatever came before it.
    assert.equal(jsonFromReply('</think> not json at all'), '</think> not json at all')
  })
})
