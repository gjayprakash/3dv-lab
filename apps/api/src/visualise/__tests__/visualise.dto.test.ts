import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { CreateFolderDto, CreateRunDto, UpdateCanvasDto, UpdateFolderDto } from '../visualise.dto'

/** The messages the global pipe would put on a 400, joined for matching. */
async function refusal(dto: object): Promise<string> {
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true })
  return errors.flatMap((error) => Object.values(error.constraints ?? {})).join(' | ')
}

describe('CreateRunDto', () => {
  it('accepts a theme alone, and the optional answers beside it', async () => {
    assert.equal(await refusal(plainToInstance(CreateRunDto, { themeId: 'ivory-mandap' })), '')
    assert.equal(await refusal(plainToInstance(CreateRunDto, { themeId: '5f3f0c2e-4b1a-4c3d-9e2f-1a2b3c4d5e6f', eventFunction: 'pheras', areaKind: 'hall', notes: 'keep the chandeliers', count: 2 })), '')
  })

  it('lets the theme be left out — a reference run — but not left empty', async () => {
    assert.equal(await refusal(plainToInstance(CreateRunDto, {})), '')
    assert.match(await refusal(plainToInstance(CreateRunDto, { themeId: '' })), /themeId/)
  })

  it('refuses a function or area that is not on the list', async () => {
    assert.match(await refusal(plainToInstance(CreateRunDto, { themeId: 'x', eventFunction: 'brunch' })), /Pick a function/)
    assert.match(await refusal(plainToInstance(CreateRunDto, { themeId: 'x', areaKind: 'cave' })), /Pick an area/)
  })

  it('refuses unknown keys, so nothing can be smuggled in beside the theme', async () => {
    assert.match(await refusal(plainToInstance(CreateRunDto, { themeId: 'x', ownerId: 'someone-else' })), /ownerId/)
    assert.match(await refusal(plainToInstance(CreateRunDto, { themeId: 'x', brief: {} })), /brief/)
  })

  it('caps the count and refuses a non-integer', async () => {
    assert.notEqual(await refusal(plainToInstance(CreateRunDto, { themeId: 'x', count: 50 })), '')
    assert.notEqual(await refusal(plainToInstance(CreateRunDto, { themeId: 'x', count: 1.5 })), '')
    assert.notEqual(await refusal(plainToInstance(CreateRunDto, { themeId: 'x', count: 0 })), '')
  })
})

describe('UpdateCanvasDto', () => {
  it('takes any of a name, a function and an area', async () => {
    assert.equal(await refusal(plainToInstance(UpdateCanvasDto, { name: 'Main hall' })), '')
    assert.equal(await refusal(plainToInstance(UpdateCanvasDto, { eventFunction: 'sangeet', areaKind: 'lawn' })), '')
  })

  it('refuses an empty name and an off-list area', async () => {
    assert.match(await refusal(plainToInstance(UpdateCanvasDto, { name: '' })), /name/)
    assert.match(await refusal(plainToInstance(UpdateCanvasDto, { areaKind: 'cave' })), /Pick an area/)
  })

  it('takes the source and the base image, from their lists only', async () => {
    assert.equal(await refusal(plainToInstance(UpdateCanvasDto, { source: 'reference', baseImage: 'cleaned' })), '')
    assert.match(await refusal(plainToInstance(UpdateCanvasDto, { source: 'pinterest' })), /Pick a source/)
    assert.match(await refusal(plainToInstance(UpdateCanvasDto, { baseImage: 'both' })), /Pick a base/)
  })
})

describe('filing a venue in a folder', () => {
  const FOLDER = '5f3f0c2e-4b1a-4c3d-9e2f-1a2b3c4d5e6f'

  it('takes a folder id, and takes null to mean no folder at all', async () => {
    assert.equal(await refusal(plainToInstance(UpdateCanvasDto, { folderId: FOLDER })), '')
    assert.equal(await refusal(plainToInstance(UpdateCanvasDto, { folderId: null })), '')
  })

  /**
   * The whole move feature rests on telling "leave the folder alone" from
   * "take it out of every folder", and the only thing that distinguishes them
   * is the *value*. `plainToInstance` declares every field the class has, so
   * the key is present either way — a service that tested `'folderId' in dto`
   * would unfile a venue on every rename.
   */
  it('tells an explicit null from an absent key by value, never by presence', async () => {
    const moved = plainToInstance(UpdateCanvasDto, { folderId: null })
    const renamed = plainToInstance(UpdateCanvasDto, { name: 'Haldi' })
    assert.equal(moved.folderId, null)
    assert.equal(renamed.folderId, undefined)
    // The trap this test exists for: presence cannot be used to tell them apart.
    assert.equal('folderId' in moved && 'folderId' in renamed, true)
  })

  it('refuses anything that is not a folder id', async () => {
    assert.match(await refusal(plainToInstance(UpdateCanvasDto, { folderId: 'nope' })), /uuid/i)
    assert.match(await refusal(plainToInstance(UpdateCanvasDto, { folderId: 7 })), /uuid/i)
  })
})

describe('the folder DTOs', () => {
  it('demands the name up front: a wedding is never created unnamed', async () => {
    assert.equal(await refusal(plainToInstance(CreateFolderDto, { name: "Soumaly's wedding" })), '')
    assert.match(await refusal(plainToInstance(CreateFolderDto, {})), /name must be a string/i)
    assert.match(await refusal(plainToInstance(CreateFolderDto, { name: '' })), /longer than or equal to 1/i)
    assert.match(await refusal(plainToInstance(CreateFolderDto, { name: 'x'.repeat(81) })), /shorter than or equal to 80/i)
  })

  it('takes a description beside the name, up to its own limit', async () => {
    assert.equal(await refusal(plainToInstance(CreateFolderDto, { name: 'Meera and Dev', description: 'Three days in December.' })), '')
    // Blank is how the dialog says "no description"; the service reads it as none.
    assert.equal(await refusal(plainToInstance(CreateFolderDto, { name: 'Meera and Dev', description: '' })), '')
    assert.match(await refusal(plainToInstance(CreateFolderDto, { name: 'Meera and Dev', description: 'x'.repeat(281) })), /shorter than or equal to 280/i)
  })

  it('edits any subset, but never to an empty name', async () => {
    assert.equal(await refusal(plainToInstance(UpdateFolderDto, { name: 'Haldi weekend' })), '')
    assert.equal(await refusal(plainToInstance(UpdateFolderDto, { description: 'Palm Lawn, Jaipur.' })), '')
    // Nothing to change is a no-op, not a 400: the dialog may send only a cover.
    assert.equal(await refusal(plainToInstance(UpdateFolderDto, {})), '')
    assert.match(await refusal(plainToInstance(UpdateFolderDto, { name: '' })), /longer than or equal to 1/i)
    assert.match(await refusal(plainToInstance(UpdateFolderDto, { name: 'x'.repeat(81) })), /shorter than or equal to 80/i)
  })

  it('refuses unknown keys, so nothing can be smuggled in beside the name', async () => {
    assert.match(await refusal(plainToInstance(UpdateFolderDto, { name: 'Haldi', ownerId: 'someone-else' })), /property ownerId should not exist/i)
  })
})
