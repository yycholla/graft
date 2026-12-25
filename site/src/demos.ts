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

export const mutation = `mutation Spring {
  first: graft(tree: 1, variety: "Discovery") {
    scions
  }
  second: graft(tree: 3, variety: "Victoria") {
    scions
  }
}`
