/**
 * Every word on the landing page, in one file.
 *
 * Copy is edited far more often than layout, and by people who should not
 * have to read JSX to do it. Numbers that could go stale are not here at all:
 * a claim the product cannot back is worse than no claim, so the proof
 * section takes its figures from the API or does not render.
 */

export const BRAND = 'Wedding Venue Studio'

export const NAV = {
  links: [
    { label: 'Product', href: '#product' },
    { label: 'How it works', href: '#how' },
    { label: 'Pricing', href: '#pricing' },
  ],
  signIn: 'Sign in',
  cta: 'Start free',
} as const

export const HERO = {
  /** Set word by word. Kept short: it is the one line a visitor reads. */
  headline: 'See the wedding before it happens',
  sub: "Upload a photo of your venue and the couple's mood board. Get it back dressed in their style, with a walkthrough video and a 3D plan of the same event.",
  cta: 'Start free',
  secondary: 'Watch the walkthrough',
  reassurance: 'Free to start · You see the cost before every render',
  beforeLabel: 'Your venue',
  afterLabel: 'Dressed',
  dragHint: 'Drag',
} as const

export const DOORS = {
  title: 'Three ways in',
  items: [
    {
      title: 'A photo becomes the dressed room',
      body: 'One photograph of the space, and the same photograph back with the wedding in it. Same walls, same light, same camera.',
    },
    {
      title: 'A mood board becomes real pieces',
      body: "We read the couple's PDF: every stage, drape, table and lantern on it, and the colours they chose. Those pieces are what goes into the render.",
    },
    {
      title: 'A floor plan becomes a 3D venue',
      body: 'Upload the plan, and the room stands up. Place the mandap, seat four hundred, walk the entrance your guests will use. Every piece is a real object with real dimensions.',
    },
  ],
} as const

export const HOW = {
  title: 'How it works',
  steps: [
    {
      n: '01',
      title: 'Upload the venue',
      body: 'A phone photo is enough. Already decorated from the last event? Clear it first, in one click.',
    },
    {
      n: '02',
      title: 'Pick a theme',
      body: "A house preset, or the couple's own mood board. We read its pieces and its palette off the pages.",
    },
    {
      n: '03',
      title: 'Generate',
      body: 'A look in about a minute. The cost is printed on the button before you press it.',
    },
    {
      n: '04',
      title: 'Share',
      body: 'The look, the before and after, a walkthrough video, and a 3D plan of the same event.',
    },
  ],
} as const

export const LOOKS = {
  title: 'One lawn, five boards',
  body: 'The same photograph of the same venue, dressed five times. Each look follows a different mood board: its colours, its stage, its pieces.',
  caption: 'Every picture on this page came out of the product.',
  beforeLabel: 'Your venue',
  afterLabel: 'Dressed',
} as const

export const VIDEO = {
  title: 'A walkthrough they can forward',
  body: 'Turn the look into a short film that moves through the room. Portrait or wide, with or without sound.',
  caption: 'Sent on WhatsApp, it does the pitch for you.',
} as const

export const STUDIO = {
  title: 'The same wedding, as a room you can walk through.',
  body: "A floor plan becomes a 3D venue. Drag the stage, the tables and the lounge where they'll stand; the plan and the room stay in step. Export a walkthrough as a video.",
  specs: '~100 catalogue pieces · CC0 meshes · exports to MP4.',
  caption: "Every piece is a real object from the catalogue — the same mandap, tables and lanterns you'll place in your own plan.",
} as const

export const INDIA = {
  title: 'Built for Indian weddings',
  cards: [
    {
      title: 'It knows the functions',
      body: 'Haldi is daytime and marigold. Sangeet is a lit stage after dark. Pheras is the mandap. You pick the function; the brief follows it.',
    },
    {
      title: 'Real pieces, not stock renders',
      body: "The pieces in the render come off the couple's own board, cut out page by page, so what you show is what they picked.",
    },
    {
      title: 'You see the cost before you spend',
      body: 'Every generate button carries its price. Every run is on one bill you can read, per project.',
    },
  ],
} as const

export const AUDIENCE = {
  title: "Who it's for",
  cards: [
    { title: 'Decorators', body: 'Win the booking in the first meeting, without building a sample stage.' },
    { title: 'Planners', body: 'Show the couple five directions on their own venue before anything is ordered.' },
    { title: 'Venues', body: 'Show every enquiry what their date could look like in your hall.' },
  ],
} as const

export const PRICING = {
  title: 'Start free',
  body: 'Make an account and dress your first venue. Renders are charged at what the model costs, shown on the button before you press it. No subscription while we are in early access.',
  cta: 'Create an account',
  note: 'No card needed to start.',
} as const

export const FINAL = {
  headline: 'See the wedding before it happens',
  body: 'Upload a venue photo and watch it get dressed.',
  cta: 'Start free',
} as const

export const FOOTER = {
  madeIn: 'Made in India',
  links: [
    { label: 'Product', href: '#product' },
    { label: 'How it works', href: '#how' },
    { label: 'Pricing', href: '#pricing' },
  ],
} as const
