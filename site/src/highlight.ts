export type Lang = "blood" | "graphql" | "json" | "sh" | "sql"
const words: Record<Lang, RegExp> = {
  blood: /^(namespace|pub|priv|struct|enum|service|layer|fn|let|if|else|return|provide|for|in|while|match|is|try|true|false)$/,
  graphql: /^(query|mutation|subscription|fragment|on|type|enum|schema|scalar|input|interface|union|directive|true|false|null)$/,
  json: /^(true|false|null)$/,
  sql: /^(SELECT|FROM|WHERE|AND|OR|NOT|EXISTS|AS|IS|TRUE|FALSE|ORDER|BY|ASC|DESC|LIMIT|OFFSET)$/,
  sh: /^(git|cd|blood|curl)$/,
}
export const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

/** One pass over strings, comments, attributes and words. The text is unchanged. */
export function highlight(source: string, lang: Lang): string {
  const token = /((?<!:)\/\/[^\n]*|#[^\n]*)|("(?:[^"\\\n]|\\.)*"?)|(@[\w.]+)|([A-Za-z_]\w*)|([^\w"@#/]+|.)/g
  return source.replace(token, (all, comment, string, attr, word) => {
    const cls = comment ? "c" : string ? "s" : attr ? "a" : word && words[lang].test(word) ? "k" : word ? "" : "p"
    return cls ? `<i class="${cls}">${escape(all)}</i>` : escape(all)
  })
}
