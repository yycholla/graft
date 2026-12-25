// Requests used by the page, its prerender and the tests.
export const examples = {
  fields: `{
  trees(limit: 3) {
    variety
    rootstock { name vigour }
    harvests(last: 1) { year kilos }
  }
}`,
  arguments: `{
  tree(id: 5) {
    variety
    species
    harvests(last: 6) { year kilos }
  }
}`,
  fragment: `query Compare {
  dwarf: tree(id: 1) { ...Card }
  tall: tree(id: 5) { ...Card }
}

fragment Card on Tree {
  variety
  rootstock { name vigour }
}`,
  introspect: `{
  __type(name: "Tree") {
    name
    fields { name }
  }
}`,
  mistake: `{
  trees(limit: 3) {
    variety
    height
    rootstock
  }
}`,
} as const
export type Example = keyof typeof examples

export const chips: [label: string, selection: string][] = [
  ["variety", "variety"],
  ["species", "species"],
  ["sponsor", "sponsor"],
  ["rootstock", "rootstock { name vigour }"],
  ["harvests", "harvests(last: 1) { year kilos }"],
]

export const batching = (n: number) => `{
  trees(limit: ${n}) {
    variety
    rootstock { name }
    harvests { kilos }
  }
}`

export const access = `{
  trees(limit: 4) {
    variety
    sponsor
    notes
  }
}`

/** Who may find which tree by its notes? Asked on the PostgreSQL graph. */
export const snoop = `{
  trees(filter: {
    notes: { some: { text: { contains: "Canker" } } }
  }) {
    variety
  }
}`

/** The `notes` table. Trees 1 to 6 have the same notes in orchard.blood. */
export const notes = [
  {tree: 1, author: "Ada", text: "Canker on the north side"},
  {tree: 2, author: "Lin", text: "Prune in July"},
  {tree: 3, author: "Eve", text: "Net before June"},
  {tree: 4, author: "Ada", text: "Silver leaf, do not cut"},
  {tree: 5, author: "Lin", text: "Canker on a low branch"},
  {tree: 6, author: "Eve", text: "Canker again, cut it out"},
]

export const mutation = `mutation Spring {
  first: graft(tree: 1, variety: "Discovery") {
    scions
  }
  second: graft(tree: 3, variety: "Victoria") {
    scions
  }
}`
